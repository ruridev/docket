// docket portal UI. Plain JS, no build step.
'use strict';

// ---------- language ----------
const LANGS = { ja: '日本語', ko: '한국어', en: 'English' };
const LANG_KEY = 'docket-portal-lang';
let lang = (() => {
  try { const saved = localStorage.getItem(LANG_KEY); if (LANGS[saved]) return saved; } catch { /* ignore */ }
  const nav = (navigator.language || 'en').slice(0, 2);
  return LANGS[nav] ? nav : 'en';
})();
const tr = (key, p = {}) => (I18N[lang][key] ?? I18N.en[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (k in p ? p[k] : m));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (sel, root = document) => root.querySelector(sel);

// ---------- state ----------
let services = [];
let modal = null; // { type: 'list' | 'edit' | 'settings' | 'conflict', ... }
const frames = new Map(); // id -> { el, src, wasUp }
// In the desktop app (desktop/) tools open in webviews, which open even the tools that forbid framing.
const DESKTOP = !!window.docketDesktop?.webview;
const logs = new Map(); // id -> text
let pollTimer = 0;

// The API token from sign-in, kept in this origin's storage (cookies alone are shared with every localhost port)
const apiToken = () => { try { return localStorage.getItem('docket-token') || '1'; } catch { return '1'; } };
// Signed out, or the cookie is valid but this browser has no token: drop the cookie so the page shows the sign-in form
const signedOut = (header) => fetch('/api/auth/logout', { method: 'POST', headers: { [header]: '1' } }).catch(() => {}).then(() => { location.reload(); return new Promise(() => {}); });

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'X-Docket-Portal': apiToken(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  // Signed out (or the session ran out): reloading shows the sign-in page.
  if (res.status === 401) return signedOut('X-Docket-Portal');
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, ok: res.ok, data };
}

function toast(text) {
  const box = $('#toastBox');
  box.innerHTML = `<div class="toast" role="status">${esc(text)}</div>`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { box.innerHTML = ''; }, 3500);
}

// ---------- service helpers ----------
const svc = (id) => services.find((s) => s.id === id);
const run = (s) => s.run || null;
const isStarting = (s) => run(s)?.phase === 'starting';
const isFailed = (s) => run(s)?.phase === 'failed';
function movedUrl(s) {
  const to = run(s)?.movedTo;
  if (!to) return '';
  try {
    const u = new URL(s.url);
    u.port = String(to);
    return /\/$/.test(s.url) ? u.href : u.href.replace(/\/$/, '');
  } catch { return ''; }
}
const isLive = (s) => s.up || (!!run(s)?.movedTo && run(s).alive);
const effectiveUrl = (s) => (!s.up && run(s)?.movedTo ? movedUrl(s) : s.url);
// The address a tool is framed with. localhost and 127.0.0.1 are different sites to the browser, so a
// tool framed under the other name is a cross-site frame: its SameSite sign-in cookie is not sent and
// signing in goes back to the sign-in page. Framed under the portal page's own name, it is same-site.
const LOOPBACK_NAMES = /^(localhost|127\.0\.0\.1)$/;
function frameUrl(s) {
  const url = effectiveUrl(s);
  try {
    const u = new URL(url);
    if (!LOOPBACK_NAMES.test(u.hostname) || !LOOPBACK_NAMES.test(location.hostname) || u.hostname === location.hostname) return url;
    u.hostname = location.hostname;
    return /\/$/.test(url) ? u.href : u.href.replace(/\/$/, '');
  } catch { return url; }
}
const canStart = (s) => !!s.cmd && !isLive(s) && !(run(s)?.alive);
// Without a start command the portal can't start it: show the button disabled, with a tooltip.
function startBtn(s, cls, label) {
  if (canStart(s)) return `<button class="btn${cls}" type="button" data-start="${s.id}">${esc(label)}</button>`;
  if (s.cmd || isLive(s) || run(s)?.alive) return '';
  return `<span class="btn-wrap" title="${esc(tr('runManual'))}"><button class="btn${cls}" type="button" disabled>${esc(label)}</button></span>`;
}
const canStop = (s) => (run(s) ? run(s).alive && run(s).phase !== 'stopping' : isLive(s));
const portOf = (url) => { try { const u = new URL(url); return Number(u.port || (u.protocol === 'https:' ? 443 : 80)); } catch { return null; } };

const TINTS = ['#0969da', '#1a7f37', '#8250df', '#bc4c00', '#bf3989', '#0a7b83', '#6e7781', '#9a6700'];
const tintOf = (name) => TINTS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];

function statusOf(s) {
  if (isLive(s)) return { cls: 'up', label: tr('up') };
  if (isStarting(s)) return { cls: 'starting', label: tr('starting') };
  return { cls: '', label: tr('down') };
}

// The picture picked for the service, else its own favicon, else its first letter.
function iconHtml(s) {
  if (s.glyph && window.docketGlyphs.has(s.glyph)) return `<span class="svc-icon pix">${window.docketGlyphs.svg(s.glyph)}</span>`;
  const letter = esc((s.name.replace(/^docket-/, '')[0] || '?').toUpperCase());
  const fallback = `<span class="svc-icon" style="background:${tintOf(s.name)}">${letter}</span>`;
  if (!s.icon) return fallback;
  return `<span class="svc-icon"><img src="${esc(s.icon)}" alt="" data-fallback="${esc(letter)}" data-tint="${tintOf(s.name)}"></span>`;
}

// Broken icons turn into the letter tile.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName !== 'IMG' || !img.dataset.fallback) return;
  const box = img.parentElement;
  box.style.background = img.dataset.tint;
  box.textContent = img.dataset.fallback;
}, true);

// ---------- desktop ----------
const SYS_ICONS = [
  { id: 'add', glyph: 'add', label: () => tr('register') },
  { id: 'list', glyph: 'list', label: () => tr('listTitle') },
  { id: 'settings', glyph: 'gear', label: () => tr('settings') },
];
let selected = '';

// Icon places and folders, kept by the server (/api/desktop) so every browser and the desktop app
// show the same desktop. Icon ids: a service id, "sys:<name>" or "folder:<id>".
let layout = { cells: {}, folders: [] };
let layoutLoaded = false;
const CELL_W = 118;
const CELL_H = 108;
const folderOf = (id) => (id.startsWith('folder:') && layout.folders.find((f) => f.id === id.slice(7))) || null;
const folderHolding = (id) => layout.folders.find((f) => f.items.includes(id)) || null;
const allIconIds = () => [...services.map((s) => s.id), ...SYS_ICONS.map((i) => `sys:${i.id}`), ...layout.folders.map((f) => `folder:${f.id}`)];
const deskIconIds = () => { const inside = new Set(layout.folders.flatMap((f) => f.items)); return allIconIds().filter((id) => !inside.has(id)); };

async function loadLayout() {
  const r = await api('/api/desktop');
  if (r.ok && r.data.desktop) layout = r.data.desktop;
  layoutLoaded = true;
}

let layoutTimer = 0;
function saveLayout() {
  // Forget removed services and folders before saving.
  const ids = new Set(allIconIds());
  for (const id of Object.keys(layout.cells)) if (!ids.has(id)) delete layout.cells[id];
  for (const f of layout.folders) f.items = f.items.filter((i) => ids.has(i) && !i.startsWith('folder:'));
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => api('/api/desktop', { method: 'PUT', body: layout }), 250);
}

// What an icon shows: its picture, its name and (for a service) the state dot.
function iconParts(id) {
  const f = folderOf(id);
  if (f) return { pic: window.docketGlyphs.svg('folder'), label: f.name };
  const sys = SYS_ICONS.find((i) => `sys:${i.id}` === id);
  if (sys) return { pic: window.docketGlyphs.svg(sys.glyph), label: sys.label() };
  const s = svc(id);
  if (!s) return null;
  const st = statusOf(s);
  return { pic: iconHtml(s), label: s.name, extra: `<span class="dicon-dot dot ${st.cls}" title="${esc(st.label)}"></span>` };
}

function deskIcon(id) {
  const p = iconParts(id);
  if (!p) return '';
  const s = svc(id);
  return `<button class="dicon${selected === id ? ' sel' : ''}${s && !isLive(s) ? ' stopped' : ''}" type="button" role="option" aria-selected="${selected === id}" data-icon="${esc(id)}" title="${esc(p.label)}">
    <span class="dicon-pic">${p.pic}${p.extra || ''}</span><span class="dicon-lbl">${esc(p.label)}</span></button>`;
}

function gridSize() {
  const r = $('#icons').getBoundingClientRect();
  return { cols: Math.max(1, Math.floor((r.width + 6) / CELL_W)), rows: Math.max(1, Math.floor((r.height + 4) / CELL_H)) };
}

// The cell of each desktop icon: its saved cell when that is on screen and free, else the first free
// cell, top to bottom and then left to right.
function placeIcons(ids) {
  const { cols, rows } = gridSize();
  const taken = new Set();
  const at = {};
  const key = (c) => `${c.c},${c.r}`;
  for (const id of ids) {
    const c = layout.cells[id];
    if (c && c.c < cols && c.r < rows && !taken.has(key(c))) { at[id] = { c: c.c, r: c.r }; taken.add(key(c)); }
  }
  let k = 0;
  for (const id of ids) {
    if (at[id]) continue;
    while (taken.has(`${Math.floor(k / rows)},${k % rows}`)) k++;
    at[id] = { c: Math.floor(k / rows), r: k % rows };
    taken.add(key(at[id]));
  }
  return at;
}

function renderDesk() {
  if (iconDrag?.moved) return; // the poll waits until the icon is dropped
  const ids = deskIconIds();
  const at = placeIcons(ids);
  setHtml($('#icons'), ids.map(deskIcon).join(''));
  for (const b of $('#icons').children) {
    const c = at[b.dataset.icon];
    if (c) { b.style.left = `${c.c * CELL_W}px`; b.style.top = `${c.r * CELL_H}px`; }
  }
  $('#icons').setAttribute('aria-label', tr('desktop'));
  let empty = $('#deskEmpty');
  if (!services.length && !empty) {
    empty = document.createElement('div');
    empty.id = 'deskEmpty';
    empty.className = 'desk-empty';
    $('#desk').appendChild(empty);
  }
  if (empty && services.length) empty.remove();
  else if (empty) setHtml(empty, `<h1>${esc(tr('emptyTitle'))}</h1><span>${esc(tr('emptyText'))}</span>
    <button class="btn btn-primary" type="button" data-act="add">+ ${esc(tr('register'))}</button>`);
}

// --- moving icons and folders ---
// Fixes the cells of the icons now on the desktop, so moving one icon does not move the others.
function pinDesk() {
  const at = placeIcons(deskIconIds());
  for (const [id, c] of Object.entries(at)) layout.cells[id] = c;
  return at;
}

function moveToCell(id, c, r) {
  const at = pinDesk();
  const from = folderHolding(id);
  if (from) from.items = from.items.filter((i) => i !== id);
  const occupant = Object.keys(at).find((k) => k !== id && at[k].c === c && at[k].r === r);
  if (occupant && !from) layout.cells[occupant] = at[id]; // swap places
  if (occupant && from) delete layout.cells[id]; // out of a folder onto a taken cell: the first free cell
  else layout.cells[id] = { c, r };
  saveLayout();
  render();
}

// Puts an icon in a folder (before the icon `before`, when given).
function moveToFolder(id, fid, before = '') {
  const f = layout.folders.find((x) => x.id === fid);
  if (!f || id.startsWith('folder:')) return;
  pinDesk();
  for (const x of layout.folders) x.items = x.items.filter((i) => i !== id);
  const at = before ? f.items.indexOf(before) : -1;
  if (at >= 0) f.items.splice(at, 0, id); else f.items.push(id);
  delete layout.cells[id];
  saveLayout();
  render();
}

function moveOut(id) {
  const f = folderHolding(id);
  if (!f) return;
  pinDesk();
  f.items = f.items.filter((i) => i !== id);
  delete layout.cells[id];
  saveLayout();
  render();
}

function newFolder(cell) {
  const base = tr('newFolder');
  const names = new Set(layout.folders.map((f) => f.name));
  let name = base;
  for (let n = 2; names.has(name); n++) name = `${base} (${n})`;
  const id = Math.random().toString(36).slice(2, 10);
  const at = pinDesk();
  layout.folders.push({ id, name, items: [] });
  const free = cell && !Object.values(at).some((c) => c.c === cell.c && c.r === cell.r);
  if (free) layout.cells[`folder:${id}`] = cell;
  saveLayout();
  render();
  openFolderName(id);
}

function deleteFolder(fid) {
  const id = `folder:${fid}`;
  pinDesk();
  layout.folders = layout.folders.filter((f) => f.id !== fid);
  delete layout.cells[id];
  if (wins[id]) closeWin(id);
  saveLayout();
  render();
}

function arrangeIcons() {
  layout.cells = {};
  saveLayout();
  render();
}

function openFolderName(fid) {
  const f = layout.folders.find((x) => x.id === fid);
  if (!f) return;
  modal = { type: 'folder', id: fid };
  $('#modal').innerHTML = `<div class="overlay" data-overlay><form class="dlg folder-dlg" id="folderForm" novalidate>
    <div class="dlg-head"><h2>${esc(tr('folderName'))}</h2><span class="grow"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="${esc(tr('close'))}">${closeIcon}</button></div>
    <div class="dlg-body">
      <label class="field">${esc(tr('fName'))}<input name="name" value="${esc(f.name)}" maxlength="64" autocomplete="off"></label>
      <div class="dlg-foot"><button class="btn" type="button" data-act="close">${esc(tr('cancel'))}</button>
        <button class="btn btn-primary" type="submit">${esc(tr('save'))}</button></div>
    </div></form></div>`;
  const input = $('#folderForm').elements.name;
  input.focus();
  input.select();
}

function saveFolderName(e) {
  e.preventDefault();
  const f = layout.folders.find((x) => x.id === modal.id);
  const name = $('#folderForm').elements.name.value.trim().slice(0, 64);
  if (f && name) { f.name = name; saveLayout(); }
  closeModal();
  render();
}

// Dragging an icon: a copy follows the pointer; dropped on the desktop it takes the cell under the
// pointer (trading places with the icon there), on a folder or an open folder window it goes in.
let iconDrag = null;
document.addEventListener('pointerdown', (e) => {
  const ic = e.target.closest('.dicon');
  if (!ic || e.button !== 0) return;
  const r = ic.getBoundingClientRect();
  iconDrag = { id: ic.dataset.icon, el: ic, x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false, ghost: null, target: null };
  ic.setPointerCapture(e.pointerId);
});
document.addEventListener('pointermove', (e) => {
  const d = iconDrag;
  if (!d) return;
  if (!d.moved) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
    d.moved = true;
    d.ghost = d.el.cloneNode(true);
    d.ghost.classList.add('ghost');
    d.ghost.classList.remove('sel');
    document.body.appendChild(d.ghost);
    d.el.classList.add('lifted');
    document.body.classList.add('dragging');
    closeMenu();
  }
  d.ghost.style.left = `${e.clientX - d.dx}px`;
  d.ghost.style.top = `${e.clientY - d.dy}px`;
  const t = dropTarget(e.clientX, e.clientY, d);
  if (d.target !== t?.el) { d.target?.classList.remove('drop-on'); d.target = t?.el || null; d.target?.classList.add('drop-on'); }
});

// What lies under the pointer: a folder icon, an icon in a folder window, a window, or the desktop.
function dropTarget(x, y, d) {
  for (const h of document.elementsFromPoint(x, y)) {
    if (h === d.el || d.el.contains(h)) continue;
    const ic = h.closest('.dicon');
    const win = h.closest('.win');
    if (ic && folderOf(ic.dataset.icon) && !d.id.startsWith('folder:')) return { el: ic, folder: ic.dataset.icon.slice(7) };
    if (win) {
      const fid = win.dataset.win.startsWith('folder:') ? win.dataset.win.slice(7) : '';
      if (fid && !d.id.startsWith('folder:')) return { el: win, folder: fid, before: ic?.dataset.icon || '' };
      return { el: null, blocked: true };
    }
    if (ic) return null; // another desktop icon: its cell
    if (h.closest('#desk')) return null;
  }
  return { el: null, blocked: true };
}

function endIconDrag(e, drop) {
  const d = iconDrag;
  iconDrag = null;
  if (!d?.moved) return;
  d.ghost.remove();
  d.el.classList.remove('lifted');
  d.target?.classList.remove('drop-on');
  document.body.classList.remove('dragging');
  if (!drop) return render();
  const t = dropTarget(e.clientX, e.clientY, d);
  if (t?.folder) return moveToFolder(d.id, t.folder, t.before);
  if (t?.blocked) return render();
  const r = $('#icons').getBoundingClientRect();
  const { cols, rows } = gridSize();
  const c = Math.min(cols - 1, Math.max(0, Math.floor((e.clientX - r.left) / CELL_W)));
  const row = Math.min(rows - 1, Math.max(0, Math.floor((e.clientY - r.top) / CELL_H)));
  moveToCell(d.id, c, row);
}
document.addEventListener('pointerup', (e) => endIconDrag(e, true));
document.addEventListener('pointercancel', (e) => endIconDrag(e, false));

// Sets innerHTML only when it changed, so a poll does not reset focus, hover or scroll.
function setHtml(el, html) {
  if (el._html === html) return;
  el.innerHTML = html;
  el._html = html;
}

function openIcon(id) {
  if (id.startsWith('sys:')) {
    const what = id.slice(4);
    if (what === 'add') return openEdit(null);
    if (what === 'list') return openList('all');
    return openSettings();
  }
  return openWin(id);
}

// ---------- windows ----------
// Open windows and their place are kept in this browser, so a reload brings the desktop back as it was.
const WIN_KEY = 'docket-portal-windows';
const BAR_H = 34;
const MIN_W = 320;
const MIN_H = 200;
let wins = {}; // id -> { x, y, w, h, max, min }
let order = []; // front window last
(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(WIN_KEY));
    if (saved && typeof saved.wins === 'object') { wins = saved.wins; order = (saved.order || []).filter((id) => wins[id]); }
  } catch { /* nothing saved */ }
})();
const winEls = new Map(); // id -> element
const activeId = () => [...order].reverse().find((id) => wins[id] && !wins[id].min) || '';
const saveWins = () => { try { localStorage.setItem(WIN_KEY, JSON.stringify({ wins, order })); } catch { /* ignore */ } };
const deskRect = () => $('#desk').getBoundingClientRect();

function newPlace(id) {
  const d = deskRect();
  const small = d.width < 760;
  const n = order.length % 6;
  const folder = id.startsWith('folder:');
  const w = Math.min(folder ? 600 : 1100, Math.max(MIN_W, d.width - 300));
  const h = Math.min(folder ? 400 : 720, Math.max(MIN_H, d.height - 100));
  return { x: Math.min(260 + n * 28, Math.max(0, d.width - w)), y: 24 + n * 28, w, h, max: small, min: false };
}

// A window shows a service, a folder, or (in the desktop app) the browser window.
const VIEWER_ID = 'viewer';
const winExists = (id) => !!(svc(id) || folderOf(id) || (id === VIEWER_ID && DESKTOP && wins[id]?.url));
const winName = (id) => svc(id)?.name || folderOf(id)?.name || (id === VIEWER_ID ? tr('viewer') : '');
const winPic = (id) => (svc(id) ? iconHtml(svc(id)) : `<span class="svc-icon pix">${window.docketGlyphs.svg(id === VIEWER_ID ? 'globe' : 'folder')}</span>`);

function openWin(id) {
  if (!winExists(id)) return;
  if (!wins[id]) wins[id] = newPlace(id);
  closeModal();
  front(id);
}

function front(id) {
  if (!wins[id]) return;
  wins[id].min = false;
  order = [...order.filter((o) => o !== id), id];
  saveWins();
  render();
}

function minimize(id) {
  if (!wins[id]) return;
  wins[id].min = true;
  saveWins();
  render();
}

// Show desktop (the end of the taskbar): puts every open window away; pressed again with nothing
// open, it brings back the windows it put away.
let putAway = null; // ids of the windows the last press minimized
function toggleDesktop() {
  const open = order.filter((id) => wins[id] && !wins[id].min);
  if (open.length) {
    for (const id of open) wins[id].min = true;
    putAway = open;
  } else if (putAway) {
    const back = putAway.filter((id) => wins[id]);
    for (const id of back) wins[id].min = false;
    order = [...order.filter((o) => !back.includes(o)), ...back];
    putAway = null;
  }
  saveWins();
  render();
}

function closeWin(id) {
  delete wins[id];
  order = order.filter((o) => o !== id);
  winEls.get(id)?.remove();
  winEls.delete(id);
  frames.delete(id);
  saveWins();
  render();
}

const winIcon = {
  min: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 9h8"/></svg>',
  max: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2h8v8H2zM2 3.5h8"/></svg>',
  restore: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4h6v6H2zM4 4V2h6v6H8"/></svg>',
  close: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>',
};
const toolIcon = {
  log: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="M8 10l2 2-2 2M12 14h4"/></svg>',
  reload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H5M11 5l-7 7 7 7"/></svg>',
  forward: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 5l7 7-7 7"/></svg>',
  tab: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
};

function winEl(id) {
  let el = winEls.get(id);
  if (el) return el;
  el = document.createElement('section');
  el.className = 'win';
  el.dataset.win = id;
  el.setAttribute('role', 'dialog');
  el.innerHTML = `<header class="win-bar" data-drag>
      <span class="win-ico"></span><span class="win-title"></span><input class="win-addr mono" type="text" spellcheck="false" hidden><span class="win-tools"></span>
      <button class="wbtn" type="button" data-wact="min"></button><button class="wbtn" type="button" data-wact="max"></button><button class="wbtn" type="button" data-wact="close"></button>
    </header>
    <div class="win-body"><div class="win-banner"></div><div class="win-frame"></div><div class="win-state"></div><div class="win-folder" hidden></div></div>
    ${['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => `<div class="rz rz-${d}" data-rz="${d}"></div>`).join('')}`;
  $('#wins').appendChild(el);
  winEls.set(id, el);
  return el;
}

function placeWin(el, g, z) {
  el.classList.toggle('max', !!g.max);
  el.hidden = !!g.min;
  el.style.zIndex = String(10 + z);
  if (g.max) { el.style.left = el.style.top = el.style.width = el.style.height = ''; return; }
  Object.assign(el.style, { left: `${g.x}px`, top: `${g.y}px`, width: `${g.w}px`, height: `${g.h}px` });
}

function renderWindows() {
  if (layoutLoaded) for (const id of Object.keys(wins)) if (!winExists(id)) { delete wins[id]; order = order.filter((o) => o !== id); }
  for (const [id, el] of winEls) if (!wins[id]) { el.remove(); winEls.delete(id); frames.delete(id); }
  const act = activeId();
  order.forEach((id, z) => {
    if (!winExists(id)) return;
    const s = svc(id);
    const g = wins[id];
    const el = winEl(id);
    el.classList.toggle('front', id === act);
    el.setAttribute('aria-label', winName(id));
    placeWin(el, g, z);
    const [bMin, bMax, bClose] = el.querySelectorAll('.wbtn');
    setHtml(bMin, winIcon.min); bMin.title = tr('minimize'); bMin.setAttribute('aria-label', tr('minimize'));
    setHtml(bMax, g.max ? winIcon.restore : winIcon.max); bMax.title = tr(g.max ? 'restore' : 'maximize'); bMax.setAttribute('aria-label', bMax.title);
    setHtml(bClose, winIcon.close); bClose.title = tr('close'); bClose.setAttribute('aria-label', tr('close'));
    const addr = $('.win-addr', el);
    addr.hidden = !DESKTOP || !(id === VIEWER_ID || s);
    addr.setAttribute('aria-label', tr('address'));
    if (!addr.hidden && document.activeElement !== addr) addr.value = pageUrl(id);
    if (id === VIEWER_ID) return renderViewerWin(el);
    if (!s) return renderFolderWin(folderOf(id), el);
    const st = statusOf(s);
    setHtml($('.win-ico', el), iconHtml(s));
    setHtml($('.win-title', el), `<span class="dot ${st.cls}" title="${esc(st.label)}"></span><span class="win-name">${esc(s.name)}</span>${DESKTOP ? '' : `<span class="win-url mono">${esc(effectiveUrl(s))}</span>`}`);
    setHtml($('.win-tools', el), `${DESKTOP ? `<button class="wtool" type="button" data-vact="back" title="${esc(tr('back'))}" aria-label="${esc(tr('back'))}">${toolIcon.back}</button><button class="wtool" type="button" data-vact="forward" title="${esc(tr('forward'))}" aria-label="${esc(tr('forward'))}">${toolIcon.forward}</button>` : ''}${run(s) ? `<button class="wtool" type="button" data-log="${s.id}" title="${esc(tr('showLog'))}" aria-label="${esc(tr('showLog'))}">${toolIcon.log}</button>` : ''}
      <button class="wtool" type="button" data-reload="${s.id}" title="${esc(tr('reload'))}" aria-label="${esc(tr('reload'))}">${toolIcon.reload}</button>
      <a class="wtool" href="${esc(effectiveUrl(s))}" target="_blank" rel="noopener" title="${esc(tr('openNewTab'))}" aria-label="${esc(tr('openNewTab'))}">${toolIcon.tab}</a>`);
    renderWinBody(s, el);
  });
  document.title = act ? `${winName(act)} · docket` : 'docket';
}

// A folder window: the icons in the folder, opened and moved like those on the desktop.
function renderFolderWin(f, el) {
  setHtml($('.win-ico', el), winPic(`folder:${f.id}`));
  setHtml($('.win-title', el), `<span class="win-name">${esc(f.name)}</span><span class="win-url">${esc(tr('folderCount', { n: f.items.length }))}</span>`);
  setHtml($('.win-tools', el), '');
  for (const part of ['.win-banner', '.win-frame', '.win-state']) $(part, el).hidden = true;
  const box = $('.win-folder', el);
  box.hidden = false;
  if (iconDrag?.moved) return;
  setHtml(box, f.items.length ? `<div class="folder-body" data-folder="${esc(f.id)}">${f.items.map(deskIcon).join('')}</div>` : `<p class="folder-empty muted">${esc(tr('folderEmpty'))}</p>`);
}

// The browser window: one webview, reused for every link a tool opens in it (desktop/main.js).
function renderViewerWin(el) {
  const g = wins[VIEWER_ID];
  setHtml($('.win-ico', el), winPic(VIEWER_ID));
  setHtml($('.win-title', el), `<span class="win-name">${esc(tr('viewer'))}</span>`);
  setHtml($('.win-tools', el), `<button class="wtool" type="button" data-vact="back" title="${esc(tr('back'))}" aria-label="${esc(tr('back'))}">${toolIcon.back}</button><button class="wtool" type="button" data-vact="forward" title="${esc(tr('forward'))}" aria-label="${esc(tr('forward'))}">${toolIcon.forward}</button>
    <button class="wtool" type="button" data-vact="reload" title="${esc(tr('reload'))}" aria-label="${esc(tr('reload'))}">${toolIcon.reload}</button>
    <a class="wtool" href="${esc(g.url)}" target="_blank" rel="noopener" title="${esc(tr('openNewTab'))}" aria-label="${esc(tr('openNewTab'))}">${toolIcon.tab}</a>`);
  for (const part of ['.win-banner', '.win-state', '.win-folder']) $(part, el).hidden = true;
  const box = $('.win-frame', el);
  box.hidden = false;
  if (frames.has(VIEWER_ID)) return;
  const wv = document.createElement('webview');
  wv.setAttribute('partition', 'persist:viewer');
  wv.setAttribute('allowpopups', '');
  wv.title = tr('viewer');
  const moved = (e) => { if (e.isMainFrame === false || !wins[VIEWER_ID]) return; wins[VIEWER_ID].url = e.url; saveWins(); renderWindows(); renderTaskbar(); };
  wv.addEventListener('did-navigate', moved);
  wv.addEventListener('did-navigate-in-page', moved);
  wv.src = g.url;
  box.appendChild(wv);
  frames.set(VIEWER_ID, { el: wv, src: g.url, wasUp: true });
}

function openViewer(url) {
  if (!wins[VIEWER_ID]) wins[VIEWER_ID] = newPlace(VIEWER_ID);
  wins[VIEWER_ID].url = url;
  const f = frames.get(VIEWER_ID);
  if (f) f.el.src = url;
  front(VIEWER_ID);
}
window.docketDesktop?.onView?.(openViewer);

// The desktop app: find in page, back and forward (keys and the mouse, see desktop/main.js), for the
// window whose page has focus, else the window in front.
function pageWin() {
  const a = document.activeElement;
  const id = a?.closest?.('.win')?.dataset.win || activeId();
  const wv = frames.get(id)?.el;
  return wv?.tagName === 'WEBVIEW' && !wv.hidden ? { id, wv } : null;
}
function pageCmd(cmd) {
  const p = pageWin();
  if (!p) return;
  if (cmd === 'back' && p.wv.canGoBack()) p.wv.goBack();
  if (cmd === 'forward' && p.wv.canGoForward()) p.wv.goForward();
  if (cmd === 'find') openFind(p.id, p.wv);
  if (cmd === 'address') $('.win-addr', winEls.get(p.id))?.focus();
}
window.docketDesktop?.onKey?.(pageCmd);

// The address field of a window (desktop app): the page it shows, editable like a browser's.
function pageUrl(id) {
  if (id === VIEWER_ID) return wins[id]?.url || '';
  const s = svc(id);
  return frames.get(id)?.url || (s ? effectiveUrl(s) : '');
}
function showPageUrl(id) {
  const addr = $('.win-addr', winEls.get(id));
  if (addr && document.activeElement !== addr) addr.value = pageUrl(id);
}
function goTo(id, text) {
  let url;
  try { url = new URL(/^[a-z][\w+.-]*:\/\//i.test(text) ? text : `http://${text}`); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (id === VIEWER_ID) { openViewer(url.href); return true; }
  const wv = frames.get(id)?.el;
  if (wv?.tagName !== 'WEBVIEW' || wv.hidden) return false;
  wv.loadURL(url.href);
  wv.focus();
  return true;
}
document.addEventListener('focusin', (e) => { if (e.target.classList?.contains('win-addr')) e.target.select(); });
document.addEventListener('focusout', (e) => { if (e.target.classList?.contains('win-addr')) showPageUrl(e.target.closest('.win').dataset.win); });
document.addEventListener('keydown', (e) => {
  const addr = e.target.classList?.contains('win-addr') ? e.target : null;
  if (!addr) return;
  const id = addr.closest('.win').dataset.win;
  if (e.key === 'Enter') {
    e.preventDefault();
    const text = addr.value.trim();
    if (text && goTo(id, text)) addr.blur();
  }
  if (e.key === 'Escape') {
    e.stopPropagation();
    addr.value = pageUrl(id);
    addr.blur();
    frames.get(id)?.el.focus();
  }
});

function openFind(id, wv) {
  const body = $('.win-body', winEls.get(id));
  let bar = $('.win-find', body);
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'win-find';
    bar.innerHTML = `<input type="text" aria-label="${esc(tr('findInPage'))}" placeholder="${esc(tr('findInPage'))}" spellcheck="false">
      <span class="win-find-count mono"></span>
      <button class="wtool" type="button" data-find="prev" title="${esc(tr('findPrev'))}" aria-label="${esc(tr('findPrev'))}">${toolIcon.up}</button>
      <button class="wtool" type="button" data-find="next" title="${esc(tr('findNext'))}" aria-label="${esc(tr('findNext'))}">${toolIcon.down}</button>
      <button class="wtool" type="button" data-find="close" title="${esc(tr('close'))}" aria-label="${esc(tr('close'))}">${winIcon.close}</button>`;
    const input = $('input', bar);
    const count = $('.win-find-count', bar);
    const find = (forward, next) => {
      if (input.value) wv.findInPage(input.value, { forward, findNext: !next });
      else { wv.stopFindInPage('clearSelection'); count.textContent = ''; }
    };
    const close = () => { wv.stopFindInPage('clearSelection'); bar.hidden = true; count.textContent = ''; wv.focus(); };
    wv.addEventListener('found-in-page', (e) => { count.textContent = input.value ? `${e.result.activeMatchOrdinal}/${e.result.matches}` : ''; });
    wv.addEventListener('did-navigate', () => { if (!bar.hidden) find(true, false); });
    input.addEventListener('input', () => find(true, false));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); find(!e.shiftKey, true); }
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    });
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-find]')?.dataset.find;
      if (b === 'close') close();
      else if (b) { find(b === 'next', true); input.focus(); }
    });
    body.insertBefore(bar, $('.win-frame', body));
  }
  bar.hidden = false;
  const input = $('input', bar);
  input.focus();
  input.select();
}

function renderWinBody(s, el) {
  const r = run(s);
  setHtml($('.win-banner', el), r?.movedTo ? `<div class="banner"><span class="text-warn">⚠</span>
    <span>${esc(tr('movedText', { want: s.port, got: r.movedTo }))}</span>
    <button class="btn btn-primary" type="button" data-moved-use="${s.id}">${esc(tr('useActual', { got: r.movedTo }))}</button>
    <button class="btn" type="button" data-moved-keep="${s.id}">${esc(tr('keep'))}</button></div>` : '');

  const showFrame = isLive(s) && (s.framable || DESKTOP);
  const f = frames.get(s.id);
  if (!isLive(s) && f) f.wasUp = false;
  if (showFrame) ensureFrame(s, $('.win-frame', el)).el.hidden = false;
  else if (f) f.el.hidden = true;
  $('.win-frame', el).hidden = !showFrame;

  const state = $('.win-state', el);
  state.hidden = showFrame;
  if (showFrame) { setHtml(state, ''); return; }
  let box;
  if (isLive(s)) {
    box = `<h2>${esc(s.name)}</h2><p>${esc(tr('frameBlocked', { name: s.name }))}</p>
      <a class="btn btn-primary" href="${esc(setupLink(s) || effectiveUrl(s))}" target="_blank" rel="noopener">${esc(tr('openNewTab'))}</a>`;
  } else if (isStarting(s)) {
    box = `<h2>${esc(tr('startingTitle', { name: s.name }))}</h2><p>${esc(tr('startingText', { port: s.port }))}</p>
      <pre class="log">${esc(logs.get(s.id) || `> ${s.cmd}`)}</pre>
      <div class="actions center"><button class="btn" type="button" data-stop="${s.id}">${esc(tr('stop'))}</button></div>`;
  } else {
    const failed = isFailed(s);
    box = `<span class="state-pic">${iconHtml(s)}</span>
      <h2>${esc(tr('downTitle', { name: s.name }))}</h2>
      <p>${esc(tr('cannotConnect', { url: s.url }))} ${esc(s.cmd ? tr('downCmd') : tr('downNoCmd'))}</p>
      ${failed ? `<div class="fail-box">
        <span class="small text-danger">${esc(tr('failedText', { code: r.exitCode ?? '?' }))}</span>
        <pre class="log">${esc(logs.get(s.id) || '')}</pre></div>` : ''}
      <div class="actions center">
        ${startBtn(s, ' btn-primary', tr('startServer'))}
        <button class="btn" type="button" data-act="retry">${esc(tr('retry'))}</button>
        <button class="btn" type="button" data-edit="${s.id}">${esc(tr('changeSettings'))}</button>
      </div>`;
  }
  setHtml(state, `<div class="state-box">${box}</div>`);
}

// --- move and resize ---
// The pointer is captured, and frames ignore the pointer meanwhile, so a drag over a tool's page keeps going.
let drag = null;
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.win');
  if (!el) return;
  const id = el.dataset.win;
  if (id !== activeId()) front(id);
  if (e.button !== 0) return;
  const g = wins[id];
  const rz = e.target.closest('[data-rz]')?.dataset.rz;
  const bar = !rz && e.target.closest('[data-drag]') && !e.target.closest('button, a, input');
  if (!rz && !bar) return;
  if (bar && g.max) return;
  drag = { id, rz, x0: e.clientX, y0: e.clientY, g0: { ...g }, el: e.target };
  e.target.setPointerCapture(e.pointerId);
  document.body.classList.add('dragging');
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const g = wins[drag.id];
  if (!g) return;
  const { g0, rz } = drag;
  const dx = e.clientX - drag.x0;
  const dy = e.clientY - drag.y0;
  const d = deskRect();
  if (!rz) {
    g.x = Math.round(Math.min(d.width - 80, Math.max(80 - g0.w, g0.x + dx)));
    g.y = Math.round(Math.min(d.height - BAR_H, Math.max(0, g0.y + dy)));
  } else {
    if (rz.includes('e')) g.w = Math.max(MIN_W, g0.w + dx);
    if (rz.includes('s')) g.h = Math.max(MIN_H, Math.min(d.height - g0.y, g0.h + dy));
    if (rz.includes('w')) { g.w = Math.max(MIN_W, g0.w - dx); g.x = g0.x + g0.w - g.w; }
    if (rz.includes('n')) { const top = Math.max(0, Math.min(g0.y + g0.h - MIN_H, g0.y + dy)); g.h = g0.y + g0.h - top; g.y = top; }
  }
  placeWin(winEls.get(drag.id), g, order.indexOf(drag.id));
});
function endDrag() {
  if (!drag) return;
  drag = null;
  document.body.classList.remove('dragging');
  saveWins();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// A click inside a tool's page does not reach this page; focus moving into its frame brings the window forward.
window.addEventListener('blur', () => setTimeout(() => {
  const f = document.activeElement;
  if (f?.tagName === 'IFRAME' || f?.tagName === 'WEBVIEW') { const id = f.closest('.win')?.dataset.win; if (id && id !== activeId()) front(id); }
}));

// Keep windows reachable when the browser window gets smaller.
window.addEventListener('resize', () => {
  const d = deskRect();
  for (const g of Object.values(wins)) {
    g.x = Math.min(g.x, Math.max(0, d.width - 80));
    g.y = Math.min(g.y, Math.max(0, d.height - BAR_H));
  }
  renderWindows();
});

// ---------- taskbar ----------
function renderTaskbar() {
  const act = activeId();
  setHtml($('#tasks'), order.map((id) => {
    if (!winExists(id)) return '';
    return `<button class="task${id === act ? ' on' : ''}" type="button" data-task="${esc(id)}" title="${esc(winName(id))}">${winPic(id)}<span>${esc(winName(id))}</span></button>`;
  }).join(''));
  const up = services.filter(isLive).length;
  const time = new Date().toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  setHtml($('#tray'), `<button class="tray-n" type="button" data-list="up" title="${esc(tr('up'))}" aria-label="${esc(tr('up'))} ${up}"><span class="dot up"></span>${up}</button>
    <button class="tray-n" type="button" data-list="down" title="${esc(tr('down'))}" aria-label="${esc(tr('down'))} ${services.length - up}"><span class="dot"></span>${services.length - up}</button>
    <span class="tray-time">${esc(time)}</span>`);
  $('#startBtn').setAttribute('aria-label', 'docket');
  $('#showDesk').title = tr('showDesktop');
  $('#showDesk').setAttribute('aria-label', tr('showDesktop'));
}

// ---------- menus ----------
let menu = null; // { kind: 'start' } | { kind: 'icon', id }

function closeMenu() {
  if (!menu) return;
  menu = null;
  $('#menu').innerHTML = '';
  $('#startBtn').setAttribute('aria-expanded', 'false');
}

function showMenu(m, x, y) {
  menu = m;
  let items;
  if (m.kind === 'start') {
    items = `<div class="menu-head">docket</div>
      <button type="button" role="menuitem" data-act="add">${esc(tr('register'))}…</button>
      <button type="button" role="menuitem" data-list="all">${esc(tr('listTitle'))}</button>
      <button type="button" role="menuitem" data-act="settings">${esc(tr('settings'))}</button>
      <hr><a role="menuitem" href="https://github.com/ruridev/docket" target="_blank" rel="noopener noreferrer">GitHub</a>
      <button type="button" role="menuitem" data-act="signOut">${esc(tr('signOut'))}</button>`;
  } else if (m.kind === 'desk') {
    items = `<button type="button" role="menuitem" data-new-folder="${m.cell.c},${m.cell.r}">${esc(tr('newFolder'))}</button>
      <button type="button" role="menuitem" data-act="arrange">${esc(tr('arrangeIcons'))}</button>`;
  } else if (folderOf(m.id)) {
    const fid = m.id.slice(7);
    items = `<button type="button" role="menuitem" data-icon-open="${esc(m.id)}"><b>${esc(tr('open'))}</b></button><hr>
      <button type="button" role="menuitem" data-folder-rename="${esc(fid)}">${esc(tr('rename'))}…</button>
      <button type="button" role="menuitem" data-folder-delete="${esc(fid)}">${esc(tr('deleteFolder'))}</button>`;
  } else if (m.id.startsWith('sys:')) {
    items = `<button type="button" role="menuitem" data-icon-open="${esc(m.id)}">${esc(tr('open'))}</button>`;
  } else {
    const s = svc(m.id);
    if (!s) return closeMenu();
    const st = statusOf(s);
    items = `<button type="button" role="menuitem" data-icon-open="${s.id}"><b>${esc(tr('open'))}</b></button><hr>
      <div class="menu-state"><span class="dot ${st.cls}"></span>${esc(st.label)}</div>
      ${canStart(s) ? `<button type="button" role="menuitem" data-start="${s.id}">▶ ${esc(tr('run'))}</button>` : ''}
      ${canStop(s) ? `<button type="button" role="menuitem" data-stop="${s.id}">■ ${esc(tr('stop'))}</button>` : ''}
      ${run(s) ? `<button type="button" role="menuitem" data-log="${s.id}">${esc(tr('showLog'))}</button>` : ''}
      <hr><a role="menuitem" href="${esc(effectiveUrl(s))}" target="_blank" rel="noopener">${esc(tr('openNewTab'))}</a>
      <button type="button" role="menuitem" data-edit="${s.id}">${esc(tr('edit'))}…</button>`;
  }
  if (m.kind === 'icon' && folderHolding(m.id)) items += `<hr><button type="button" role="menuitem" data-move-out="${esc(m.id)}">${esc(tr('toDesktop'))}</button>`;
  $('#menu').innerHTML = `<div class="menu${m.kind === 'start' ? ' start-menu' : ''}" role="menu">${items}</div>`;
  const box = $('#menu .menu');
  if (m.kind === 'start') { box.style.left = '8px'; box.style.bottom = `${$('#taskbar').offsetHeight + 6}px`; $('#startBtn').setAttribute('aria-expanded', 'true'); return; }
  box.style.left = `${Math.min(x, innerWidth - box.offsetWidth - 8)}px`;
  box.style.top = `${Math.min(y, innerHeight - box.offsetHeight - 8)}px`;
}

document.addEventListener('contextmenu', (e) => {
  const ic = e.target.closest('.dicon');
  if (!ic) {
    // The empty desktop: new folder and arranging icons.
    if (!e.target.closest('#desk') || e.target.closest('.win, .desk-empty')) return;
    e.preventDefault();
    selectIcon('');
    const r = $('#icons').getBoundingClientRect();
    const { cols, rows } = gridSize();
    const cell = { c: Math.min(cols - 1, Math.max(0, Math.floor((e.clientX - r.left) / CELL_W))), r: Math.min(rows - 1, Math.max(0, Math.floor((e.clientY - r.top) / CELL_H))) };
    return showMenu({ kind: 'desk', cell }, e.clientX, e.clientY);
  }
  e.preventDefault();
  selectIcon(ic.dataset.icon);
  showMenu({ kind: 'icon', id: ic.dataset.icon }, e.clientX, e.clientY);
});

function selectIcon(id) {
  selected = id;
  for (const b of document.querySelectorAll('.dicon')) {
    b.classList.toggle('sel', b.dataset.icon === id);
    b.setAttribute('aria-selected', String(b.dataset.icon === id));
  }
}

document.addEventListener('dblclick', (e) => {
  const ic = e.target.closest('.dicon');
  if (ic) return openIcon(ic.dataset.icon);
  const bar = e.target.closest('[data-drag]');
  if (bar && !e.target.closest('button, a, input')) {
    const id = bar.closest('.win').dataset.win;
    wins[id].max = !wins[id].max;
    saveWins();
    renderWindows();
  }
});

// ---------- framed tools ----------
// A tool with a sign-in prints a setup link with a code when it has no account yet (the server finds it
// in the log as s.setup). Its page is opened once with that link, so the code is filled in; the codes
// already used are kept in this browser, so a later reload opens the tool's own address.
const SETUP_KEY = 'docket-portal-setup-used';
const setupUsed = new Set((() => { try { return JSON.parse(localStorage.getItem(SETUP_KEY)) || []; } catch { return []; } })());

function setupLink(s) {
  if (!s.setup || setupUsed.has(s.setup)) return '';
  try {
    const u = new URL(frameUrl(s));
    u.searchParams.set('setup', s.setup);
    return u.href;
  } catch { return ''; }
}

function takeSetup(s) {
  const link = setupLink(s);
  if (!link) return '';
  setupUsed.add(s.setup);
  try { localStorage.setItem(SETUP_KEY, JSON.stringify([...setupUsed].slice(-20))); } catch { /* ignore */ }
  return link;
}

// The frame is made once inside its window and never moved: moving an iframe in the page reloads it.
function ensureFrame(s, box) {
  const src = frameUrl(s);
  const setup = takeSetup(s);
  let f = frames.get(s.id);
  if (!f) {
    let el;
    if (DESKTOP) {
      // The desktop app: a page of its own, so a tool that forbids framing opens too. Its links that
      // open a new window go to the default browser (see desktop/main.js).
      el = document.createElement('webview');
      el.setAttribute('allowpopups', '');
      const moved = (e) => { if (e.isMainFrame === false) return; const f2 = frames.get(s.id); if (f2) f2.url = e.url; showPageUrl(s.id); };
      el.addEventListener('did-navigate', moved);
      el.addEventListener('did-navigate-in-page', moved);
    } else {
      el = document.createElement('iframe');
      // No top-navigation: a framed service can't move the portal page away.
      el.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals');
      // Tell the service it may ask us to open links (see the 'docket:open' handler)
      el.addEventListener('load', () => el.contentWindow?.postMessage({ type: 'docket:portal' }, '*'));
    }
    el.title = s.name;
    el.src = setup || src;
    box.appendChild(el);
    f = { el, src, wasUp: true };
    frames.set(s.id, f);
  } else if (setup || f.src !== src || !f.wasUp) {
    // A new setup link, the address changed, or the server came back: load it again.
    f.el.src = setup || src;
    f.src = src;
    f.url = undefined;
    f.wasUp = true;
  }
  return f;
}

// A framed service asks us to open a link in its named tab. Opened from this window, the tab stays
// reusable after a reload; opened from the iframe, a reload recreates the iframe and loses it.
window.addEventListener('message', (e) => {
  if (e.data?.type !== 'docket:open' || ![...frames.values()].some((f) => f.el.contentWindow === e.source)) return;
  let url;
  try { url = new URL(e.data.url); } catch { return; }
  if (url.protocol === 'https:' || url.protocol === 'http:') window.open(url.href, 'docket-viewer');
});
// ---------- modals ----------
const closeIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function closeModal() {
  modal = null;
  $('#modal').innerHTML = '';
}

// A service card in the list dialog.
function cardHtml(s) {
  const st = statusOf(s);
  const stop = canStop(s) ? `<button class="btn" type="button" data-stop="${s.id}">${esc(tr('stop'))}</button>` : '';
  return `<article class="card${activeId() === s.id ? ' cur' : ''}">
    <div class="card-head">${iconHtml(s)}
      <div><h3 title="${esc(s.name)}">${esc(s.name)}</h3><span class="addr mono">${esc(s.url)}</span></div>
      <span class="pill ${st.cls}">${esc(st.label)}</span></div>
    <p>${esc(s.desc || tr('noDesc'))}</p>
    <div class="actions">
      <button class="btn btn-primary" type="button" data-open="${s.id}">${esc(tr('open'))}</button>
      ${startBtn(s, '', tr('run'))}
      <a class="btn" href="${esc(effectiveUrl(s))}" target="_blank" rel="noopener">${esc(tr('newTab'))}</a>
      <span class="grow"></span>${stop}
      <button class="icon-btn" type="button" data-edit="${s.id}" aria-label="${esc(tr('edit'))}" title="${esc(tr('edit'))}">${editIcon}</button>
    </div></article>`;
}
const editIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';

function renderList() {
  const f = modal.filter;
  const up = services.filter(isLive).length;
  const listed = services.filter((s) => (f === 'up' ? isLive(s) : f === 'down' ? !isLive(s) : true));
  // The list re-renders on every poll; carry the scroll position across.
  const prev = $('#modal .list-body');
  const scroll = prev ? prev.scrollTop : 0;
  const tab = (key, label, n) => `<button class="ftab${f === key ? ' on' : ''}" type="button" data-filter="${key}">${esc(label)} ${n}</button>`;
  const body = listed.map(cardHtml).join('');
  $('#modal').innerHTML = `<div class="overlay" data-overlay><section class="dlg list-dlg" role="dialog" aria-modal="true" aria-label="${esc(tr('listTitle'))}">
    <div class="dlg-head"><h2>${esc(tr('listTitle'))}</h2>
      ${tab('all', tr('all'), services.length)}${tab('up', tr('up'), up)}${tab('down', tr('down'), services.length - up)}
      <span class="grow"></span>
      <button class="btn btn-primary" type="button" data-act="add">+ ${esc(tr('register'))}</button>
      <button class="icon-btn" type="button" data-act="close" aria-label="${esc(tr('close'))}">${closeIcon}</button></div>
    <div class="list-body">${body ? `<div class="grid">${body}</div>` :`<p class="muted no-match">${esc(tr('noMatch'))}</p>`}</div>
  </section></div>`;
  $('#modal .list-body').scrollTop = scroll;
}

function openList(filter) {
  modal = { type: 'list', filter };
  renderList();
}

// --- add / edit ---
function openEdit(id) {
  const s = id ? svc(id) : null;
  modal = { type: 'edit', id: s ? s.id : null, auto: false, scan: null, guessSeq: 0, cmdSeq: 0, glyph: s?.glyph || '' };
  const v = s || { name: '', url: '', folder: '', cmd: '', desc: '' };
  $('#modal').innerHTML = `<div class="overlay" data-overlay><form class="dlg edit-dlg" id="editForm" novalidate>
    <div class="dlg-head"><h2>${esc(tr(s ? 'editTitle' : 'newTitle'))}</h2><span class="grow"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="${esc(tr('close'))}">${closeIcon}</button></div>
    <div class="dlg-body">
      <label class="field">${esc(tr('fName'))}<input name="name" value="${esc(v.name)}" placeholder="docket-gits" autocomplete="off"></label>
      <label class="field">${esc(tr('fUrl'))}<input name="url" value="${esc(v.url)}" placeholder="http://localhost:3000" autocomplete="off" spellcheck="false"></label>
      <p class="note warn" id="dupNote" hidden></p>
      <label class="field">${esc(tr('fFolder'))}<input name="folder" class="mono" value="${esc(v.folder)}" placeholder="C:\\Users\\me\\workspace\\my-app" autocomplete="off" spellcheck="false"></label>
      <p class="note" id="guessNote" hidden></p>
      <div class="field" id="cmdBox" hidden>
        <label class="field">${esc(tr('fCmd'))}<input name="cmd" class="mono" value="${esc(v.cmd)}" placeholder="npm start" autocomplete="off" spellcheck="false"></label>
        <div class="chips" id="cmdChips"></div>
        <span class="small">${esc(tr('cmdHint'))}</span>
      </div>
      <label class="field">${esc(tr('fDesc'))}<textarea name="desc">${esc(v.desc)}</textarea></label>
      <div class="field"><span>${esc(tr('fIcon'))}</span><div class="glyphs" id="glyphs" role="radiogroup" aria-label="${esc(tr('fIcon'))}"></div></div>
      ${s ? '' : `<section class="ports"><span class="muted hint">${esc(tr('openPorts'))}</span><div id="scanBox"><p class="small muted m0">${esc(tr('scanning'))}</p></div></section>`}
      <p class="note err m0" id="formErr" hidden></p>
      <div class="dlg-foot">
        ${s ? `<button class="btn btn-danger" type="button" data-act="delete">${esc(tr('delete'))}</button>` : ''}
        <button class="btn" type="button" data-act="close">${esc(tr('cancel'))}</button>
        <button class="btn btn-primary" type="submit">${esc(tr(s ? 'save' : 'add'))}</button>
      </div>
    </div></form></div>`;
  const form = $('#editForm');
  renderGlyphs();
  form.name.focus();
  updateDup();
  updateCmdBox();
  if (!s) runScan();
}

const field = (n) => $('#editForm')?.elements[n];

// The desktop picture: the tool's own favicon (first choice) or one of the pixel pictures.
function renderGlyphs() {
  const s = modal.id ? svc(modal.id) : null;
  const auto = s?.icon ? `<span class="svc-icon"><img src="${esc(s.icon)}" alt=""></span>` : `<span class="glyph-auto">${esc(tr('iconAuto'))}</span>`;
  const opt = (g, pic, label) => `<button type="button" class="glyph-opt${modal.glyph === g ? ' on' : ''}" role="radio" aria-checked="${modal.glyph === g}" data-glyph-pick="${g}" title="${esc(label)}" aria-label="${esc(label)}">${pic}</button>`;
  $('#glyphs').innerHTML = opt('', auto, tr('iconAuto')) + window.docketGlyphs.picks.map((g) => opt(g, window.docketGlyphs.svg(g), g)).join('');
}

function pickGlyph(g) {
  modal.glyph = g;
  renderGlyphs();
}

function updateDup() {
  const note = $('#dupNote');
  if (!note) return;
  const port = portOf(field('url').value.trim());
  const dups = port && /^https?:\/\//i.test(field('url').value.trim()) ? services.filter((s) => s.id !== modal.id && s.port === port) : [];
  note.hidden = !dups.length;
  note.textContent = dups.length ? `⚠ ${tr('dupPort', { name: dups.map((s) => s.name).join(', '), port })}` : '';
}

async function updateCmdBox() {
  const folder = field('folder').value.trim();
  $('#cmdBox').hidden = !folder;
  const seq = ++modal.cmdSeq;
  const chips = $('#cmdChips');
  if (!folder) { chips.innerHTML = ''; return; }
  const { data } = await api(`/api/commands?folder=${encodeURIComponent(folder)}`);
  if (!modal || modal.type !== 'edit' || seq !== modal.cmdSeq) return;
  const cmds = data.commands || [];
  if (!data.exists) {
    chips.innerHTML = `<span class="small text-warn">${esc(tr('errNoFolder', { folder }))}</span>`;
    return;
  }
  const cur = field('cmd').value.trim();
  modal.staticCmd = data.static || '';
  chips.innerHTML = (cmds.length ? `<span class="small">${esc(tr('pkgCmds'))}</span>${cmds.map((c) => `<button type="button" class="chip${c === cur ? ' on' : ''}" data-cmd="${esc(c)}">${esc(c)}</button>`).join('')}` : '')
    + (modal.staticCmd ? `<button type="button" class="chip${cur.startsWith(modal.staticCmd) ? ' on' : ''}" data-static="1" title="${esc(tr('staticHint'))}">${esc(tr('staticCmd'))}</button>` : '');
}

async function updateGuess() {
  const note = $('#guessNote');
  const url = field('url').value.trim();
  const port = portOf(url);
  const seq = ++modal.guessSeq;
  if (!port || !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url)) { note.hidden = true; return; }
  note.hidden = false;
  note.className = 'note';
  note.textContent = tr('guessing', { port });
  const { data } = await api(`/api/guess?url=${encodeURIComponent(url)}`);
  if (!modal || modal.type !== 'edit' || seq !== modal.guessSeq) return;
  if (data.off) { note.textContent = tr('guessOff', { port }); return; }
  if (!data.folder) { note.textContent = tr('guessNoCwd', { port, proc: data.proc || '?', pid: data.pid }); return; }
  // Fill only an empty folder, or one this dialog filled in itself.
  if (field('folder').value.trim() && !modal.auto) { note.hidden = true; return; }
  field('folder').value = data.folder;
  field('cmd').value = data.cmd || '';
  modal.auto = true;
  note.className = 'note ok';
  note.textContent = `✓ ${tr('guessFound', { port, proc: data.proc, pid: data.pid })}`;
  updateCmdBox();
}

async function runScan() {
  const { data } = await api('/api/scan');
  if (!modal || modal.type !== 'edit') return;
  modal.scan = data.servers || [];
  const box = $('#scanBox');
  if (!box) return;
  box.innerHTML = modal.scan.length ? `<div class="picks">${modal.scan.map((d, i) => `
    <button type="button" class="pick" data-pick="${i}">
      <span class="port mono">:${d.port}</span>
      <span class="ttl">${esc(d.title || tr('untitled'))}</span>
      ${d.registered.length ? `<span class="pill muted">${esc(tr('regTag', { name: d.registered.join(', ') }))}</span>` : ''}
      <span class="small muted">${esc(d.proc)}</span>
    </button>`).join('')}</div>` : `<p class="small muted m0">${esc(tr('noPorts'))}</p>`;
}

async function saveEdit(e) {
  e.preventDefault();
  const body = { name: field('name').value, url: field('url').value, folder: field('folder').value, cmd: field('cmd').value, desc: field('desc').value, glyph: modal.glyph };
  const id = modal.id;
  const res = id ? await api(`/api/services/${id}`, { method: 'PUT', body }) : await api('/api/services', { method: 'POST', body });
  if (!res.ok) {
    const err = $('#formErr');
    const key = { name: 'errName', url: 'errUrl', folder: 'errFolder' }[res.data.error];
    err.hidden = false;
    err.textContent = key ? tr(key) : tr('errGeneric', { message: res.data.error || res.status });
    return;
  }
  closeModal();
  await refresh();
}

async function deleteService() {
  const s = svc(modal.id);
  if (!s || !confirm(tr('deleteConfirm', { name: s.name }))) return;
  await api(`/api/services/${s.id}`, { method: 'DELETE' });
  closeModal();
  await refresh();
}

// --- settings ---
const PREVIEW = {
  light: { bg: '#f6f8fa', panel: '#ffffff', border: '#d0d7de', text: '#1f2328', muted: '#656d76', accent: '#0969da', bar: '#ffffff', barText: '#1f2328', font: 'inherit', sample: 'docket' },
  dark: { bg: '#0d1117', panel: '#161b22', border: '#30363d', text: '#e6edf3', muted: '#8d96a0', accent: '#2f81f7', bar: '#161b22', barText: '#e6edf3', font: 'inherit', sample: 'docket' },
  green: { bg: '#0b1410', panel: '#111d17', border: '#24412f', text: '#d6f2e0', muted: '#8fb39d', accent: '#2bff88', bar: '#0b1410', barText: '#2bff88', font: "'Barlow Condensed', sans-serif", sample: 'DOCKET' },
  g6: { bg: '#e2e2e0', panel: '#f1f1ef', border: '#8a8a88', text: '#1b1b1b', muted: '#4f4f4f', accent: '#1b1b1b', bar: '#1b1b1b', barText: '#f1f1ef', font: "'Fusion Pixel KO', monospace", sample: '[docket]' },
};

function renderSettings() {
  const pane = modal.pane;
  const cur = window.docketTheme.current();
  const cards = [['', 'tSystem', [PREVIEW.light, PREVIEW.dark]], ['light', 'tLight', [PREVIEW.light]], ['dark', 'tDark', [PREVIEW.dark]], ['green', 'tGreen', [PREVIEW.green]], ['g6', 'tPixel', [PREVIEW.g6]]]
    .map(([id, label, parts]) => `<button type="button" class="theme-card${cur === id ? ' on' : ''}" role="radio" aria-checked="${cur === id}" data-theme-pick="${id}">
      <span class="prev" aria-hidden="true">${parts.map((p) => `<span class="prev-part" style="background:${p.bg}">
        <span class="prev-bar" style="background:${p.bar};color:${p.barText};font-family:${p.font};box-shadow:inset 0 -1px 0 ${p.border}">${esc(p.sample)}</span>
        <span class="prev-body"><i style="height:18px;background:${p.panel};box-shadow:inset 0 0 0 1px ${p.border}"></i><i style="height:6px;width:70%;background:${p.text}"></i><i style="height:5px;width:50%;background:${p.muted}"></i><i style="margin-top:auto;height:10px;width:44%;background:${p.accent}"></i></span>
      </span>`).join('')}</span>
      <span class="hint">${esc(tr(label))}</span></button>`).join('');
  const langs = Object.entries(LANGS).map(([id, label]) => `<button type="button" class="radio${lang === id ? ' on' : ''}" role="radio" aria-checked="${lang === id}" data-lang-pick="${id}"><span class="ring"></span>${esc(label)}</button>`).join('');
  $('#modal').innerHTML = `<div class="overlay" data-overlay><section class="dlg settings-dlg" role="dialog" aria-modal="true" aria-label="${esc(tr('settings'))}">
    <div class="dlg-head"><h2>${esc(tr('settings'))}</h2><span class="grow"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="${esc(tr('close'))}">${closeIcon}</button></div>
    <div class="settings-body">
      <nav class="snav" aria-label="${esc(tr('settings'))}">
        <button type="button" class="${pane === 'theme' ? 'on' : ''}" data-pane="theme">${esc(tr('theme'))}</button>
        <button type="button" class="${pane === 'lang' ? 'on' : ''}" data-pane="lang">${esc(tr('language'))}</button>
        <button type="button" class="${pane === 'account' ? 'on' : ''}" data-pane="account">${esc(tr('account'))}</button>
      </nav>
      <div class="spane">${pane === 'theme'
        ? `<h3>${esc(tr('theme'))}</h3><p>${esc(tr('themeHelp'))}</p><div class="theme-grid" role="radiogroup" aria-label="${esc(tr('theme'))}">${cards}</div>`
        : pane === 'lang'
        ? `<h3>${esc(tr('language'))}</h3><p>${esc(tr('langHelp'))}</p><div class="radios" role="radiogroup" aria-label="${esc(tr('language'))}">${langs}</div>`
        : `<h3>${esc(tr('account'))}</h3><p>${esc(tr('signedInAs', { name: modal.user || '' }))}</p>
          <div><button class="btn" type="button" data-act="signOut">${esc(tr('signOut'))}</button></div>
          <p>${esc(tr('resetHelp'))}</p><p><code class="mono">node server/index.js --reset-password</code></p>`}
      </div>
    </div></section></div>`;
}

function openSettings() {
  modal = { type: 'settings', pane: 'theme', user: '' };
  renderSettings();
  api('/api/auth').then((r) => { if (modal?.type === 'settings') { modal.user = r.data.user || ''; renderSettings(); } });
}

// --- port conflict ---
function openConflict(id, c) {
  const s = svc(id);
  modal = { type: 'conflict', id, c };
  const who = c.kind === 'service' ? tr('whoService', { name: c.name, pid: c.pid }) : tr('whoProc', { proc: c.proc || '?', pid: c.pid });
  $('#modal').innerHTML = `<div class="overlay" data-overlay><section class="dlg conflict-dlg" role="alertdialog" aria-modal="true" aria-label="${esc(tr('conflictTitle', { port: c.port }))}">
    <div class="dlg-head"><h2>${esc(tr('conflictTitle', { port: c.port }))}</h2></div>
    <div class="dlg-body">
      <p class="m0">${esc(tr('conflictText', { name: s ? s.name : '' }))}</p>
      <pre class="log">${esc(who)}</pre>
      ${c.kind === 'service' ? '' : `<p class="muted hint m0">${esc(tr('conflictUnknownHint'))}</p>`}
      <div class="dlg-foot">
        <button class="btn" type="button" data-act="close">${esc(tr('cancel'))}</button>
        ${c.kind === 'service' ? `<button class="btn btn-primary" type="button" data-act="stopAndRun">${esc(tr('stopAndRun', { name: c.name }))}</button>` : ''}
      </div></div></section></div>`;
}

// --- output of a server the portal started ---
function renderLog() {
  const s = svc(modal.id);
  const prev = $('#modal .log');
  // Stay at the end while new lines come in, unless the reader scrolled up.
  const atEnd = !prev || prev.scrollHeight - prev.scrollTop - prev.clientHeight < 8;
  const scroll = prev ? prev.scrollTop : 0;
  $('#modal').innerHTML = `<div class="overlay" data-overlay><section class="dlg log-dlg" role="dialog" aria-modal="true" aria-label="${esc(tr('logTitle', { name: s ? s.name : '' }))}">
    <div class="dlg-head"><h2>${esc(tr('logTitle', { name: s ? s.name : '' }))}</h2><span class="grow"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="${esc(tr('close'))}">${closeIcon}</button></div>
    <div class="dlg-body"><pre class="log">${esc(modal.text == null ? '…' : modal.text || tr('logEmpty'))}</pre></div></section></div>`;
  const box = $('#modal .log');
  box.scrollTop = atEnd ? box.scrollHeight : scroll;
}

async function loadLog() {
  const id = modal.id;
  const r = await api(`/api/services/${id}/log?lines=400`);
  if (modal?.type !== 'log' || modal.id !== id || !r.ok || r.data.log === modal.text) return;
  modal.text = r.data.log;
  renderLog();
}

function openLog(id) {
  modal = { type: 'log', id, text: null };
  renderLog();
  loadLog();
}

// ---------- actions ----------
async function start(id, opts = {}) {
  const res = await api(`/api/services/${id}/start`, { method: 'POST', body: opts });
  if (res.status === 409) return openConflict(id, res.data.conflict);
  if (!res.ok) {
    const s = svc(id);
    const e = res.data.error;
    toast(e === 'no_folder' ? tr('errNoFolder', { folder: s?.folder || '' }) : e === 'no_command' ? tr('errNoCommand') : tr('errGeneric', { message: res.data.message || e || res.status }));
    return;
  }
  logs.delete(id);
  await refresh();
}

async function stop(id) {
  const res = await api(`/api/services/${id}/stop`, { method: 'POST' });
  if (!res.ok) toast(res.data.error === 'not_stoppable' ? tr('errNotStoppable') : tr('errGeneric', { message: res.data.error || res.status }));
  await refresh();
}

document.addEventListener('click', async (e) => {
  if (menu && !e.target.closest('.menu') && !e.target.closest('#startBtn')) closeMenu();
  const t = e.target.closest('button, a, [data-overlay]');
  if (!t) { if (!e.target.closest('.dicon')) selectIcon(''); return; }
  if (t.matches('[data-overlay]')) { if (e.target === t && modal?.type !== 'edit') closeModal(); return; }
  if (t.closest('.menu')) closeMenu();
  const d = t.dataset;
  if (t.id === 'showDesk') return toggleDesktop();
  if (t.id === 'startBtn') return menu?.kind === 'start' ? closeMenu() : showMenu({ kind: 'start' });
  if (d.icon) return selectIcon(d.icon);
  if (d.iconOpen) return openIcon(d.iconOpen);
  if (d.newFolder) { const [c, r] = d.newFolder.split(',').map(Number); return newFolder({ c, r }); }
  if (d.folderRename) return openFolderName(d.folderRename);
  if (d.folderDelete) return deleteFolder(d.folderDelete);
  if (d.moveOut) return moveOut(d.moveOut);
  if (d.task) { const id = d.task; return id === activeId() ? minimize(id) : front(id); }
  if (d.wact) {
    const id = t.closest('.win').dataset.win;
    if (d.wact === 'min') return minimize(id);
    if (d.wact === 'close') return closeWin(id);
    wins[id].max = !wins[id].max;
    saveWins();
    return renderWindows();
  }
  if (d.vact) {
    const wv = frames.get(t.closest('.win').dataset.win)?.el;
    if (d.vact === 'back' && wv?.canGoBack?.()) wv.goBack();
    if (d.vact === 'forward' && wv?.canGoForward?.()) wv.goForward();
    if (d.vact === 'reload') wv?.reload();
    return;
  }
  if (d.reload) { const f = frames.get(d.reload); if (f) f.el.src = f.src; return refresh(); }
  if (d.movedUse) {
    const s = svc(d.movedUse);
    await api(`/api/services/${s.id}`, { method: 'PUT', body: { ...s, url: movedUrl(s) } });
    return refresh();
  }
  if (d.movedKeep) { await api(`/api/services/${d.movedKeep}/dismiss`, { method: 'POST' }); return refresh(); }
  if (d.list) return openList(d.list);
  if (d.filter) { modal.filter = d.filter; return renderList(); }
  if (d.open) return openWin(d.open);
  if (d.edit) return openEdit(d.edit);
  if (d.start) { if (modal?.type === 'list') closeModal(); return start(d.start); }
  if (d.stop) return stop(d.stop);
  if (d.log) return openLog(d.log);
  if (d.glyphPick !== undefined) return pickGlyph(d.glyphPick);
  if (d.cmd !== undefined && t.classList.contains('chip')) { field('cmd').value = d.cmd; return updateCmdBox(); }
  if (d.static && modal?.staticCmd) {
    // Serves the folder as plain files on the address's port (8000 when there is no address yet).
    if (!field('url').value.trim()) { field('url').value = 'http://127.0.0.1:8000'; updateDup(); }
    field('cmd').value = `${modal.staticCmd} ${portOf(field('url').value.trim()) || 8000}`;
    return updateCmdBox();
  }
  if (d.pick !== undefined) {
    const p = modal.scan[Number(d.pick)];
    if (!field('name').value.trim() && p.title) field('name').value = p.title;
    field('url').value = `http://localhost:${p.port}`;
    updateDup();
    return updateGuess();
  }
  if (d.pane) { modal.pane = d.pane; return renderSettings(); }
  if (d.themePick !== undefined) { window.docketTheme.apply(d.themePick); return renderSettings(); }
  if (d.langPick) {
    lang = d.langPick;
    try { localStorage.setItem(LANG_KEY, lang); } catch { /* ignore */ }
    document.documentElement.lang = lang;
    render();
    return renderSettings();
  }
  switch (d.act) {
    case 'close': return closeModal();
    case 'settings': return openSettings();
    case 'arrange': return arrangeIcons();
    case 'signOut': await api('/api/auth/logout', { method: 'POST' }); return location.reload();
    case 'add': return openEdit(null);
    case 'delete': return deleteService();
    case 'retry': return refresh();
    case 'stopAndRun': { const { id } = modal; closeModal(); return start(id, { stopOwner: true }); }
    default:
  }
});

let typingTimer = 0;
document.addEventListener('input', (e) => {
  if (modal?.type !== 'edit') return;
  const n = e.target.name;
  if (n === 'url') { updateDup(); clearTimeout(typingTimer); typingTimer = setTimeout(updateGuess, 450); }
  if (n === 'folder') { modal.auto = false; clearTimeout(typingTimer); typingTimer = setTimeout(updateCmdBox, 350); }
  if (n === 'cmd') for (const c of document.querySelectorAll('#cmdChips .chip')) c.classList.toggle('on', c.dataset.cmd === e.target.value.trim());
});
document.addEventListener('submit', (e) => {
  if (e.target.id === 'editForm') saveEdit(e);
  if (e.target.id === 'folderForm') saveFolderName(e);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (menu) closeMenu();
    else if (modal) closeModal();
    return;
  }
  const ic = e.target.closest?.('.dicon');
  if (ic && e.key === 'Enter') { e.preventDefault(); openIcon(ic.dataset.icon); }
  if (ic && e.key === 'ContextMenu') { e.preventDefault(); const r = ic.getBoundingClientRect(); showMenu({ kind: 'icon', id: ic.dataset.icon }, r.left + 20, r.top + 40); }
});

// ---------- refresh loop ----------
function render() {
  renderDesk();
  renderWindows();
  renderTaskbar();
  if (modal?.type === 'list') renderList();
}

async function refresh() {
  clearTimeout(pollTimer);
  try {
    const { ok, data } = await api('/api/services');
    if (ok) services = data.services;
    if (!layoutLoaded) await loadLayout();
    // Logs for services that are starting or failed (shown in their windows).
    await Promise.all(services.filter((s) => (isStarting(s) || isFailed(s)) && wins[s.id]).map(async (s) => {
      const r = await api(`/api/services/${s.id}/log?lines=${isFailed(s) ? 20 : 12}`);
      if (r.ok) logs.set(s.id, r.data.log);
    }));
    render();
    if (modal?.type === 'log') loadLog();
  } catch { /* the portal server is down; try again */ }
  pollTimer = setTimeout(refresh, services.some(isStarting) ? 1000 : 4000);
}

document.documentElement.lang = lang;
refresh();
