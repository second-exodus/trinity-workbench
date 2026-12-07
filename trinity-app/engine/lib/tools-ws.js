'use strict';

const crypto = require('node:crypto');
const ptys = require('./tools-pty');

/**
 * A console over one WebSocket (GET /api/tools/pty/ws?id=…&key=…, upgraded in engine/ui.js) — instead of an
 * event stream plus one POST per key: a browser keeps at most six connections per server, and every open
 * console, the Live view and each further Trinity tab hold one, so keys queued and the console looked dead.
 * Plain RFC 6455, no package: text frames of JSON.
 *   server → page   { e: 'backlog' | '' | 'exit', d?, code? }   (as the event stream)
 *   page → server   { t: 'in', d, clear? } · { t: 'size', cols, rows }
 * Same guards as the rest of /api/tools (engine/lib/tools-http.js): local Host/Origin and the key of this run.
 */

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(op, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | op, n])
    : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
    : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
  return Buffer.concat([head, payload]);
}

/** Answers the upgrade; false when the path is not ours. */
function upgrade(req, socket, head, { local, keyOk }) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/api/tools/pty/ws') return false;
  const key = req.headers['sec-websocket-key'];
  if (!local(req) || !keyOk(req, url) || !key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return true;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);

  const id = String(url.searchParams.get('id') || '');
  let open = true, leave = null;
  const close = () => { if (!open) return; open = false; if (leave) leave(); try { socket.end(frame(0x8, Buffer.alloc(0))); } catch { /* gone */ } };
  const sub = {
    send: (e, data) => { if (open) try { socket.write(frame(0x1, Buffer.from(JSON.stringify({ e, ...data })))); } catch { /* gone */ } },
    end: close,
  };

  // frames from the page: always masked; fragments are joined (a long paste)
  let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0), parts = [];
  function onMessage(text) {
    let m; try { m = JSON.parse(text); } catch { return; }
    if (m.t === 'in') ptys.input(id, m.d, { clear: m.clear === true });
    else if (m.t === 'size') ptys.resize(id, m.cols, m.rows);
  }
  function read() {
    while (buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let n = buf[1] & 0x7f, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (!masked || n > 4 * 1024 * 1024) return close();
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      if (op === 0x8) return close();
      if (op === 0x9) { try { socket.write(frame(0xA, data)); } catch { /* gone */ } continue; }
      if (op === 0x1 || op === 0x0) { parts.push(data); if (fin) { const text = Buffer.concat(parts).toString('utf8'); parts = []; onMessage(text); } }
    }
  }
  socket.on('data', d => { buf = Buffer.concat([buf, d]); read(); });
  socket.on('close', () => { open = false; if (leave) leave(); });
  socket.on('error', () => { open = false; if (leave) leave(); });
  leave = ptys.watch(id, sub);
  if (buf.length) read();
  return true;
}

module.exports = { upgrade, frame };
