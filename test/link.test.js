// The docket:// link of the desktop app (desktop/link.js). Electron is not needed: the module takes the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import link from '../desktop/link.js';

test('a link only brings the app forward, whatever it carries', () => {
  for (const args of [
    [{ preventDefault() {} }, 'docket://open'],
    [{ preventDefault() {} }, 'docket://run/../x?cmd=rm%20-rf&url=http://evil.example'],
    [{}, ['electron', '.', 'docket://open?folder=/tmp'], '/tmp', { any: 'data' }],
    [undefined],
  ]) {
    const calls = [];
    let prevented = false;
    if (args[0]) args[0].preventDefault = () => { prevented = true; };
    link.linkHandler((...a) => calls.push(a))(...args);
    assert.deepEqual(calls, [[]], 'focus is called once, with nothing from the link');
    if (args[0]) assert.equal(prevented, true);
  }
});

test('the Linux entry starts this Electron with this app folder and quotes both', () => {
  const entry = link.desktopEntry('/opt/my "e"/electron', '/home/alice/50%/docket/desktop');
  assert.match(entry, /^Exec="\/opt\/my \\"e\\"\/electron" "\/home\/alice\/50%%\/docket\/desktop" %u$/m);
  assert.match(entry, /^MimeType=x-scheme-handler\/docket;$/m);
  assert.equal(link.desktopEntry('/a/`$x`', '/b').includes('"/a/\\`\\$x\\`"'), true);
});

test('register points the scheme at this Electron and app folder, on every OS', () => {
  const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), 'docket-link-'));
  for (const platform of ['win32', 'darwin', 'linux']) {
    const seen = [];
    const app = { getAppPath: () => '/src/docket/desktop', setAsDefaultProtocolClient: (...a) => { seen.push(a); return true; } };
    assert.equal(link.register(app, { platform, execPath: '/e/electron', env: { XDG_DATA_HOME: dataHome } }), true, platform);
    assert.deepEqual(seen, [['docket', '/e/electron', ['/src/docket/desktop']]], platform);
  }
  const file = fs.readFileSync(path.join(dataHome, 'applications', link.DESKTOP_FILE), 'utf8');
  assert.match(file, /"\/e\/electron" "\/src\/docket\/desktop" %u/);
  const failing = { getAppPath: () => '/x', setAsDefaultProtocolClient: () => { throw new Error('no'); } };
  assert.equal(link.register(failing, { platform: 'win32' }), false);
});
