# Security

For an overview, see the [README](../README.md).

## Reporting a vulnerability

Please report security problems privately through [GitHub's private vulnerability reporting](https://github.com/ruridev/docket/security/advisories/new), not in a public issue.

## What docket protects

- **docket runs registered commands with your user's permissions.** Do not register a command you do not trust.
- The page and the API listen on `127.0.0.1` only, so they cannot be reached from another device.
- The server answers only the desktop app that started it. The app makes a new random key for each start and passes it to the server in its environment; only the app's own docket window sends the key (`X-Docket-Key`), not the tools' pages. Requests without the key, from a browser or any other program, get a short refusal page. The key is not stored on disk and is removed from the server's environment, so services docket starts do not inherit it.
- Because the API can run commands, it also checks the `Host` and `Origin` headers. docket itself cannot be embedded in another page.
- A program running as your user can still read `data/` or the process environment, so this is no defense against malware on your account. Don't run docket on a PC you share with other people. `data/` is created with mode 0700 and its files with 0600 (owner only); on Windows it gets an access list for your user only (`icacls`).
- The page loads scripts only from docket itself (`Content-Security-Policy`).
- In the desktop app (`desktop/`), the docket window and every tool run without Node.js access, in Chromium's sandbox. A tool may load only an `http` or `https` page, and no page gets the camera, microphone, location, notifications or similar permissions. The window shows only docket; any other address opens in your default browser.
- To show each tool's status and icon, docket requests every registered address, remote ones too, and keeps a copy of each tool's icon (only an image, at most 100 KB) to show while the tool is stopped.
- **Stop** for a tool docket did not start ends the local process listening on its port, and only for `localhost`, `127.0.0.1` or `[::1]` addresses.
- Start commands that docket suggests (from a running process or `package.json`) are offered only in plain forms such as `npm run dev` or `node server.js`; anything else is left for you to type.
