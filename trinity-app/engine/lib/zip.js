'use strict';

/**
 * zip.js — build a .zip archive of a directory using only Node built-ins.
 *
 * Platform archivers are not dependable here: PowerShell's Compress-Archive
 * leaves out hidden entries (including `.git` on Windows, which the drop-in
 * needs for `git pull`), `zip` is absent on Windows and `tar -a` is not
 * universal on Linux. The subset of the ZIP format we need is small, so we
 * emit it ourselves.
 *
 * Entries are tagged as created on Unix and carry permission bits, which lets
 * `unzip` restore the executable flag on scripts such as trinity-setup.sh.
 * Windows Explorer simply ignores those bits.
 */

const fs = require('node:fs');
const path = require('node:path');
const { deflateRawSync } = require('node:zlib');

const SIG_LOCAL   = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END     = 0x06054b50;
const SPEC_VERSION = 20;          // ZIP 2.0
const HOST_UNIX    = 3;
const FLAG_UTF8    = 1 << 11;
const STORE   = 0;
const DEFLATE = 8;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const MSDOS_DIR_ATTR = 0x10;

// Lookup table for the reflected CRC-32 polynomial used by ZIP.
const crcLookup = new Uint32Array(256);
for (let byte = 0; byte < 256; byte++) {
  let reg = byte;
  for (let bit = 0; bit < 8; bit++) {
    reg = (reg & 1) ? ((reg >>> 1) ^ 0xEDB88320) : (reg >>> 1);
  }
  crcLookup[byte] = reg >>> 0;
}

function crc32(buf) {
  let reg = ~0;
  for (const byte of buf) reg = crcLookup[(reg ^ byte) & 0xFF] ^ (reg >>> 8);
  return (~reg) >>> 0;
}

/** Pack a Date into the two 16-bit MS-DOS fields (dates before 1980 clamp to 1980). */
function toDosStamp(when) {
  const year = Math.max(1980, when.getFullYear()) - 1980;
  return {
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1),
    date: (year << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  };
}

/**
 * Walk `root` depth-first and list every directory and regular file in it.
 * Names use '/' separators; directory names end with '/'. Symbolic links are
 * left out — the engine never ships any.
 */
function listTree(root) {
  const found = [];
  const visit = (folder) => {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const abs = path.join(folder, item.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (item.isDirectory()) {
        found.push({ name: `${rel}/`, abs, folder: true });
        visit(abs);
      } else if (item.isFile()) {
        found.push({ name: rel, abs, folder: false });
      }
    }
  };
  visit(root);
  return found;
}

/** Read, checksum and (when it pays off) compress one entry. */
function prepare(item, modes) {
  const raw = item.folder ? Buffer.alloc(0) : fs.readFileSync(item.abs);
  let payload = raw;
  let method = STORE;
  if (!item.folder) {
    const packed = deflateRawSync(raw, { level: 9 });
    if (packed.length < raw.length) { payload = packed; method = DEFLATE; }
  }
  const perm = modes[item.name] ?? (item.folder ? 0o755 : 0o644);
  const external = ((((item.folder ? S_IFDIR : S_IFREG) | perm) << 16) | (item.folder ? MSDOS_DIR_ATTR : 0)) >>> 0;
  return {
    nameBytes: Buffer.from(item.name, 'utf8'),
    payload,
    method,
    rawSize: raw.length,
    checksum: item.folder ? 0 : crc32(raw),
    stamp: toDosStamp(fs.statSync(item.abs).mtime),
    external,
  };
}

function localHeader(e) {
  const h = Buffer.alloc(30);
  h.writeUInt32LE(SIG_LOCAL, 0);
  h.writeUInt16LE(SPEC_VERSION, 4);
  h.writeUInt16LE(FLAG_UTF8, 6);
  h.writeUInt16LE(e.method, 8);
  h.writeUInt16LE(e.stamp.time, 10);
  h.writeUInt16LE(e.stamp.date, 12);
  h.writeUInt32LE(e.checksum, 14);
  h.writeUInt32LE(e.payload.length, 18);
  h.writeUInt32LE(e.rawSize, 22);
  h.writeUInt16LE(e.nameBytes.length, 26);
  // bytes 28-29: no extra field
  return h;
}

function centralHeader(e, at) {
  const h = Buffer.alloc(46); // zero-filled: extra/comment lengths, disk no., internal attrs
  h.writeUInt32LE(SIG_CENTRAL, 0);
  h.writeUInt16LE((HOST_UNIX << 8) | SPEC_VERSION, 4);
  h.writeUInt16LE(SPEC_VERSION, 6);
  h.writeUInt16LE(FLAG_UTF8, 8);
  h.writeUInt16LE(e.method, 10);
  h.writeUInt16LE(e.stamp.time, 12);
  h.writeUInt16LE(e.stamp.date, 14);
  h.writeUInt32LE(e.checksum, 16);
  h.writeUInt32LE(e.payload.length, 20);
  h.writeUInt32LE(e.rawSize, 24);
  h.writeUInt16LE(e.nameBytes.length, 28);
  h.writeUInt32LE(e.external, 38);
  h.writeUInt32LE(at, 42);
  return h;
}

function endRecord(count, dirSize, dirStart) {
  const h = Buffer.alloc(22);
  h.writeUInt32LE(SIG_END, 0);
  h.writeUInt16LE(count, 8);
  h.writeUInt16LE(count, 10);
  h.writeUInt32LE(dirSize, 12);
  h.writeUInt32LE(dirStart, 16);
  return h;
}

/**
 * Write everything below `srcDir` to the archive `outFile`.
 * `modes` optionally overrides Unix permissions per entry name,
 * e.g. { 'trinity-setup.sh': 0o755 }.
 */
function zipDir(srcDir, outFile, options = {}) {
  const modes = options.modes || {};
  const items = listTree(srcDir);
  const body = [];
  const directory = [];
  let cursor = 0;

  for (const item of items) {
    const e = prepare(item, modes);
    directory.push(centralHeader(e, cursor), e.nameBytes);
    const head = localHeader(e);
    body.push(head, e.nameBytes, e.payload);
    cursor += head.length + e.nameBytes.length + e.payload.length;
  }

  if (items.length > 0xFFFF || cursor > 0xFFFFFFFF) {
    throw new Error('zip too large (no ZIP64 support)');
  }
  const dirSize = directory.reduce((sum, b) => sum + b.length, 0);
  const tail = endRecord(items.length, dirSize, cursor);

  const folder = path.dirname(outFile);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(outFile, Buffer.concat([...body, ...directory, tail]));
  return { entries: items.length, bytes: cursor + dirSize + tail.length };
}

module.exports = { crc32, zipDir };
