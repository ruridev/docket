# Using docket

For setup, see [Setup](setup.md).

## Signing in

The first time you open docket, it asks you to create an account: a name and a password of 8 characters or more. There is one account and no email, because nothing is ever sent out and the account only guards this app on this PC. From then on every API call needs the signed-in session.

- Creating the account needs a setup code. While there is no account, the server prints a link with the code when it starts (`Create the account: http://127.0.0.1:4600/?setup=...`), and the code is also in `data/setup-code` (readable by your user only). Opening the link fills in the code; the code is removed once the account exists.
- The account is kept in `data/auth.json` (0600): a scrypt hash of the password and the secret that signs the session cookie. A session lasts 30 days and survives restarts.
- Browsers send `localhost` cookies to every port, so the cookie alone is not a session: signing in also gives the page an API token, kept in this browser's storage for this address only and sent with every API call. Another browser or a cleared storage asks you to sign in again.
- **Sign out** ends every session of this account, in every browser.
- Forgot the password? Run `node server/index.js --reset-password` in this folder. It removes only the account and prints a new setup code; your data stays.

## How it works

### Finding running servers

docket reads the listening ports from the OS (`netstat` on Windows, `lsof` on macOS) and sends an HTTP request only to those ports. For a server it finds, it reads the process's working folder and command line to fill in the form. On Windows, `server/procinfo.ps1` reads the working folder without admin rights.

### Starting a server

- docket runs the command in its folder **as is**. It never changes the port, because each tool chooses its port in its own way, and moving it can break data folders, browser storage or callback URLs. To use another port, put it in the command, for example `npm run dev -- --port 5174`.
- Before starting, docket checks the port. If another service docket started holds it, you can stop that one and start this one. If any other program holds it, docket shows its name and PID and leaves it alone.
- After starting, docket checks which ports the process actually opened, and offers to fix the address if it is different.
- If the process exits before its port opens, docket shows the exit code and the end of its output.

### Serving a folder of plain files

A folder with no server of its own (HTML pages, PDFs, a single-page tool) can still be a service. Enter the folder and press **Serve as static files**: the start command becomes `node "<docket>/server/static.js" <port>`, with the port of the address (8000 if there is none yet). It is a small read-only file server:

- It listens on `127.0.0.1` and answers only requests addressed to `127.0.0.1:<port>` or `localhost:<port>`.
- It serves files inside the folder only: hidden files and folders (`.git`, `.env`) and links that lead outside are never served.
- A folder shows its `index.html`, or else a plain list of its files.
- Pages in the folder run their scripts on their own address, not docket's, so they can't reach docket's API.

### Stopping a server

- A server docket started is stopped by its PID. Those keep running when docket itself stops, and the next docket picks them up again by PID and process start time; a PID that now belongs to another process (after a reboot) is forgotten, never stopped.
- A server started some other way is stopped through its port: for a `docker compose up` command, docket runs `docker compose stop` in the service's folder; otherwise it stops the local process listening on the service's port. Port forwarders (such as ssh and Docker) and docket itself are never stopped this way, because stopping them would not stop the service, or would stop too much.

### Opening a tool

docket shows a desktop: each registered tool is an icon, with a dot for its state (running, starting, not responding). Double-click an icon, or select it and press Enter, to open the tool in a window. Right-click an icon to start, stop, edit or open it in a new tab. Windows can be moved by their title bar, resized from any edge, maximized and minimized to the taskbar at the bottom. The open windows and their places are remembered in this browser. The picture of an icon is the tool's own icon, or one of the pixel pictures you can pick when editing the tool. docket keeps a copy of a tool's own icon, so it still shows while the tool is stopped.

Drag an icon to move it to another place on the desktop; dropped on another icon, the two trade places. Right-click the empty desktop to make a new folder or to arrange the icons again. Drop an icon on a folder, or into an open folder window, to put it in the folder, and drag it out of the window to put it back on the desktop. Deleting a folder puts its icons back on the desktop. Icon places and folders are kept by docket, so every browser and the desktop app show the same desktop.

In a browser a tool opens in a sandboxed iframe (it cannot navigate the docket page away). Tools that refuse to be embedded (`X-Frame-Options` or CSP `frame-ancestors`) show a button to open them in a new tab instead. In the [desktop app](setup.md#desktop-app) every tool opens in its window.

- A tool registered as `localhost` or `127.0.0.1` is framed under the name you opened docket with. The browser counts the two names as different sites, so a tool framed under the other one could not keep its sign-in cookie, and signing in to it went back to its sign-in page.
- For a server docket started, the log button in its window's title bar shows its output (the end of `data/logs/<id>.log`), updated while it is open.
- A tool with its own sign-in, such as docket-jobs or docket-gits, prints a setup link with a code while it has no account (`Create the account: http://127.0.0.1:<port>/?setup=...`). When docket started it, docket finds that link in its output and opens the tool with it once, so the code is already filled in. Codes already opened are remembered in this browser, so later visits open the tool's own address.

## Data

| Path | Contents |
| --- | --- |
| `data/auth.json` | The sign-in account (password hash and session secret) |
| `data/services.json` | Registered services |
| `data/state.json` | PID and state of each server docket started |
| `data/logs/<id>.log` | Output of a server docket started, rewritten on each start |
| `data/desktop.json` | Places of the desktop icons, and the folders |
| `data/icons.json` | A copy of each tool's own icon |

Theme, language and the open windows are saved in the browser only.
