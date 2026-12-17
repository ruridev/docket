// Before the app starts docket's server: is the port free, and if not, what holds it? The app tells the
// user and waits for them; it never stops the other program itself.
'use strict';

const net = require('node:net');
const http = require('node:http');

// True when something accepts connections on 127.0.0.1:port.
function answers(port, timeout = 1000) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    const done = (v) => { sock.destroy(); resolve(v); };
    sock.setTimeout(timeout, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

// True when this process may listen on 127.0.0.1:port (another program may hold it on another address).
function canListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

// The page at the port: any docket (an older one serves its page or sign-in page, a newer one the page
// that asks for the desktop app) has the title "docket".
function looksLikeDocket(port, timeout = 1500) {
  return new Promise((resolve) => {
    // Always close the connection when done, so the other program's socket is not left half open.
    const done = (v) => { resolve(v); req.destroy(); };
    const req = http.get({ host: '127.0.0.1', port, path: '/', agent: false, headers: { host: `127.0.0.1:${port}` }, timeout }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 65536) done(false); });
      res.on('end', () => done(/<title>\s*docket\s*<\/title>/i.test(body)));
      res.on('error', () => done(false));
    });
    req.on('timeout', () => done(false));
    req.on('error', () => done(false));
  });
}

/** null when the port is free; else { kind: 'docket' | 'other' }. */
async function portHolder(port) {
  if (!(await answers(port)) && (await canListen(port))) return null;
  return { kind: (await looksLikeDocket(port)) ? 'docket' : 'other' };
}

/** The window message for a held port: what holds it, and what to do. */
function busyMessage(holder, port, { proc = '', pid = 0 } = {}) {
  const who = proc ? `${proc}${pid ? ` (PID ${pid})` : ''}` : '';
  const message = holder.kind === 'docket'
    ? `Another docket server is already running on port ${port}.`
    : `Port ${port} is used by another program${who ? `: ${who}` : ''}.`;
  const detail = [
    holder.kind === 'docket'
      ? 'It is probably an older docket started with npm start, or by a job that runs when the PC starts. Stop it (close its terminal, or end that job), then press Try again. Its tools keep running and this app picks them up.'
      : 'Stop that program, then press Try again.',
    `Or quit, and start docket on another port: set DOCKET_PORTAL_PORT (for example DOCKET_PORTAL_PORT=${port === 4700 ? 4701 : 4700}) before npm start.`,
    'docket never stops the other program itself.',
  ].join('\n\n');
  return { message, detail };
}

module.exports = { portHolder, busyMessage };
