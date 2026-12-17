// docket as a desktop app, the only way to open docket. It starts the docket server with a new random
// key, shows the page in its own window (which sends the key with every request), and stops the server
// when the app quits. The server answers nothing that lacks the key (server/key.js). Registered
// tools open in <webview> elements: a webview is a page of its own, not a frame, so a tool that
// forbids framing (X-Frame-Options, CSP frame-ancestors) still opens.
'use strict';

const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, session, shell } = require('electron');
const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const link = require('./link.js');
const port = require('./port.js');
const { makeRestarter } = require('./restart.js');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PORT = (() => {
  const v = Number(process.env.DOCKET_PORTAL_PORT || 4600);
  return Number.isInteger(v) && v > 0 && v < 65536 ? v : 4600;
})();
const ORIGIN = `http://127.0.0.1:${PORT}`;
// The key of the running server: new for each start of it, known only to that server and this app, and
// sent only by docket's window.
let key = '';
// The browser window inside docket keeps its cookies on disk, apart from the tools, so a sign-in
// (GitHub and the like) lasts across restarts.
const VIEWER = 'persist:viewer';

let server = null; // the server process this app started, if any
let win = null;

const isWeb = (url) => { try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; } };
const isPortal = (url) => { try { return new URL(url).origin === ORIGIN; } catch { return false; } };
const openOutside = (url) => { if (isWeb(url)) shell.openExternal(url); };
const MAC = process.platform === 'darwin';

// The browser keys a tool's page does not get on its own in Electron. The docket page applies them to
// the window the user is in (web/app.js).
function pageKey(input) {
  if (input.type !== 'keyDown' || input.shift) return null;
  const mod = MAC ? input.meta && !input.control : input.control && !input.meta;
  if (mod && !input.alt && input.key.toLowerCase() === 'f') return 'find';
  if (mod && !input.alt && input.key.toLowerCase() === 'l') return 'address';
  if (MAC && mod && !input.alt) return { '[': 'back', ']': 'forward' }[input.key] || null;
  if (!MAC && input.alt && !input.control && !input.meta) return { ArrowLeft: 'back', ArrowRight: 'forward' }[input.key] || null;
  return null;
}
function catchPageKeys(wc) {
  wc.on('before-input-event', (e, input) => {
    const cmd = pageKey(input);
    if (!cmd || !win) return;
    e.preventDefault();
    win.webContents.send('docket:key', cmd);
  });
}

// The right-click menu of a tool's page, in the language the docket page is shown in.
const MENU_TEXT = {
  en: { back: 'Back', forward: 'Forward', reload: 'Reload', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select all', copyLink: 'Copy link address', openLink: 'Open link in browser' },
  ko: { back: '뒤로', forward: '앞으로', reload: '새로 고침', cut: '잘라내기', copy: '복사', paste: '붙여넣기', selectAll: '모두 선택', copyLink: '링크 주소 복사', openLink: '브라우저에서 링크 열기' },
  ja: { back: '戻る', forward: '進む', reload: '再読み込み', cut: '切り取り', copy: 'コピー', paste: '貼り付け', selectAll: 'すべて選択', copyLink: 'リンクのアドレスをコピー', openLink: 'ブラウザーでリンクを開く' },
};
async function pageMenu(wc, p) {
  if (!win) return;
  const lang = await win.webContents.executeJavaScript('document.documentElement.lang').catch(() => 'en');
  const t = MENU_TEXT[lang] || MENU_TEXT.en;
  const nav = wc.navigationHistory;
  const items = [
    { label: t.back, enabled: nav.canGoBack(), click: () => nav.goBack() },
    { label: t.forward, enabled: nav.canGoForward(), click: () => nav.goForward() },
    { label: t.reload, click: () => wc.reload() },
  ];
  const edit = [];
  if (p.isEditable) {
    edit.push({ label: t.cut, enabled: p.editFlags.canCut, click: () => wc.cut() },
      { label: t.copy, enabled: p.editFlags.canCopy, click: () => wc.copy() },
      { label: t.paste, enabled: p.editFlags.canPaste, click: () => wc.paste() },
      { label: t.selectAll, click: () => wc.selectAll() });
  } else if (p.selectionText) {
    edit.push({ label: t.copy, click: () => wc.copy() });
  }
  if (isWeb(p.linkURL)) {
    edit.push({ label: t.copyLink, click: () => clipboard.writeText(p.linkURL) },
      { label: t.openLink, click: () => openOutside(p.linkURL) });
  }
  if (edit.length) items.push({ type: 'separator' }, ...edit);
  Menu.buildFromTemplate(items).popup({ window: win });
}

// Is the server this app started answering on the port? Another program there (an older docket too)
// does not know the key, so it does not count.
async function docketUp() {
  try {
    const res = await fetch(`${ORIGIN}/api/hello`, { headers: { 'X-Docket-Key': key }, signal: AbortSignal.timeout(1500) });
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

// Starts the server with this PC's Node.js and a new key. Resolves once it answers.
async function startServer() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('ELECTRON_')) delete env[k];
  key = crypto.randomBytes(32).toString('hex');
  env.DOCKET_PORTAL_KEY = key;
  const node = await realNode(env);
  return new Promise((resolve, reject) => {
    server = spawn(node, [path.join(ROOT, 'server', 'index.js'), `--port=${PORT}`], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const onData = (d) => { out = (out + d).slice(-4000); };
    server.stdout.on('data', onData);
    server.stderr.on('data', onData);
    const child = server;
    let up = false;
    child.on('error', (e) => reject(e));
    child.on('exit', (code) => {
      if (server === child) server = null;
      if (!up) reject(new Error(out.trim() || `The server stopped (code ${code}).`));
    });
    const started = Date.now();
    (async function wait() {
      if (server !== child) return undefined;
      if (await docketUp()) { up = true; return resolve(); }
      if (Date.now() - started > 20000) return reject(new Error(out.trim() || 'The server did not start.'));
      setTimeout(wait, 300);
    })();
  });
}

// The program listening on the port, for the message (best effort; docket's own port tools).
async function whoHolds(p) {
  try {
    const { listListening } = await import(pathToFileURL(path.join(ROOT, 'server', 'ports.js')).href);
    const { processNames } = await import(pathToFileURL(path.join(ROOT, 'server', 'procs.js')).href);
    const row = (await listListening()).find((r) => r.port === p);
    return row ? { pid: row.pid, proc: (await processNames()).get(row.pid) || '' } : {};
  } catch { return {}; }
}

// Waits until docket's port is free: while another program holds it, says which and what to do, with
// Try again. Never stops that program. False when the user quits.
async function portFree() {
  for (;;) {
    const holder = await port.portHolder(PORT);
    if (!holder) return true;
    const { message, detail } = port.busyMessage(holder, PORT, holder.kind === 'other' ? await whoHolds(PORT) : {});
    const { response } = await dialog.showMessageBox({ type: 'warning', title: 'docket', message, detail, buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 1, noLink: true });
    if (response !== 0) return false;
  }
}

function stopServer() {
  if (server) { server.kill(); server = null; }
}

// Stops the server this app started and resolves once it has exited.
function stopServerAndWait() {
  const child = server;
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => { child.once('exit', resolve); child.kill(); });
}

// Restart docket (the page's start menu): the services docket started are detached and keep running;
// the new server picks them up. One restart at a time; the window reloads with the new server.
const restartServer = makeRestarter({ stop: stopServerAndWait, isFree: async () => !(await port.portHolder(PORT)), start: startServer });
let restarting = false;
async function restartDocket() {
  if (restarting) return;
  restarting = true;
  try {
    const r = await restartServer();
    // Still taken: say what holds it, with Try again (never stopping it), then start.
    if (r.error === 'port_busy') {
      if (!(await portFree())) return app.quit();
      await startServer();
    }
    if (win) win.webContents.reload();
  } catch (e) {
    dialog.showErrorBox('docket', `docket could not start again.\n\n${e.message}`);
    app.quit();
  } finally {
    restarting = false;
  }
}
// Only docket's own page may ask (not a tool's page in a webview).
ipcMain.handle('docket:restart', (e) => {
  if (!win || e.sender !== win.webContents || !isPortal(e.senderFrame?.url || '')) return false;
  restartDocket();
  return true;
});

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
  catchPageKeys(win.webContents);
  // A mouse's back and forward buttons (Windows and Linux).
  win.on('app-command', (_e, cmd) => {
    const to = { 'browser-backward': 'back', 'browser-forward': 'forward' }[cmd];
    if (to) win.webContents.send('docket:key', to);
  });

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
  catchPageKeys(wc);
  wc.on('context-menu', (_e, p) => { pageMenu(wc, p); });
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
  // A second start (also a docket:// link on Windows and Linux) or a docket:// link on macOS only brings
  // this window forward; the link and the arguments are never read.
  const focus = () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } };
  app.on('second-instance', link.linkHandler(focus));
  app.on('open-url', link.linkHandler(focus));

  app.whenReady().then(async () => {
    link.register(app);
    // Camera, microphone, location, notifications and the like: no page in this app gets them.
    // Tools' webviews share this session.
    for (const ses of [session.defaultSession, session.fromPartition(VIEWER)]) {
      ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'));
    }
    // docket's window sends the key with each of its requests to docket. Tools' webviews and the
    // browser window are other web contents, so they never send it.
    session.defaultSession.webRequest.onBeforeSendHeaders((d, cb) => {
      if (win && d.webContentsId === win.webContents.id && isPortal(d.url)) d.requestHeaders['X-Docket-Key'] = key;
      cb({ requestHeaders: d.requestHeaders });
    });
    try {
      if (!(await portFree())) return app.quit();
      await startServer();
      createWindow(ORIGIN);
    } catch (e) {
      dialog.showErrorBox('docket', `docket could not start.\n\n${e.message}`);
      app.quit();
    }
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', stopServer);
}
