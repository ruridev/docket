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

   The first `npm start` installs Electron, then opens the docket window.

2. Press **Add service**. docket lists the web servers it finds on your PC; pick one, or enter a name and an address.
3. To start and stop the tool from docket, also give it a folder and a start command. docket suggests commands from `package.json` scripts or a Python entry file.

The same command works on Windows, macOS and Linux. To start docket without a terminal, make a shortcut (Windows), an Automator app or a `.command` file (macOS), or a `.desktop` file (Linux) that runs `npm start` in the docket folder.

| Option | Default | |
| --- | --- | --- |
| `DOCKET_PORTAL_PORT` | `4600` | Port of docket's local server |
| `DOCKET_PORTAL_DATA` | `./data` | Where services, state and logs are stored |

To update, quit docket, run `git pull` and start it again. Your services are in `data/`, which git does not track.

When you quit docket, it stops its own server. Tools that docket started keep running, and the next start picks them up again. Links a tool opens in a new window open in your default browser.

## Opening docket from a browser

A browser that opens docket's address gets only an **Open the docket app** button. It starts the app, or brings it to the front. It works once the app has been started from that folder with `npm start`. On macOS it may not start docket when docket isn't running: start it with `npm start`.

## Troubleshooting

**A tool shows "Not responding".** Its server is not running, or it is on a different port than the registered address. Start it from docket, or fix the address.

**Port 4600 is already in use.** The app says what holds the port (another docket server, or the name and PID of another program) and waits: stop that program and press **Try again**. docket never stops it for you. Or quit and start docket on another port: `DOCKET_PORTAL_PORT=4700 npm start` (in PowerShell: `$env:DOCKET_PORTAL_PORT=4700; npm start`).

**A server exits right after starting.** Check that the command works in a terminal from the same folder. The full output is in `data/logs/<id>.log`.

**docket used to run in the browser.** A startup job or shortcut that ran `npm start` or `node server/index.js` for the old server now opens the app or stops with a message. Change or remove it.

**Starting over.** Stop the servers docket started, stop docket, then delete `data/`. If you delete `data/` first, docket can no longer stop those servers.
