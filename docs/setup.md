# Setup

How to install and run docket. For an overview, see the [README](../README.md).

## Requirements

- Node.js 22 or later, with npm
- Windows or macOS. Linux may work (with `lsof` installed and the libraries Electron needs), but is not tested.
- About 100 MB for Electron, which the first start downloads with npm

## First run

1. Clone the repository and start docket:

   ```bash
   git clone https://github.com/ruridev/docket.git
   cd docket
   npm start
   ```

   `npm start` installs Electron into `desktop/node_modules` the first time (later starts skip it), then opens the docket window. docket itself has no other dependencies.

2. Press **Add service**. docket lists the web servers it finds on your PC; pick one, or enter a name and an address.
3. To start and stop the tool from docket, also give it a folder and a start command. docket suggests commands from `package.json` scripts or a Python entry file.

The same command works on Windows, macOS and Linux. To start docket without a terminal, make a shortcut (Windows), an Automator app or a `.command` file (macOS), or a `.desktop` file (Linux) that runs `npm start` in the docket folder.

| Option | Default | |
| --- | --- | --- |
| `DOCKET_PORTAL_PORT` | `4600` | Port of docket's local server |
| `DOCKET_PORTAL_DATA` | `./data` | Where services, state and logs are stored |

To update, quit docket, run `git pull` and start it again. Your services are in `data/`, which git does not track.

### Upgrading from a docket that ran in the browser

- `npm start` now opens the desktop app instead of starting only the server. A job or shortcut that ran `npm start` (or `node server/index.js`) to start docket's server, for example when the PC starts, now opens the app (or, for `node server/index.js`, stops with a message). Change or remove that job.
- If an older docket server is still running on the port, the app says so when it starts, with **Try again**. Stop that server (close its terminal, or end the job that started it), then press **Try again**. The tools it started keep running, and the app picks them up.
- The old sign-in is gone; `data/auth.json` and `data/setup-code` can be deleted.

## How the app and its server work together

- The app starts docket's server (`server/index.js`) with your Node.js, on `127.0.0.1` and the port above, and shows it in its window. When you quit the app, it stops that server. Tools that docket started keep running, and the next start picks them up again.
- For each start the app makes a new random key and gives it to the server it starts. The app's window sends the key with every request; the server refuses any request without it. So a browser, or a second copy of the server, can't open docket: running `node server/index.js` alone prints that docket opens only through the app.
- Tools open inside their windows, even those that refuse to be embedded in a page, because the app shows each one as a page of its own.
- Links that a tool opens in a new window, and pages other than docket, open in your default browser.

## Opening docket from a browser

A browser that opens docket's address gets a short page with an **Open the docket app** button (`docket://open`). It starts the app, or brings it to the front when it already runs. The link carries nothing the app reads: whatever follows `docket://` is ignored.

Each `npm start` registers the link for the folder it runs from, so the button works once the app has been started from that folder, and again after you move the folder and start it from the new place.

- **Windows**: registered for your user in `HKEY_CURRENT_USER\Software\Classes\docket`.
- **Linux**: a `docket-desktop.desktop` file in `~/.local/share/applications` (or `$XDG_DATA_HOME/applications`), set as the handler of `docket://` with `xdg-settings`.
- **macOS**: the scheme goes to Electron's own app bundle, because a run from the source folder has no app bundle of its own. While docket runs, the button brings it forward; when it is not running, the button may not start docket. Start it with `npm start`.

If nothing happens, the browser may have blocked the link, or the app was never started from this folder: start it with `npm start` in the docket folder.

## Troubleshooting

**A tool shows "Not responding".** Its server is not running, or it is on a different port than the registered address. Start it from docket, or fix the address.

**Port 4600 is already in use.** The app says what holds the port (another docket server, or the name and PID of another program) and waits: stop that program and press **Try again**. docket never stops it for you. Or quit and start docket on another port: `DOCKET_PORTAL_PORT=4700 npm start` (in PowerShell: `$env:DOCKET_PORTAL_PORT=4700; npm start`).

**A server exits right after starting.** Check that the command works in a terminal from the same folder. The full output is in `data/logs/<id>.log`.

**Starting over.** Stop the servers docket started, stop docket, then delete `data/`. If you delete `data/` first, docket can no longer stop those servers.
