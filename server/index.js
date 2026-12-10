// docket portal: one page for the web tools running on this PC.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, DATA_DIR, LOG_DIR, WEB_DIR, portFromArgs } from './paths.js';
import { Store, validateService, validateDesktop, portOf, isOwnAddress } from './store.js';
import { Runner } from './runner.js';
import { probe, iconOf, fetchImage } from './page.js';
import { scanHttp, listListening } from './ports.js';
import { processTable, guessLaunch, folderCommands, stillOurs } from './procs.js';
import { takeKey, hasKey } from './key.js';

const PORT = portFromArgs();
const KEY = takeKey();
if (!KEY) {
  console.error('docket opens only through its desktop app. In the docket folder, run: npm start');
  process.exit(1);
}

// File modes do nothing on Windows: give the folder an ACL for this user only (its files inherit it).
function windowsOwnerOnly(dir) {
  if (process.platform !== 'win32') return;
  const user = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
  try {
    execFileSync('icacls', [dir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`], { stdio: 'ignore', windowsHide: true });
  } catch {
    console.warn(`Could not limit ${path.basename(dir)}/ to this user with icacls`);
  }
}

// data/ holds the service commands: only this user may read it.
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
fs.chmodSync(DATA_DIR, 0o700);
windowsOwnerOnly(DATA_DIR);

const store = new Store(DATA_DIR);
const runner = new Runner(store, LOG_DIR);

// Pick up processes started before the portal was restarted. A pid that now belongs to another
// process (after a reboot or pid reuse) is dropped, never adopted.
for (const [id, r] of Object.entries(store.runs)) {
  if (!store.get(id) || (r.phase !== 'failed' && !(await stillOurs(r)))) store.setRun(id, null);
  else if (r.phase === 'starting') runner.watch(id);
}

// Page facts (icon, framing) change rarely; keep them for a while.
const pageCache = new Map(); // url -> { at, icon }
const PAGE_TTL = 10 * 60_000;

async function serviceStatus(s) {
  const res = await probe(s.url, { timeout: 1500, tries: 2 });
  // Down: forget what its page said, so it is read again once it is back (maybe with new headers)
  if (!res.ok) pageCache.delete(s.url);
  let page = pageCache.get(s.url);
  if (res.ok && (!page || Date.now() - page.at > PAGE_TTL)) {
    const full = await probe(s.url, { timeout: 2500, wantBody: true });
    if (full.ok && full.status < 400) {
      page = { at: Date.now(), icon: iconOf(full.body, s.url) };
      pageCache.set(s.url, page);
      // Keep the picture itself, so the icon still shows when the tool is stopped.
      const image = await fetchImage(page.icon);
      if (image) store.setIcon(s.id, image);
    }
  }
  return { ...s, port: portOf(s.url), up: res.ok, icon: store.getIcon(s.id) || page?.icon || '', run: runner.info(s.id), restarting: runner.restarting.has(s.id), self: isOwnAddress(s.url, PORT) };
}

// ---------- HTTP plumbing ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.json': 'application/json', '.png': 'image/png' };
// Scripts and styles only from this server. In the desktop app registered tools open in webviews from their
// own address, and their icons come from there too (iconOf keeps only the tool's own origin)
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data:; frame-src http: https:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer' };

function send(res, status, body) {
  res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  } catch {
    res.writeHead(400, BASE_HEADERS);
    return res.end('Bad request');
  }
  const file = path.resolve(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, BASE_HEADERS);
    return res.end('Not found');
  }
  res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

// The command that serves a folder of plain files (server/static.js); the port is added by the page.
// Left out if docket's own path has characters a shell would read.
const STATIC_FILE = path.join(ROOT, 'server', 'static.js');
const STATIC_CMD = /["%$`!]/.test(STATIC_FILE) ? '' : `node "${STATIC_FILE}"`;

// What a browser (or anything but the desktop app) gets.
// docket://open starts the app or brings it forward (desktop/link.js); nothing in the link is read.
const NOT_DESKTOP = `<!doctype html><html lang="en"><meta charset="utf-8"><title>docket</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:34em;margin:4em auto;padding:0 1em">
<h1 style="font-size:1.4em">docket opens in its desktop app</h1>
<p><a href="docket://open" style="display:inline-block;padding:.5em 1.2em;border-radius:6px;background:#1f6feb;color:#fff;text-decoration:none">Open the docket app</a></p>
<p style="color:#59636e">Nothing happened? Start it with <code>npm start</code> in the docket folder. The button works once the app has been started from that folder.</p>
</body></html>`;

const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));

// ---------- API ----------
async function api(req, res, url) {
  // The API can run commands on this PC: only docket's page may call it. The key header (checked before)
  // forces a CORS preflight that this server never approves, and a sent Origin must be ours.
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) return send(res, 403, { error: 'forbidden' });
  // The desktop app checks that the server on its port is the one it started.
  if (url.pathname === '/api/hello' && req.method === 'GET') return send(res, 200, { name: 'docket' });

  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const m = req.method;

  if (parts[0] === 'services' && parts.length === 1) {
    if (m === 'GET') {
      runner.forgetEnded();
      const list = await Promise.all(store.list().map(serviceStatus));
      return send(res, 200, { services: list });
    }
    if (m === 'POST') {
      const v = validateService(await readBody(req));
      if (v.error) return send(res, 400, { error: v.error });
      if (isOwnAddress(v.value.url, PORT)) return send(res, 400, { error: 'own_address' });
      return send(res, 201, { service: store.add(v.value) });
    }
  }

  if (parts[0] === 'services' && parts[1]) {
    const id = parts[1];
    const s = store.get(id);
    if (!s) return send(res, 404, { error: 'not_found' });
    const action = parts[2];
    if (!action && m === 'PUT') {
      const v = validateService(await readBody(req));
      if (v.error) return send(res, 400, { error: v.error });
      if (isOwnAddress(v.value.url, PORT)) return send(res, 400, { error: 'own_address' });
      if (v.value.url !== s.url) runner.clearMoved(id);
      return send(res, 200, { service: store.update(id, v.value) });
    }
    if (!action && m === 'DELETE') {
      runner.unwatch(id);
      store.setRun(id, null); // a process it started keeps running; the portal just forgets it
      store.remove(id);
      return send(res, 200, { ok: true });
    }
    if (action === 'start' && m === 'POST') {
      const body = await readBody(req);
      pageCache.delete(store.get(id)?.url); // a restart may change its icon
      const r = await runner.start(id, { stopOwner: !!body.stopOwner });
      if (r.conflict) return send(res, 409, r);
      if (r.error) return send(res, 400, r);
      return send(res, 200, r);
    }
    // docket itself is restarted from its menu (desktop app), never started or stopped as a service.
    if (['start', 'stop', 'restart'].includes(action) && isOwnAddress(s.url, PORT)) return send(res, 400, { error: 'own_address' });
    if (action === 'restart' && m === 'POST') {
      pageCache.delete(s.url); // a restart may change its icon
      const r = await runner.restart(id);
      if (r.conflict) return send(res, 409, r);
      if (r.error) return send(res, r.error === 'restarting' ? 409 : 400, r);
      return send(res, 200, r);
    }
    if (action === 'stop' && m === 'POST') {
      const r = await runner.stop(id);
      return send(res, r.error ? 400 : 200, r);
    }
    if (action === 'dismiss' && m === 'POST') {
      runner.clearMoved(id);
      runner.clearFailed(id);
      return send(res, 200, { ok: true });
    }
    if (action === 'log' && m === 'GET') return send(res, 200, { log: runner.tail(id, Number(url.searchParams.get('lines')) || 40) });
  }

  // Icon places and folders on the desktop, kept here so every browser (and the desktop app) shows the same.
  if (parts[0] === 'desktop' && parts.length === 1) {
    if (m === 'GET') return send(res, 200, { desktop: store.getDesktop() });
    if (m === 'PUT') {
      const v = validateDesktop(await readBody(req));
      if (v.error) return send(res, 400, { error: v.error });
      store.setDesktop(v.value);
      return send(res, 200, { desktop: v.value });
    }
  }

  if (parts[0] === 'scan' && m === 'GET') {
    const found = await scanHttp({ exclude: [PORT] });
    const byPort = new Map();
    for (const s of store.list()) {
      const p = portOf(s.url);
      if (!byPort.has(p)) byPort.set(p, []);
      byPort.get(p).push(s.name);
    }
    return send(res, 200, { servers: found.map((f) => ({ ...f, registered: byPort.get(f.port) || [] })) });
  }

  if (parts[0] === 'guess' && m === 'GET') {
    const port = portOf(url.searchParams.get('url') || '');
    if (!port) return send(res, 400, { error: 'url' });
    const row = (await listListening()).find((r) => r.port === port);
    if (!row) return send(res, 200, { port, off: true });
    const table = await processTable([row.pid]);
    const g = guessLaunch(table, row.pid);
    if (!g || !g.cwd) return send(res, 200, { port, off: false, pid: row.pid, proc: g?.proc || '', folder: '', cmd: '' });
    return send(res, 200, { port, off: false, ...g });
  }

  if (parts[0] === 'commands' && m === 'GET') {
    const folder = url.searchParams.get('folder') || '';
    if (!path.isAbsolute(folder)) return send(res, 200, { exists: false, commands: [] });
    return send(res, 200, { ...folderCommands(folder), static: STATIC_CMD });
  }

  return send(res, 404, { error: 'not_found' });
}

const server = http.createServer(async (req, res) => {
  if (!allowedHosts.has(req.headers.host || '')) { res.writeHead(403); return res.end('Forbidden host'); }
  if (!hasKey(req, KEY)) {
    res.writeHead(403, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(NOT_DESKTOP);
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, BASE_HEADERS); return res.end(); }
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    // Details (paths, stack) stay in the server log.
    if (!res.headersSent) send(res, 500, { error: 'internal' });
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} is in use. Stop the program that holds it, or start docket with DOCKET_PORTAL_PORT set to another port.`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => console.log(`docket portal: http://127.0.0.1:${PORT}`));

