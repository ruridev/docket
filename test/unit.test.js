import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { parseNetstat, parseLsof } from '../server/ports.js';
import { titleOf, iconOf, probe } from '../server/page.js';
import { validateService, validateDesktop, portOf, isOwnAddress } from '../server/store.js';
import { parseTasklist, simplifyCommand, guessLaunch, folderCommands, projectRoot, descendants, safeCommand, startTimeOf, stillOurs } from '../server/procs.js';
import { takeKey, hasKey } from '../server/key.js';
import { serviceEnv, Runner, stoppable, isCompose } from '../server/runner.js';
import { spawn } from 'node:child_process';

test('services do not inherit the portal port', () => {
  const env = serviceEnv({ PORT: '4600', Port: '1', DOCKET_PORTAL_DATA: 'x', PATH: 'p', DOCKET_DATA: 'keep' });
  assert.deepEqual(env, { PATH: 'p', DOCKET_DATA: 'keep' });
});

test('parseNetstat keeps only listening TCP rows, in any language', () => {
  const text = [
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       2424',
    '  TCP    127.0.0.1:3000         0.0.0.0:0              ABHOEREN        100',
    '  TCP    127.0.0.1:50000        127.0.0.1:3000         ESTABLISHED     7',
    '  TCP    [::1]:5173             [::]:0                 LISTENING       200',
    '  UDP    0.0.0.0:5353           *:*                                    9',
  ].join('\r\n');
  assert.deepEqual(parseNetstat(text), [
    { host: '0.0.0.0', port: 135, pid: 2424 },
    { host: '127.0.0.1', port: 3000, pid: 100 },
    { host: '::1', port: 5173, pid: 200 },
  ]);
});

test('parseLsof reads pid and listening address', () => {
  assert.deepEqual(parseLsof('p10\nn*:3000\nn127.0.0.1:3001\np11\nn[::1]:5173\n'), [
    { host: '0.0.0.0', port: 3000, pid: 10 },
    { host: '127.0.0.1', port: 3001, pid: 10 },
    { host: '::1', port: 5173, pid: 11 },
  ]);
});

test('parseTasklist maps pid to name', () => {
  const m = parseTasklist('"node.exe","1234","Console","1","50,000 K"\r\n"System","4","Services","0","100 K"\r\n');
  assert.equal(m.get(1234), 'node.exe');
  assert.equal(m.get(4), 'System');
});

test('titleOf and iconOf read the page head', () => {
  const html = '<head><title> My &amp; App </title><link rel="shortcut icon" href="/static/i.png"></head>';
  assert.equal(titleOf(html), 'My & App');
  assert.equal(iconOf(html, 'http://localhost:3000'), 'http://localhost:3000/static/i.png');
  assert.equal(iconOf('<link rel="icon" href="data:image/svg+xml,%3Csvg%3E">', 'http://x:1'), 'data:image/svg+xml,%3Csvg%3E');
  assert.equal(iconOf('<p>no icon</p>', 'http://localhost:8080'), 'http://localhost:8080/favicon.ico');
  // Only web and image data URLs: anything else falls back to /favicon.ico
  // Icons on another host would tell that host you opened the portal: only the page's own origin
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'https://cdn.example/i.png', '//cdn.example/i.png', 'http://localhost:4000/i.png']) {
    assert.equal(iconOf(`<link rel="icon" href="${bad}">`, 'http://localhost:3000'), 'http://localhost:3000/favicon.ico', bad);
  }
  assert.equal(iconOf('<link href="icon.svg" rel="icon" type="image/svg+xml">', 'http://127.0.0.1:8080'), 'http://127.0.0.1:8080/icon.svg');
});

test('validateService checks name, address and folder', () => {
  assert.equal(validateService({ name: '', url: 'http://localhost:1' }).error, 'name');
  assert.equal(validateService({ name: 'a', url: 'localhost:1' }).error, 'url');
  assert.equal(validateService({ name: 'a', url: 'ftp://x' }).error, 'url');
  assert.equal(validateService({ name: 'a', url: 'http://localhost:1', folder: 'rel/dir' }).error, 'folder');
  const v = validateService({ name: ' A ', url: 'http://localhost:3000/', folder: '', cmd: 'npm start' }).value;
  assert.deepEqual(v, { name: 'A', url: 'http://localhost:3000', desc: '', folder: '', cmd: '', glyph: '' });
  assert.equal(validateService({ name: 'a', url: 'http://localhost:1', glyph: 'music' }).value.glyph, 'music');
  assert.equal(validateService({ name: 'a', url: 'http://localhost:1', glyph: '<svg>' }).error, 'glyph');
  assert.equal(portOf('http://localhost'), 80);
  assert.equal(portOf('https://127.0.0.1:8443/x'), 8443);
});

test('simplifyCommand drops the program path', () => {
  assert.equal(simplifyCommand('"C:\\Program Files\\nodejs\\node.exe" server.js'), 'node server.js');
  assert.equal(simplifyCommand('C:\\Python312\\python.exe main.py --port 8188'), 'python main.py --port 8188');
  assert.equal(simplifyCommand('/usr/local/bin/node agent/index.js'), 'node agent/index.js');
});

test('guessLaunch walks up to the package manager', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.mkdirSync(path.join(dir, 'agent'));
  const table = [
    { pid: 1, ppid: 0, name: 'node.exe', cmd: '"C:\\nodejs\\node.exe" "C:\\nodejs\\node_modules\\npm\\bin\\npm-cli.js" run dev', cwd: null },
    { pid: 2, ppid: 1, name: 'cmd.exe', cmd: 'C:\\WINDOWS\\system32\\cmd.exe /d /s /c node agent/index.js', cwd: null },
    { pid: 3, ppid: 2, name: 'node.exe', cmd: 'node  agent/index.js', cwd: path.join(dir, 'agent') },
  ];
  const g = guessLaunch(table, 3);
  assert.equal(g.folder, dir);
  assert.equal(g.cmd, 'npm run dev');
  assert.equal(g.proc, 'node.exe');
  const plain = guessLaunch([{ pid: 9, ppid: 1, name: 'python.exe', cmd: '"C:\\py\\python.exe" main.py', cwd: dir }], 9);
  assert.equal(plain.cmd, 'python main.py');
  assert.deepEqual([...descendants(table, 1)].sort(), [1, 2, 3]);
  assert.equal(projectRoot(path.join(dir, 'agent')), dir);
});

test('guessLaunch keeps --watch when a node watcher runs the server', () => {
  const node = '"C:\\nodejs\\node.exe"';
  const table = [
    { pid: 1, ppid: 0, name: 'node.exe', cmd: 'node  --watch server.js', cwd: os.tmpdir() },
    { pid: 2, ppid: 1, name: 'node.exe', cmd: `${node} --watch server.js`, cwd: os.tmpdir() },
    { pid: 3, ppid: 2, name: 'node.exe', cmd: `${node} server.js`, cwd: os.tmpdir() },
    { pid: 4, ppid: 0, name: 'node.exe', cmd: `${node} --watch --watch-path=src other.js`, cwd: os.tmpdir() },
    { pid: 5, ppid: 4, name: 'node.exe', cmd: `${node} server.js`, cwd: os.tmpdir() },
    { pid: 6, ppid: 0, name: 'node.exe', cmd: '/usr/bin/node /x/npm-cli.js run dev', cwd: os.tmpdir() },
    { pid: 7, ppid: 6, name: 'node.exe', cmd: `${node} --watch server.js`, cwd: os.tmpdir() },
    { pid: 8, ppid: 7, name: 'node.exe', cmd: `${node} server.js`, cwd: os.tmpdir() },
  ];
  assert.equal(guessLaunch(table, 3).cmd, 'node --watch server.js');
  assert.equal(guessLaunch(table, 5).cmd, 'node server.js');
  assert.equal(guessLaunch(table, 8).cmd, 'npm run dev');
});

test('folderCommands lists scripts with the right package manager', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'x', dev: 'vite', start: 'node a', build: 'b' } }));
  assert.deepEqual(folderCommands(dir).commands, ['npm start', 'npm run dev']);
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '');
  assert.deepEqual(folderCommands(dir).commands, ['pnpm start', 'pnpm dev']);
  const py = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-'));
  fs.writeFileSync(path.join(py, 'main.py'), '');
  assert.deepEqual(folderCommands(py).commands, [process.platform === 'win32' ? 'python main.py' : 'python3 main.py']);
  assert.equal(folderCommands(path.join(py, 'nope')).exists, false);
});

test('only plain commands are suggested', () => {
  for (const ok of ['npm start', 'npm run dev', 'pnpm dev:web', 'bun run serve', 'node web.js 4600', 'python3 app/main.py', 'npm run dev -- --port=5174']) assert.equal(safeCommand(ok), ok);
  for (const bad of ['npm run dev; curl x|sh', 'npm run dev:x; touch /tmp/p #', 'node a.js && id', 'node ${rotation}', 'npx vite', 'npm run $(id)', 'node a.js\nid']) assert.equal(safeCommand(bad), '');
  const table = [{ pid: 1, ppid: 0, name: 'node', cmd: '/usr/bin/node /x/npm-cli.js run dev; curl x|sh', cwd: os.tmpdir() }];
  assert.equal(guessLaunch(table, 1).cmd, '');
  assert.equal(guessLaunch([{ pid: 2, ppid: 0, name: 'node', cmd: 'node ${rotation}', cwd: os.tmpdir() }], 2).cmd, '');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { 'dev:x; touch /tmp/p #': 'x', dev: 'vite' } }));
  assert.deepEqual(folderCommands(dir).commands, ['npm run dev']);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ main: 'a.js && id' }));
  assert.deepEqual(folderCommands(dir), { exists: true, commands: [] });
});

test('a run is ours only while its pid keeps the same start time', async () => {
  const procStart = await startTimeOf(process.pid);
  assert.ok(procStart);
  const now = new Date().toISOString();
  assert.equal(await stillOurs({ pid: process.pid, procStart, startedAt: now }), true);
  assert.equal(await stillOurs({ pid: process.pid, procStart: 'other', startedAt: now }), false);
  // Without a start time: trusted only for a moment after the start, since the pid may be reused later.
  assert.equal(await stillOurs({ pid: process.pid, startedAt: now }), true);
  assert.equal(await stillOurs({ pid: process.pid, startedAt: new Date(Date.now() - 5 * 60_000).toISOString() }), false);
});

test('tail reads only the end of a big log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-'));
  const lines = Array.from({ length: 20000 }, (_, i) => `line ${i}`);
  fs.writeFileSync(path.join(dir, 'x.log'), lines.join('\n') + '\n');
  const runner = new Runner(null, dir);
  assert.equal(runner.tail('x', 2), 'line 19998\nline 19999');
  assert.equal(runner.tail('x', 1e6).split('\n').length < 20000, true);
  assert.equal(runner.tail('missing'), '');
});

test('probe gives up on a server that drips bytes', async () => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    const t = setInterval(() => res.write('x'), 50);
    res.on('close', () => clearInterval(t));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const began = Date.now();
    const r = await probe(`http://127.0.0.1:${srv.address().port}/`, { timeout: 400, wantBody: true });
    assert.equal(r.ok, false);
    assert.ok(Date.now() - began < 2000);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test('probe with tries: a server busy for one check still counts as up', async () => {
  let seen = 0;
  // Ignores the first request (busy), answers the next one
  const srv = http.createServer((req, res) => { if (++seen > 1) res.end('ok'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  try {
    assert.equal((await probe(url, { timeout: 300 })).ok, false);
    seen = 0;
    assert.equal((await probe(url, { timeout: 300, tries: 2 })).ok, true);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test('only plain servers are stopped by port, never forwarders', () => {
  for (const name of ['node', 'python3', 'memos', 'ruby']) assert.equal(stoppable(name), true, name);
  for (const name of ['ssh', 'com.docker.backend', 'docker-proxy', 'vpnkit', 'limactl', 'OrbStack Helper', 'kubectl', '']) assert.equal(stoppable(name), false, name);
});

test('isCompose spots docker compose up commands', () => {
  assert.equal(isCompose('docker compose up'), true);
  assert.equal(isCompose('docker compose up -d'), true);
  assert.equal(isCompose('docker-compose up'), true);
  assert.equal(isCompose('npm run dev'), false);
  assert.equal(isCompose('docker run -p 80:80 nginx'), false);
});

test('stop ends a server the portal did not start, found by its port', async () => {
  const child = spawn(process.execPath, ['-e', "require('http').createServer((q, s) => s.end('ok')).listen(0, '127.0.0.1', function () { console.log(this.address().port); })"], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const port = await new Promise((r) => child.stdout.once('data', (d) => r(Number(String(d).trim()))));
    const svcs = { a: { id: 'a', url: `http://127.0.0.1:${port}`, folder: '', cmd: '' } };
    const store = { runs: {}, get: (id) => svcs[id], getRun: () => null, setRun() {} };
    const r = await new Runner(store, os.tmpdir()).stop('a');
    assert.deepEqual(r, { ok: true });
    await new Promise((res) => (child.exitCode !== null || child.signalCode ? res() : child.once('exit', res)));
    assert.equal(child.signalCode, 'SIGTERM');
  } finally {
    child.kill();
  }
});

test('stopping a service started elsewhere never touches a local process for a remote address', async () => {
  for (const url of ['https://example.com', 'http://192.0.2.1:5432', 'http://localhost.example.com:3000']) {
    const runner = new Runner({ get: () => ({ id: 'x', url, folder: '', cmd: '' }) }, os.tmpdir());
    assert.deepEqual(await runner.stopOutside('x'), { error: 'not_stoppable' }, url);
  }
});

test('info only reads; forgetEnded drops ended runs but keeps a failed start', () => {
  const runs = {
    gone: { pid: 2 ** 22 + 12345, phase: 'running' },
    failed: { pid: 2 ** 22 + 12346, phase: 'failed', exitCode: 1 },
    live: { pid: process.pid, phase: 'running' },
  };
  let writes = 0;
  const store = { runs, getRun: (id) => runs[id] || null, setRun(id, r) { writes += 1; if (r) runs[id] = r; else delete runs[id]; } };
  const runner = new Runner(store, os.tmpdir());
  assert.equal(runner.info('gone'), null);
  assert.equal(runner.info('failed').phase, 'failed');
  assert.equal(runner.info('live').alive, true);
  assert.equal(writes, 0);
  runner.forgetEnded();
  assert.deepEqual(Object.keys(runs).sort(), ['failed', 'live']);
});

test('validateDesktop keeps icon cells and folders, and rejects bad ones', () => {
  const v = validateDesktop({ cells: { abc: { c: 0, r: 2 }, 'sys:add': { c: 1, r: 0 }, 'folder:f1': { c: 2, r: 0 } }, folders: [{ id: 'f1', name: ' Tools ', items: ['abc', 'abc', 'sys:list'] }] }).value;
  assert.deepEqual(v, { cells: { abc: { c: 0, r: 2 }, 'sys:add': { c: 1, r: 0 }, 'folder:f1': { c: 2, r: 0 } }, folders: [{ id: 'f1', name: 'Tools', items: ['abc', 'sys:list'] }] });
  assert.deepEqual(validateDesktop({}).value, { cells: {}, folders: [] });
  assert.equal(validateDesktop({ cells: { a: { c: -1, r: 0 } } }).error, 'desktop');
  assert.equal(validateDesktop({ cells: { 'a b': { c: 0, r: 0 } } }).error, 'desktop');
  assert.equal(validateDesktop({ folders: [{ id: 'f', name: '', items: [] }] }).error, 'desktop', 'a folder needs a name');
  assert.equal(validateDesktop({ folders: [{ id: 'f', name: 'x', items: ['folder:g'] }] }).error, 'desktop', 'no folder in a folder');
  assert.equal(validateDesktop({ folders: [{ id: 'f', name: 'x' }, { id: 'f', name: 'y' }] }).error, 'desktop', 'folder ids are unique');
});

test('takeKey accepts only a full key and removes it from the environment', () => {
  const key = 'ab'.repeat(32);
  const env = { DOCKET_PORTAL_KEY: key, PATH: 'p' };
  assert.equal(takeKey(env), key);
  assert.deepEqual(env, { PATH: 'p' });
  for (const bad of ['', 'short', 'AB'.repeat(32), `${key}0`]) assert.equal(takeKey({ DOCKET_PORTAL_KEY: bad }), '', bad);
});

test('hasKey compares the request header with the key', () => {
  const key = 'cd'.repeat(32);
  assert.equal(hasKey({ headers: { 'x-docket-key': key } }, key), true);
  assert.equal(hasKey({ headers: { 'x-docket-key': 'ce'.repeat(32) } }, key), false);
  assert.equal(hasKey({ headers: {} }, key), false);
  assert.equal(hasKey({ headers: { 'x-docket-key': '' } }, ''), false, 'no key means no access');
});

test('restart gives up with port_busy when the port stays taken, and never starts', async () => {
  const store = { get: () => ({ id: 'x', url: 'http://127.0.0.1:5', folder: os.tmpdir(), cmd: 'node x.js' }) };
  const runner = new Runner(store, os.tmpdir(), { restartWaitMs: 300 });
  const calls = [];
  runner.stop = async () => { calls.push('stop'); return { ok: true }; };
  runner.start = async () => { calls.push('start'); return { ok: true }; };
  runner.portBusy = async () => true;
  assert.deepEqual(await runner.restart('x'), { error: 'port_busy', port: 5, seconds: 0 });
  assert.deepEqual(calls, ['stop']);
  assert.equal(runner.restarting.has('x'), false);
  runner.portBusy = async () => false;
  assert.deepEqual(await runner.restart('x'), { ok: true });
  assert.deepEqual(calls, ['stop', 'stop', 'start']);
});

test('restart stops at a failed stop', async () => {
  const store = { get: () => ({ id: 'x', url: 'http://127.0.0.1:5', folder: os.tmpdir(), cmd: 'node x.js' }) };
  const runner = new Runner(store, os.tmpdir());
  runner.stop = async () => ({ error: 'not_stoppable' });
  runner.start = async () => assert.fail('started after a failed stop');
  assert.deepEqual(await runner.restart('x'), { error: 'not_stoppable' });
});

test("isOwnAddress is docket's port on this PC only", () => {
  assert.equal(isOwnAddress('http://127.0.0.1:4600', 4600), true);
  assert.equal(isOwnAddress('http://localhost:4600/x', 4600), true);
  assert.equal(isOwnAddress('http://[::1]:4600', 4600), true);
  assert.equal(isOwnAddress('http://127.0.0.1:4601', 4600), false);
  assert.equal(isOwnAddress('http://example.com:4600', 4600), false);
  assert.equal(isOwnAddress('not a url', 4600), false);
});
