// Tells the docket page it runs in the desktop app, so it opens tools in webviews instead of iframes.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('docketDesktop', {
  webview: true,
  // A tool asked to open a link in docket's browser window.
  onView: (cb) => ipcRenderer.on('docket:view', (_e, url) => { if (typeof url === 'string') cb(url); }),
});
