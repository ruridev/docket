// Serves the current folder as a read-only static site: node static.js <port>
//
// docket offers this command for a folder of plain files (no server of their own), so they can be
// registered and opened like any other tool. It listens on 127.0.0.1 only, answers only requests
// addressed to that port (DNS rebinding), and never serves hidden files or anything outside the folder.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm',
};
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function fail(res, status, text) {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

/** The request handler for `root` (an absolute folder) served on `port`. */
export function staticHandler(root, port) {
  const top = fs.realpathSync(root);
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return (req, res) => {
    if (!hosts.has(req.headers.host)) return fail(res, 403, 'Forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed');
    let parts;
    try { parts = new URL(req.url, 'http://x').pathname.split('/').map(decodeURIComponent); } catch { return fail(res, 400, 'Bad request'); }
    // Hidden names (.git, .env) and "..": never served. A "/" or "\" inside a decoded part is refused too.
    if (parts.some((p) => p.startsWith('.') || /[\\/\0]/.test(p))) return fail(res, 404, 'Not found');
    let file;
    try { file = fs.realpathSync(path.join(top, ...parts)); } catch { return fail(res, 404, 'Not found'); }
    // A symlink may point anywhere: check where it really is.
    if (file !== top && !file.startsWith(top + path.sep)) return fail(res, 404, 'Not found');
    const stat = fs.statSync(file);
    if (stat.isDirectory()) {
      const pathname = new URL(req.url, 'http://x').pathname;
      if (!pathname.endsWith('/')) { res.writeHead(301, { ...HEADERS, Location: `${pathname}/` }); return res.end(); }
      const index = path.join(file, 'index.html');
      if (fs.existsSync(index)) return sendFile(req, res, index, fs.statSync(index));
      const names = fs.readdirSync(file, { withFileTypes: true }).filter((d) => !d.name.startsWith('.'))
        .map((d) => (d.isDirectory() ? `${d.name}/` : d.name)).sort();
      const body = `<!doctype html><meta charset="utf-8"><title>${esc(pathname)}</title><ul>\n${names.map((n) => `<li><a href="${esc(encodeURIComponent(n.replace(/\/$/, '')) + (n.endsWith('/') ? '/' : ''))}">${esc(n)}</a></li>`).join('\n')}\n</ul>\n`;
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    return sendFile(req, res, file, stat);
  };
}

function sendFile(req, res, file, stat) {
  res.writeHead(200, {
    ...HEADERS,
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Last-Modified': stat.mtime.toUTCString(),
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 8000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Usage: node static.js <port>');
    process.exit(2);
  }
  http.createServer(staticHandler(process.cwd(), port)).listen(port, '127.0.0.1', () => {
    console.log(`Serving this folder at http://127.0.0.1:${port}`);
  });
}
