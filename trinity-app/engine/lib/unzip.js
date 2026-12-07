'use strict';

const zlib = require('node:zlib');

/**
 * A small ZIP reader for the files of a run on GitHub Actions / Azure Pipelines (lib/agent-cloud.js): the central
 * directory, then each entry stored (0) or deflated (8). No ZIP64, no encryption — the artifacts of a run are small.
 *   entries(buf) → [{ name, data }]   folders left out; names with ".." or an absolute path left out
 */
function entries(buf, { maxBytes = 64 * 1024 * 1024 } = {}) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8').replace(/\\/g, '/');
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || name.startsWith('/') || name.split('/').some(x => x === '..' || x === '') || /^[A-Za-z]:/.test(name)) continue;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('zip');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.slice(start, start + csize);
    total += usize;
    if (total > maxBytes) throw new Error('too-large');
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: maxBytes }) : null;
    if (data) out.push({ name, data });
  }
  return out;
}

module.exports = { entries };
