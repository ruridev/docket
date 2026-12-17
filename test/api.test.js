// Runs the portal for real on a free port, with a temporary data folder, and starts test servers through it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'test', 'fixtures');

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The key the desktop app would pass to the server it starts, and send with every request.
const KEY = crypto.randomBytes(32).toString('hex');
const keyed = (headers = {}) => ({ 'X-Docket-Key': KEY, ...headers });
const startPortal = (port, dir, stdio = 'pipe', key = KEY) => spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), `--port=${port}`], { env: { ...process.env, DOCKET_PORTAL_DATA: dir, DOCKET_PORTAL_KEY: key }, stdio });

let portal;
let base;
let dataDir;
let portalOut = '';
const outside = [];

async function call(p, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: keyed({ ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }),
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  return { status: res.status, data };
}

async function waitFor(fn, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(400);
  }
  throw new Error('timed out');
}

const getSvc = async (id) => (await call('/api/services')).data.services.find((s) => s.id === id);

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-portal-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  portal = startPortal(port, dataDir);
  portal.stdout.on('data', (c) => { portalOut += c; });
  await waitFor(async () => { try { return (await fetch(base + '/', { headers: keyed() })).ok; } catch { return false; } }, 10000);
});

after(async () => {
  const list = (await call('/api/services')).data?.services || [];
  for (const s of list) await call(`/api/services/${s.id}/stop`, { method: 'POST' });
  for (const p of outside) p.kill();
  portal.kill();
});

test('without the desktop app key every request is refused', async () => {
  for (const p of ['/', '/app.js', '/api/services', '/api/hello']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 403, p);
    const page = await res.text();
    assert.match(page, /desktop app/, p);
    assert.match(page, /href="docket:\/\/open"/, p);
    assert.match(page, /npm start/, p);
  }
  const wrong = await fetch(base + '/', { headers: { 'X-Docket-Key': crypto.randomBytes(32).toString('hex') } });
  assert.equal(wrong.status, 403);
  assert.equal((await call('/api/hello')).data.name, 'docket');
});

test('the server does not start without a key', async () => {
  const p = startPortal(await freePort(), fs.mkdtempSync(path.join(os.tmpdir(), 'docket-portal-')), 'pipe', '');
  let err = '';
  p.stderr.on('data', (c) => { err += c; });
  const code = await new Promise((r) => p.on('exit', r));
  assert.equal(code, 1);
  assert.match(err, /desktop app/);
});

test('the API refuses calls from other pages and hosts', async () => {
  assert.equal((await call('/api/services', { headers: { Origin: 'http://evil.example' } })).status, 403);
  const status = await new Promise((resolve) => {
    http.get(`${base}/api/services`, { headers: keyed({ Host: 'evil.example' }) }, (res) => { res.resume(); resolve(res.statusCode); });
  });
  assert.equal(status, 403);
  const page = await fetch(base + '/', { headers: keyed() });
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self';/);
});

test('a malformed path answers 400, not a server error', async () => {
  assert.equal((await fetch(base + '/%E0', { headers: keyed() })).status, 400);
});

test('the page calls the API with the key; the data folder is private', async () => {
  assert.equal((await call('/api/services')).status, 200);
  assert.match(await (await fetch(base + '/', { headers: keyed() })).text(), /app\.js/);
  await waitFor(async () => portalOut.includes(`docket portal: ${base}\n`), 5000);
  assert.equal(fs.existsSync(path.join(dataDir, 'token')), false);
  if (process.platform !== 'win32') assert.equal(fs.statSync(dataDir).mode & 0o777, 0o700);
});

test('a saved run whose pid now belongs to another process is dropped, not stopped', { timeout: 30000 }, async () => {
  // Another portal on its own data folder, with a run pointing at a process it did not start.
  const ext = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  outside.push(ext);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-portal-'));
  fs.writeFileSync(path.join(dir, 'services.json'), JSON.stringify({ services: [{ id: 'old', name: 'Old', url: 'http://127.0.0.1:1', folder: FIX, cmd: 'node web.js 1' }] }));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runs: { old: { pid: ext.pid, phase: 'running', startedAt: new Date().toISOString(), port: 1, procStart: 'Thu Jan  1 00:00:00 1970' } } }));
  const port = await freePort();
  const p2 = startPortal(port, dir, 'ignore');
  try {
    await waitFor(async () => { try { return (await fetch(`http://127.0.0.1:${port}/`, { headers: keyed() })).ok; } catch { return false; } }, 10000);
    const headers = keyed();
    const list = await (await fetch(`http://127.0.0.1:${port}/api/services`, { headers })).json();
    assert.equal(list.services[0].run, null);
    await fetch(`http://127.0.0.1:${port}/api/services/old/stop`, { method: 'POST', headers });
    await sleep(300);
    assert.equal(ext.exitCode, null);
    assert.equal(ext.signalCode, null);
  } finally {
    p2.kill();
  }
});

test('start, guess, port conflict with a portal service, and stop', { timeout: 120000 }, async () => {
  const port = await freePort();
  const a = (await call('/api/services', { method: 'POST', body: { name: 'A', url: `http://127.0.0.1:${port}`, folder: FIX, cmd: `node web.js ${port}` } })).data.service;
  assert.equal((await call(`/api/services/${a.id}/start`, { method: 'POST', body: {} })).status, 200);
  const up = await waitFor(async () => { const s = await getSvc(a.id); return s.up && s.run?.phase === 'running' && s; });
  assert.equal(up.run.movedTo, null);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8')).runs[a.id].procStart);
  if (process.platform !== 'win32') {
    for (const f of ['state.json', 'services.json', `logs/${a.id}.log`]) assert.equal(fs.statSync(path.join(dataDir, f)).mode & 0o777, 0o600, f);
    assert.equal(fs.statSync(path.join(dataDir, 'logs')).mode & 0o777, 0o700);
  }

  const g = (await call(`/api/guess?url=${encodeURIComponent(`http://localhost:${port}`)}`)).data;
  assert.equal(g.off, false);
  assert.equal(g.folder.toLowerCase(), ROOT.toLowerCase()); // nearest folder with package.json
  assert.equal(g.cmd, `node web.js ${port}`);
  assert.equal(g.cwd.replace(/\\$/, '').toLowerCase(), FIX.toLowerCase());

  const scan = (await call('/api/scan')).data.servers.find((x) => x.port === port);
  assert.equal(scan.title, 'fixture');
  assert.deepEqual(scan.registered, ['A']);

  const b = (await call('/api/services', { method: 'POST', body: { name: 'B', url: `http://127.0.0.1:${port}`, folder: FIX, cmd: `node web.js ${port}` } })).data.service;
  const c = await call(`/api/services/${b.id}/start`, { method: 'POST', body: {} });
  assert.equal(c.status, 409);
  assert.equal(c.data.conflict.kind, 'service');
  assert.equal(c.data.conflict.id, a.id);

  assert.equal((await call(`/api/services/${b.id}/start`, { method: 'POST', body: { stopOwner: true } })).status, 200);
  await waitFor(async () => (await getSvc(b.id)).run?.phase === 'running');
  assert.equal((await getSvc(a.id)).run, null);

  await call(`/api/services/${b.id}/stop`, { method: 'POST' });
  await waitFor(async () => !(await getSvc(b.id)).up);
  assert.equal((await call(`/api/guess?url=${encodeURIComponent(`http://localhost:${port}`)}`)).data.off, true);
});

test('a program the portal did not start is reported, not stopped', { timeout: 60000 }, async () => {
  const port = await freePort();
  const ext = spawn(process.execPath, [path.join(FIX, 'web.js'), String(port)], { stdio: 'ignore' });
  outside.push(ext);
  await waitFor(async () => { try { return (await fetch(`http://127.0.0.1:${port}/`)).ok; } catch { return false; } });
  const s = (await call('/api/services', { method: 'POST', body: { name: 'C', url: `http://127.0.0.1:${port}`, folder: FIX, cmd: `node web.js ${port}` } })).data.service;
  const r = await call(`/api/services/${s.id}/start`, { method: 'POST', body: { stopOwner: true } });
  assert.equal(r.status, 409);
  assert.equal(r.data.conflict.kind, 'process');
  assert.equal(r.data.conflict.pid, ext.pid);
  assert.equal(ext.exitCode, null);
});

test('a server that moves to another port is noticed', { timeout: 60000 }, async () => {
  // The address says one free port; the command asks for a busy one and falls back to the next.
  const port = await freePort();
  const busy = await freePort();
  const blocker = net.createServer().listen(busy, '127.0.0.1');
  await new Promise((res) => blocker.on('listening', res));
  const s = (await call('/api/services', { method: 'POST', body: { name: 'D', url: `http://127.0.0.1:${port}`, folder: FIX, cmd: `node web.js ${busy} --fallback` } })).data.service;
  assert.equal((await call(`/api/services/${s.id}/start`, { method: 'POST', body: {} })).status, 200);
  const moved = await waitFor(async () => (await getSvc(s.id)).run?.movedTo, 40000);
  assert.equal(moved, busy + 1);
  blocker.close();
  await call(`/api/services/${s.id}/dismiss`, { method: 'POST' });
  assert.equal((await getSvc(s.id)).run.movedTo, null);
  await call(`/api/services/${s.id}/stop`, { method: 'POST' });
});

test('a server that exits early shows its exit code and output', { timeout: 60000 }, async () => {
  const port = await freePort();
  const s = (await call('/api/services', { method: 'POST', body: { name: 'E', url: `http://127.0.0.1:${port}`, folder: FIX, cmd: `node web.js ${port} --fail` } })).data.service;
  assert.equal((await call(`/api/services/${s.id}/start`, { method: 'POST', body: {} })).status, 200);
  const r = await waitFor(async () => { const x = await getSvc(s.id); return x.run?.phase === 'failed' && x.run; });
  assert.equal(r.exitCode, 3);
  assert.match((await call(`/api/services/${s.id}/log`)).data.log, /Error: boom/);
  assert.equal((await call(`/api/services/${s.id}`, { method: 'DELETE' })).status, 200);
  assert.equal(await getSvc(s.id), undefined);
});

test('missing folder and command are refused before starting', async () => {
  const s = (await call('/api/services', { method: 'POST', body: { name: 'F', url: 'http://127.0.0.1:1' } })).data.service;
  assert.equal((await call(`/api/services/${s.id}/start`, { method: 'POST', body: {} })).data.error, 'no_command');
  await call(`/api/services/${s.id}`, { method: 'PUT', body: { name: 'F', url: 'http://127.0.0.1:1', folder: path.join(FIX, 'nope'), cmd: 'x' } });
  assert.equal((await call(`/api/services/${s.id}/start`, { method: 'POST', body: {} })).data.error, 'no_folder');
  const cmds = (await call(`/api/commands?folder=${encodeURIComponent(ROOT)}`)).data;
  assert.equal(cmds.commands[0], 'npm start');
  assert.equal(cmds.static, `node "${path.join(ROOT, 'server', 'static.js')}"`);
});

test('a tool keeps its icon while it is stopped', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const srv = http.createServer((req, res) => {
    if (req.url === '/icon.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png); }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<link rel="icon" href="/icon.png"><title>ok</title>');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const s = (await call('/api/services', { method: 'POST', body: { name: 'Pic', url } })).data.service;
  try {
    const want = `data:image/png;base64,${png.toString('base64')}`;
    assert.equal((await getSvc(s.id)).icon, want);
    await new Promise((r) => { srv.close(r); srv.closeAllConnections(); });
    const down = await getSvc(s.id);
    assert.equal(down.up, false);
    assert.equal(down.icon, want, 'the saved picture is shown while the tool is stopped');
  } finally {
    await call(`/api/services/${s.id}`, { method: 'DELETE' });
    if (srv.listening) srv.close();
    srv.closeAllConnections();
  }
});

test('an error page does not stick as the service icon', async () => {
  let broken = true;
  const srv = http.createServer((req, res) => {
    if (broken) { res.writeHead(500); return res.end('{"error":"boom"}'); }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<link rel="icon" href="icon.svg"><title>ok</title>');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const s = (await call('/api/services', { method: 'POST', body: { name: 'Err', url } })).data.service;
  try {
    await getSvc(s.id);
    broken = false;
    assert.equal((await getSvc(s.id)).icon, `${url}/icon.svg`);
  } finally {
    await call(`/api/services/${s.id}`, { method: 'DELETE' });
    srv.close();
  }
});

test('restart stops a service and starts it again with its command; a second click meanwhile is refused', { timeout: 90000 }, async () => {
  const port = await freePort();
  const s = (await call('/api/services', { method: 'POST', body: { name: 'R', url: `http://127.0.0.1:${port}`, folder: FIX, cmd: `node web.js ${port}` } })).data.service;
  assert.equal((await call(`/api/services/${s.id}/start`, { method: 'POST', body: {} })).status, 200);
  const first = await waitFor(async () => { const x = await getSvc(s.id); return x.up && x.run?.phase === 'running' && x.run; });
  const second = (async () => { await sleep(50); return call(`/api/services/${s.id}/restart`, { method: 'POST', body: {} }); })();
  const r = await call(`/api/services/${s.id}/restart`, { method: 'POST', body: {} });
  assert.equal(r.status, 200);
  const again = await second;
  assert.equal(again.status, 409);
  assert.equal(again.data.error, 'restarting');
  const now = await waitFor(async () => { const x = await getSvc(s.id); return x.up && x.run?.phase === 'running' && x; });
  assert.notEqual(now.run.pid, first.pid);
  assert.equal(now.restarting, false);
  await call(`/api/services/${s.id}/stop`, { method: 'POST' });
});

test('restart also works for a server started outside docket', { timeout: 90000 }, async () => {
  const port = await freePort();
  const ext = spawn(process.execPath, [path.join(FIX, 'web.js'), String(port)], { stdio: 'ignore' });
  outside.push(ext);
  await waitFor(async () => { try { return (await fetch(`http://127.0.0.1:${port}/`)).ok; } catch { return false; } });
  const s = (await call('/api/services', { method: 'POST', body: { name: 'X', url: `http://127.0.0.1:${port}`, folder: FIX, cmd: `node web.js ${port}` } })).data.service;
  assert.equal((await call(`/api/services/${s.id}/restart`, { method: 'POST', body: {} })).status, 200);
  await waitFor(() => ext.exitCode !== null || ext.signalCode !== null, 10000);
  const now = await waitFor(async () => { const x = await getSvc(s.id); return x.up && x.run?.phase === 'running' && x; });
  assert.notEqual(now.run.pid, ext.pid);
  await call(`/api/services/${s.id}/stop`, { method: 'POST' });
});

test('restart without a command is refused before anything stops', async () => {
  const s = (await call('/api/services', { method: 'POST', body: { name: 'N', url: 'http://127.0.0.1:1' } })).data.service;
  assert.equal((await call(`/api/services/${s.id}/restart`, { method: 'POST', body: {} })).data.error, 'no_command');
});

test("docket's own address can't be added as a service", async () => {
  const own = new URL(base).port;
  for (const url of [`http://127.0.0.1:${own}`, `http://localhost:${own}/`, `http://[::1]:${own}`]) {
    const r = await call('/api/services', { method: 'POST', body: { name: 'docket', url } });
    assert.equal(r.status, 400, url);
    assert.equal(r.data.error, 'own_address', url);
  }
  const s = (await call('/api/services', { method: 'POST', body: { name: 'Other', url: 'http://127.0.0.1:1' } })).data.service;
  assert.equal((await call(`/api/services/${s.id}`, { method: 'PUT', body: { name: 'Other', url: `http://127.0.0.1:${own}` } })).data.error, 'own_address');
  await call(`/api/services/${s.id}`, { method: 'DELETE' });
});
