// Registered services (data/services.json) and the processes the portal started (data/state.json).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Checks and normalizes a service sent by the UI. Returns { value } or { error }. */
export function validateService(input) {
  const name = String(input?.name ?? '').trim();
  const url = String(input?.url ?? '').trim();
  const desc = String(input?.desc ?? '').trim();
  const folder = String(input?.folder ?? '').trim();
  const cmd = folder ? String(input?.cmd ?? '').trim() : '';
  // The desktop picture picked for the service; empty means its own favicon.
  const glyph = String(input?.glyph ?? '').trim();
  if (!name) return { error: 'name' };
  if (glyph && !/^[a-z]{1,16}$/.test(glyph)) return { error: 'glyph' };
  let parsed;
  try { parsed = new URL(url); } catch { return { error: 'url' }; }
  if (!/^https?:$/.test(parsed.protocol)) return { error: 'url' };
  if (folder && !path.isAbsolute(folder)) return { error: 'folder' };
  // Keep the address as typed (localhost vs 127.0.0.1 matters to some apps), minus a trailing "/".
  return { value: { name, url: url.replace(/\/$/, ''), desc, folder, cmd, glyph } };
}

// The desktop layout from the UI: where each icon sits (grid cells) and the folders with the icons
// they hold. Icon ids are service ids, "sys:<name>" or "folder:<id>". Returns { value } or { error }.
const ICON_ID = /^[\w:-]{1,64}$/;
export function validateDesktop(input) {
  const cells = {};
  const rawCells = input?.cells && typeof input.cells === 'object' && !Array.isArray(input.cells) ? input.cells : {};
  const ids = Object.keys(rawCells);
  if (ids.length > 2000) return { error: 'desktop' };
  for (const id of ids) {
    const c = rawCells[id];
    if (!ICON_ID.test(id) || !Number.isInteger(c?.c) || !Number.isInteger(c?.r) || c.c < 0 || c.r < 0 || c.c > 999 || c.r > 999) return { error: 'desktop' };
    cells[id] = { c: c.c, r: c.r };
  }
  const rawFolders = Array.isArray(input?.folders) ? input.folders : [];
  if (rawFolders.length > 200) return { error: 'desktop' };
  const folders = [];
  const seen = new Set();
  for (const f of rawFolders) {
    const id = String(f?.id ?? '');
    const name = String(f?.name ?? '').trim();
    const items = Array.isArray(f?.items) ? f.items.map(String) : [];
    if (!/^[\w-]{1,32}$/.test(id) || seen.has(id) || !name || name.length > 64 || items.length > 1000 || !items.every((i) => ICON_ID.test(i) && !i.startsWith('folder:'))) return { error: 'desktop' };
    seen.add(id);
    folders.push({ id, name, items: [...new Set(items)] });
  }
  return { value: { cells, folders } };
}

/** True when the address is docket's own server (a loopback name and docket's port). */
export function isOwnAddress(url, port) {
  try {
    const u = new URL(url);
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) && portOf(url) === port;
  } catch { return false; }
}

export function portOf(url) {
  try {
    const u = new URL(url);
    return Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  } catch { return null; }
}

export class Store {
  constructor(dataDir) {
    this.servicesFile = path.join(dataDir, 'services.json');
    this.stateFile = path.join(dataDir, 'state.json');
    this.services = readJson(this.servicesFile, { services: [] }).services || [];
    this.runs = readJson(this.stateFile, { runs: {} }).runs || {};
    this.desktopFile = path.join(dataDir, 'desktop.json');
    this.iconsFile = path.join(dataDir, 'icons.json');
    this.icons = readJson(this.iconsFile, { icons: {} }).icons || {};
  }

  // Each service's icon as a data: URL, saved while it was running (see fetchImage).
  getIcon(id) { return this.icons[id] || ''; }
  setIcon(id, data) {
    if ((this.icons[id] || '') === data) return;
    if (data) this.icons[id] = data; else delete this.icons[id];
    writeJson(this.iconsFile, { icons: this.icons });
  }

  getDesktop() {
    const v = validateDesktop(readJson(this.desktopFile, {}));
    return v.value || { cells: {}, folders: [] };
  }
  setDesktop(value) { writeJson(this.desktopFile, value); }

  list() { return this.services; }
  get(id) { return this.services.find((s) => s.id === id) || null; }

  add(value) {
    const s = { id: crypto.randomBytes(6).toString('hex'), ...value, createdAt: new Date().toISOString() };
    this.services.push(s);
    this.saveServices();
    return s;
  }

  update(id, value) {
    const s = this.get(id);
    if (!s) return null;
    Object.assign(s, value);
    this.saveServices();
    return s;
  }

  remove(id) {
    this.setIcon(id, '');
    const before = this.services.length;
    this.services = this.services.filter((s) => s.id !== id);
    if (this.services.length === before) return false;
    this.saveServices();
    return true;
  }

  getRun(id) { return this.runs[id] || null; }
  setRun(id, run) {
    if (run) this.runs[id] = run; else delete this.runs[id];
    writeJson(this.stateFile, { runs: this.runs });
  }

  saveServices() { writeJson(this.servicesFile, { services: this.services }); }
}
