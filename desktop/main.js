// docket as a desktop app. It starts the docket server (unless one is already running on the port),
// shows the page in its own window, and stops the server it started when the app quits. Registered
// tools open in <webview> elements: a webview is a page of its own, not a frame, so a tool that
// forbids framing (X-Frame-Options, CSP frame-ancestors) still opens.
'use strict';

const { app, BrowserWindow, dialog, session, shell } = require('electron');
const { execFile, spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PORT = (() => {
  const v = Number(process.env.DOCKET_PORTAL_PORT || 4600);
  return Number.isInteger(v) && v > 0 && v < 65536 ? v : 4600;
})();
const ORIGIN = `http://127.0.0.1:${PORT}`;
// The browser window inside docket keeps its cookies on disk, apart from the tools, so a sign-in
// (GitHub and the like) lasts across restarts.
const VIEWER = 'persist:viewer';

let server = null; // the server process this app started, if any
let win = null;

const isWeb = (url) => { try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; } };
const isPortal = (url) => { try { return new URL(url).origin === ORIGIN; } catch { return false; } };
const openOutside = (url) => { if (isWeb(url)) shell.openExternal(url); };

// Is docket answering on the port? Its manifest names it, so another program on the port does not count.
async function docketUp() {
  try {
    const res = await fetch(`${ORIGIN}/manifest.webmanifest`, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.json()).name === 'docket';
  } catch { return false; }
}

// The node.exe that `node` runs. A version manager may put a launcher named node on PATH that starts
// the real one as its child; stopping that launcher would leave the server running.
function realNode(env) {
  return new Promise((resolve, reject) => {
    execFile('node', ['-p', 'process.execPath'], { env, windowsHide: true, timeout: 15000 }, (e, out) => {
      if (e) reject(new Error(e.code === 'ENOENT' ? 'Node.js was not found. Install Node.js 22 or later.' : e.message));
      else resolve(out.trim());
    });
  });
}

// Starts the server with this PC's Node (the same one `npm start` uses). Resolves with the address to
// open first: the account setup link when the server prints one.
async function startServer() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('ELECTRON_')) delete env[k];
  const node = await realNode(env);
  return new Promise((resolve, reject) => {
    server = spawn(node, [path.join(ROOT, 'server', 'index.js'), `--port=${PORT}`], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let first = '';
    const onData = (d) => {
      out = (out + d).slice(-4000);
      const setup = out.match(/Create the account: (http:\/\/127\.0\.0\.1:\d+\/\?setup=[\w-]+)/);
      if (setup) first = setup[1];
    };
    server.stdout.on('data', onData);
    server.stderr.on('data', onData);
    server.on('error', (e) => reject(e));
    server.on('exit', (code) => { server = null; if (!win) reject(new Error(out.trim() || `The server stopped (code ${code}).`)); });
    const started = Date.now();
    (async function wait() {
      if (await docketUp()) return resolve(first || ORIGIN);
      if (!server) return undefined;
      if (Date.now() - started > 20000) return reject(new Error(out.trim() || 'The server did not start.'));
      setTimeout(wait, 300);
    })();
  });
}

function stopServer() {
  if (server) { server.kill(); server = null; }
}

function createWindow(url) {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 640,
    minHeight: 420,
    title: 'docket',
    backgroundColor: '#f6f8fa',
    autoHideMenuBar: true,
    icon: path.join(ROOT, 'web', 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
  win.loadURL(url);

  // The window shows docket only; other pages open in the default browser.
  win.webContents.on('will-navigate', (e, to) => { if (!isPortal(to)) { e.preventDefault(); openOutside(to); } });
  win.webContents.setWindowOpenHandler(({ url: to }) => { openOutside(to); return { action: 'deny' }; });

  // A tool's webview gets no preload and no Node, and only an http(s) page.
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload;
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    if (!isWeb(params.src) || (params.partition && params.partition !== VIEWER)) e.preventDefault();
  });
  win.on('closed', () => { win = null; });
}

app.on('web-contents-created', (_, wc) => {
  // Links a tool opens in the window named docket-viewer, and new windows from the browser window
  // itself, open in docket's one browser window. Other new windows go to the default browser.
  if (wc.getType() !== 'webview') return;
  wc.setWindowOpenHandler(({ url, frameName }) => {
    if (!isWeb(url)) return { action: 'deny' };
    if (win && (frameName === 'docket-viewer' || wc.session === session.fromPartition(VIEWER))) win.webContents.send('docket:view', url);
    else openOutside(url);
    return { action: 'deny' };
  });
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(async () => {
    // Camera, microphone, location, notifications and the like: no page in this app gets them.
    // Tools' webviews share this session.
    for (const ses of [session.defaultSession, session.fromPartition(VIEWER)]) {
      ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'));
    }
    try {
      createWindow(await docketUp() ? ORIGIN : await startServer());
    } catch (e) {
      dialog.showErrorBox('docket', `docket could not start.\n\n${e.message}`);
      app.quit();
    }
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', stopServer);
}
