<p align="center"><img src="web/icon.svg" width="96" alt=""></p>

<h1 align="center">docket</h1>

<p align="center">One page for the local web tools you run on your PC.</p>

<p align="center"><a href="https://github.com/ruridev/docket/releases/latest"><img src="https://img.shields.io/github/v/release/ruridev/docket" alt="Release"></a> <a href="LICENSE"><img src="https://img.shields.io/github/license/ruridev/docket" alt="License: MIT"></a></p>

docket is a desktop app for the web tools you run on your own PC. Register a local web app once, then open it, start it and stop it from the same place, instead of keeping a terminal and a browser tab open for each one.

- **Open** any registered tool from its icon on the docket desktop, in a window you can move, resize and keep open next to others.
- **Start, stop and restart** a tool's server from the page. docket runs your own command in your own folder, unchanged.
- **Find** the web servers already running on your PC, and fill in their folder and start command for you.
- **Watch ports**: see what is running, what is not responding, and which program holds a port before you start something on it.

It works with any local web app, such as a Vite dev server or a Python app. docket opens only as its desktop app (Electron), which starts docket's local server and shows each tool inside a window. A browser that opens docket's address gets only a button that opens the app ([details](docs/setup.md#opening-docket-from-a-browser)).

## Getting started

Needs Node.js 22+ and npm on Windows or macOS (Linux may work, see [Setup](docs/setup.md#requirements)).

```bash
git clone https://github.com/ruridev/docket.git
cd docket
npm start
```

The first `npm start` installs Electron into `desktop/node_modules`, then the docket window opens. Press **Add service** and pick a running server or enter an address. Details: [docs/setup.md](docs/setup.md).

## Security

docket runs the commands you register with your user's permissions, so register only commands you trust. Its server listens on `127.0.0.1` only and answers only the desktop app that started it. Don't run it on a PC you share with other people. Details: [docs/SECURITY.md](docs/SECURITY.md).

## Documentation

- [Setup](docs/setup.md): requirements, first run, options, troubleshooting
- [Usage](docs/usage.md): finding, starting, stopping and opening tools, data
- [Security](docs/SECURITY.md): what docket protects, and how to report a vulnerability
- [Development](docs/development.md): tests

## License

[MIT](LICENSE)
