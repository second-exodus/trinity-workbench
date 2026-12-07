/**
 * The live events of trinity-internal (contract 1.13): the board of a project changed, a chat message, a call,
 * the set-up of a call. One connection to the workbench (/api/platform/live/stream, which relays the server's)
 * for every listener on the page; it opens with the first listener and closes with the last.
 */

const listeners = new Set();
let es = null;

function open() {
  if (es || typeof EventSource === 'undefined') return;
  es = new EventSource('/api/platform/live/stream');
  es.addEventListener('live', e => {
    let n; try { n = JSON.parse(e.data); } catch { return; }
    for (const fn of listeners) { try { fn(n); } catch { /* one listener does not stop the others */ } }
  });
}

/** fn(event) for each live event; returns the way to stop listening. */
export function onPlatformLive(fn) {
  listeners.add(fn);
  open();
  return () => {
    listeners.delete(fn);
    if (!listeners.size && es) { es.close(); es = null; }
  };
}
