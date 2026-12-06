// Tells the docket page it runs in the desktop app, so it opens tools in webviews instead of iframes.
'use strict';

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('docketDesktop', { webview: true });
