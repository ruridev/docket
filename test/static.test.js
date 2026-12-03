import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { staticHandler } from '../server/static.js';

let base, root, server, port;

before(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-static-'));
  root = path.join(base, 'site');
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, 'docs', 'a b.html'), '<title>A</title>');
  fs.writeFileSync(path.join(root, 'docs', 'note.txt'), 'hello');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(root, '.git', 'config'), 'x');
  fs.writeFileSync(path.join(base, 'outside.txt'), 'outside');
  try { fs.symlinkSync(path.join(base, 'outside.txt'), path.join(root, 'link.txt')); } catch { /* no symlinks here */ }
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  server.on('request', staticHandler(root, port));
});

after(() => {
  server.close();
  fs.rmSync(base, { recursive: true, force: true });
});

function get(pathname, { method = 'GET', host } = {}) {
  return new Promise((resolve, reject) => {
    // Raw request: keeps "..", "%2e%2e" and the Host header as given.
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers: { host: host || `127.0.0.1:${port}` } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('static: serves files with type, size and date', async () => {
  const r = await get('/docs/note.txt');
  assert.equal(r.status, 200);
  assert.equal(r.body, 'hello');
  assert.match(r.headers['content-type'], /^text\/plain/);
  assert.equal(r.headers['content-length'], '5');
  assert.ok(r.headers['last-modified']);
  const h = await get('/docs/a%20b.html', { method: 'HEAD' });
  assert.equal(h.status, 200);
  assert.match(h.headers['content-type'], /^text\/html/);
});

test('static: lists a folder without hidden entries', async () => {
  assert.equal((await get('/docs')).status, 301);
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.body, /href="docs\/"/);
  assert.doesNotMatch(r.body, /\.env|\.git/);
  assert.match((await get('/docs/')).body, /href="a%20b\.html"/);
});

test('static: never serves hidden files or anything outside the folder', async () => {
  for (const p of ['/.env', '/.git/config', '/%2e%2e/outside.txt', '/../outside.txt', '/docs/..%2f..%2foutside.txt', '/docs%5c..%5c..%5coutside.txt', '/link.txt', '/missing']) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assert.doesNotMatch(r.body, /outside|SECRET/, p);
  }
});

test('static: answers only its own host and only reads', async () => {
  assert.equal((await get('/docs/note.txt', { host: 'evil.example:80' })).status, 403);
  assert.equal((await get('/docs/note.txt', { host: `localhost:${port}` })).status, 200);
  assert.equal((await get('/docs/note.txt', { method: 'POST' })).status, 405);
});
