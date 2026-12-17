// Restarting docket's own server from the app: stop it, wait until its port is free, start it again.
// The services it started are detached processes, so they keep running and the new server picks them up.
'use strict';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Returns restart(): one run at a time (a call while one runs gets that run's result). Resolves
 * { ok: true }, or { error: 'port_busy' } when the port is still taken waitMs after stopping (then it
 * does not start), or rejects with the error of stop or start.
 */
function makeRestarter({ stop, isFree, start, waitMs = 15_000, stepMs = 200 }) {
  let running = null;
  return function restart() {
    if (running) return running;
    running = (async () => {
      try {
        await stop();
        const end = Date.now() + waitMs;
        while (!(await isFree())) {
          if (Date.now() >= end) return { error: 'port_busy' };
          await sleep(stepMs);
        }
        await start();
        return { ok: true };
      } finally {
        running = null;
      }
    })();
    return running;
  };
}

module.exports = { makeRestarter };
