// Restarting docket's own server from the desktop app (desktop/restart.js), with a fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { makeRestarter } from '../desktop/restart.js';
import port from '../desktop/port.js';

const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const serve = (p) => new Promise((r, j) => {
  const s = net.createServer((c) => c.end());
  s.socks = new Set();
  s.on('connection', (c) => { s.socks.add(c); c.on('close', () => s.socks.delete(c)); });
  s.once('error', j);
  s.listen(p, '127.0.0.1', () => r(s));
});
const close = (s) => new Promise((r) => { if (!s.listening) return r(); s.close(() => r()); for (const c of s.socks) c.destroy(); });

// A fake docket server on a port that the restarter stops and starts like the app does.
function fakeDocket(p) {
  const fake = { server: null, starts: 0, stops: 0 };
  fake.stop = async () => { fake.stops++; if (fake.server) await close(fake.server); fake.server = null; };
  fake.start = async () => { fake.starts++; fake.server = await serve(p); };
  fake.isFree = async () => !(await port.portHolder(p));
  return fake;
}

test('restart stops the server, waits for the port, and starts it again', async () => {
  const p = await freePort();
  const fake = fakeDocket(p);
  await fake.start();
  const restart = makeRestarter({ ...fake, waitMs: 3000, stepMs: 50 });
  assert.deepEqual(await restart(), { ok: true });
  assert.equal(fake.stops, 1);
  assert.equal(fake.starts, 2);
  assert.equal(fake.server.listening, true);
  await fake.stop();
});

test('a second click while it runs joins the same restart', async () => {
  const p = await freePort();
  const fake = fakeDocket(p);
  await fake.start();
  const restart = makeRestarter({ ...fake, waitMs: 3000, stepMs: 50 });
  const [a, b] = await Promise.all([restart(), restart()]);
  assert.deepEqual(a, { ok: true });
  assert.equal(a, b);
  assert.equal(fake.stops, 1);
  assert.equal(fake.starts, 2);
  assert.deepEqual(await restart(), { ok: true }, 'a later click restarts again');
  assert.equal(fake.stops, 2);
  await fake.stop();
});

test('when another program keeps the port, it gives up without starting', async () => {
  const p = await freePort();
  const fake = fakeDocket(p);
  const other = await serve(p); // not stopped by the restarter
  try {
    const restart = makeRestarter({ ...fake, waitMs: 300, stepMs: 50 });
    assert.deepEqual(await restart(), { error: 'port_busy' });
    assert.equal(fake.starts, 0);
  } finally {
    await close(other);
  }
});

test('a failed stop or start is reported, and the next click runs again', async () => {
  let starts = 0;
  const failingStop = makeRestarter({ stop: async () => { throw new Error('stop failed'); }, isFree: async () => true, start: async () => { starts++; } });
  await assert.rejects(failingStop(), /stop failed/);
  assert.equal(starts, 0);
  const failingStart = makeRestarter({ stop: async () => {}, isFree: async () => true, start: async () => { throw new Error('start failed'); } });
  await assert.rejects(failingStart(), /start failed/);
  await assert.rejects(failingStart(), /start failed/);
});
