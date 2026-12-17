# Using docket

For setup, see [Setup](setup.md).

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

### Restarting a server

**Restart** (in a tool's window title bar, its icon's right-click menu, and the service list) stops the server as **Stop** does, waits until its port is free, and starts it again with the same command, in one click. It works wherever both Stop and Start work, also for a server started outside docket and for `docker compose up`. While it runs, the tool shows "Restarting" and another click does nothing. If the port is still taken 15 seconds after stopping, docket does not start it again and says so.

### Restarting docket

**Restart docket** in the docket menu (the button at the left of the taskbar) stops docket's own server, waits until its port is free, starts it again with a new key, and reloads the window. The page says it is restarting meanwhile, and another click does nothing. The servers docket started keep running and are picked up again. If another program takes the port in between, docket says which one, with **Try again**. docket itself is never a service: its own address can't be added, so it is never started or stopped like one.

### Opening a tool

docket shows a desktop: each registered tool is an icon, with a dot for its state (running, starting, not responding). Double-click an icon, or select it and press Enter, to open the tool in a window. A tool that is not running shows a button to start it there. Right-click an icon to start, stop or edit it. Windows can be moved by their title bar, resized from any edge, maximized and minimized to the taskbar at the bottom. The open windows and their places are remembered in this browser. The picture of an icon is the tool's own icon, or one of the pixel pictures you can pick when editing the tool. docket keeps a copy of a tool's own icon, so it still shows while the tool is stopped.

Drag an icon to move it to another place on the desktop; dropped on another icon, the two trade places. Right-click the empty desktop to make a new folder or to arrange the icons again. Drop an icon on a folder, or into an open folder window, to put it in the folder, and drag it out of the window to put it back on the desktop. Deleting a folder puts its icons back on the desktop. Icon places and folders are kept by docket in `data/`.

Each tool's window is a page of its own, with back and forward, an editable address, find in page and a right-click menu. Links that a tool opens in a new window open in your default browser.

- For a server docket started, the log button in its window's title bar shows its output (the end of `data/logs/<id>.log`), updated while it is open.

## Data

| Path | Contents |
| --- | --- |
| `data/services.json` | Registered services |
| `data/state.json` | PID and state of each server docket started |
| `data/logs/<id>.log` | Output of a server docket started, rewritten on each start |
| `data/desktop.json` | Places of the desktop icons, and the folders |
| `data/icons.json` | A copy of each tool's own icon |

Theme, language and the open windows are saved in the app's own storage.

An older docket kept a sign-in account in `data/auth.json` and `data/setup-code`. docket no longer uses them; you can delete them.
