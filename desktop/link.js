// docket:// links: the page a browser gets from docket's server has a button with docket://open, which
// opens this app, or brings it to the front when it runs. The link only does that: nothing after the
// scheme (path, query) is ever read. docket runs from its source folder (npm start), so the link is
// registered for this folder's Electron and app folder, again on every start, so a moved folder heals.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROTOCOL = 'docket';
// Linux: the scheme goes to a .desktop file of this name (Electron's default, from desktop/package.json).
const DESKTOP_FILE = 'docket-desktop.desktop';

/** The handler for a link: it brings the app forward and ignores everything else it is given. */
function linkHandler(focus) {
  return (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    focus();
  };
}

// One argument of a .desktop Exec line, quoted (Desktop Entry Specification, "The Exec key").
const execArg = (s) => `"${String(s).replace(/["`$\\]/g, '\\$&').replace(/%/g, '%%')}"`;

/** A .desktop file that starts this app folder with this Electron and passes it the link. */
function desktopEntry(execPath, appPath) {
  return ['[Desktop Entry]', 'Type=Application', 'Name=docket', 'NoDisplay=true',
    `Exec=${execArg(execPath)} ${execArg(appPath)} %u`, `MimeType=x-scheme-handler/${PROTOCOL};`, ''].join('\n');
}

/** Registers docket:// for this source folder. Returns false when the OS refused (the page says what to do then). */
function register(app, { platform = process.platform, execPath = process.execPath, appPath = app.getAppPath(), env = process.env } = {}) {
  try {
    if (platform === 'linux') {
      const dir = path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, DESKTOP_FILE), desktopEntry(execPath, appPath));
    }
    // Windows: "<electron>" "<app folder>" "%1". macOS: Electron's own bundle (see docs/setup.md).
    return app.setAsDefaultProtocolClient(PROTOCOL, execPath, [appPath]);
  } catch {
    return false;
  }
}

module.exports = { PROTOCOL, DESKTOP_FILE, linkHandler, desktopEntry, register };
