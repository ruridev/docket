// The desktop app's check of docket's port before it starts the server (desktop/port.js), with fake listeners.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import port from '../desktop/port.js';

const listen = (srv) => {
  srv.socks = new Set();
  srv.on('connection', (s) => { srv.socks.add(s); s.on('close', () => srv.socks.delete(s)); });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
};
const close = (srv) => new Promise((r) => { srv.close(r); for (const s of srv.socks) s.destroy(); });

test('a free port has no holder', async () => {
  const srv = net.createServer();
  const p = await listen(srv);
  await close(srv);
  assert.equal(await port.portHolder(p), null);
});

test('an older or newer docket on the port is recognised by its page', async () => {
  for (const [status, page] of [[200, '<!doctype html><title>docket</title><script src="login.js"></script>'], [403, '<!doctype html><html lang="en"><meta charset="utf-8"><title>docket</title><p>desktop app</p>']]) {
    const srv = http.createServer((req, res) => { res.writeHead(status, { 'Content-Type': 'text/html' }); res.end(page); });
    const p = await listen(srv);
    try {
      assert.deepEqual(await port.portHolder(p), { kind: 'docket' }, String(status));
    } finally { await close(srv); }
  }
});

test('any other program is another program, web server or not', async () => {
  const web = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>my app</title>'); });
  const raw = net.createServer((sock) => sock.end());
  const silent = net.createServer(() => {}); // accepts and never answers
  for (const srv of [web, raw, silent]) {
    const p = await listen(srv);
    try {
      assert.deepEqual(await port.portHolder(p), { kind: 'other' });
    } finally { await close(srv); }
  }
});

test('the message says what holds the port and what to do, and never offers to stop it', () => {
  const d = port.busyMessage({ kind: 'docket' }, 4600);
  assert.match(d.message, /Another docket server .* port 4600/);
  assert.match(d.detail, /Try again/);
  assert.match(d.detail, /DOCKET_PORTAL_PORT=4700/);
  assert.match(d.detail, /never stops the other program/);
  const o = port.busyMessage({ kind: 'other' }, 4700, { proc: 'python.exe', pid: 321 });
  assert.match(o.message, /Port 4700 is used by another program: python\.exe \(PID 321\)/);
  assert.match(o.detail, /DOCKET_PORTAL_PORT=4701/);
  assert.equal(port.busyMessage({ kind: 'other' }, 5000).message, 'Port 5000 is used by another program.');
});
