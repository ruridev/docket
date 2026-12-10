// What the docket page gets from the desktop app (the only place it runs).
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('docketDesktop', {
  // A tool asked to open a link in docket's browser window.
  onView: (cb) => ipcRenderer.on('docket:view', (_e, url) => { if (typeof url === 'string') cb(url); }),
  // Find in page, back, forward or the address field, pressed in a tool's page or in docket (desktop/main.js).
  onKey: (cb) => ipcRenderer.on('docket:key', (_e, cmd) => { if (['find', 'back', 'forward', 'address'].includes(cmd)) cb(cmd); }),
});
