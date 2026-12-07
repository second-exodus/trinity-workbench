'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX = { fonts: 4 * 1024 ** 2, images: 10 * 1024 ** 2, video: 25 * 1024 ** 2 };
const TYPES = {
  woff2: ['fonts', 'font/woff2', b => b.length >= 48 && b.toString('ascii', 0, 4) === 'wOF2' && b.readUInt32BE(8) === b.length],
  ttf: ['fonts', 'font/ttf', b => b.length >= 28 && b.readUInt32BE(0) === 0x00010000 && b.readUInt16BE(4) > 0 && 12 + 16 * b.readUInt16BE(4) <= b.length],
  png: ['images', 'image/png', b => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  jpg: ['images', 'image/jpeg', b => b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
  webp: ['images', 'image/webp', b => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
  mp4: ['images', 'video/mp4', b => b.toString('ascii', 4, 8) === 'ftyp'],
  webm: ['images', 'video/webm', b => b.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')) && b.subarray(0, 128).includes('webm')],
};
const type = name => Object.hasOwn(TYPES, name.split('.').pop()) ? TYPES[name.split('.').pop()] : null;
const validName = (kind, name) => typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,79}\.[a-z0-9]{2,5}$/.test(name) && type(name)?.[0] === kind;
const mime = name => type(name)?.[1];
const isVideo = name => mime(name)?.startsWith('video/');

function stat(file) {
  try { return fs.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
}

function safeDirectory(base, dir) {
  const relative = path.relative(base, dir);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return false;
  let at = base;
  for (const part of ['', ...relative.split(path.sep).filter(Boolean)]) {
    at = path.join(at, part);
    const info = stat(at);
    if (info && !info.isDirectory()) return false;
  }
  return true;
}

function location(base, id, kind, name) {
  const dir = path.join(base, id, kind);
  return safeDirectory(base, dir) ? path.join(dir, name) : null;
}

const regularFile = file => stat(file)?.isFile() === true;

function write(file, bytes) {
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  try { fs.writeFileSync(file, bytes, { flag: 'wx' }); }
  catch (e) { if (e.code !== 'EEXIST' || !regularFile(file)) throw e; }
}

function upload(base, id, kind, name, data) {
  if (typeof name !== 'string') return { ok: false, error: 'type' };
  const ext = path.extname(name).toLowerCase().replace(/^\.jpeg$/, '.jpg');
  const descriptor = type('file' + ext);
  if (!descriptor || descriptor[0] !== kind) return { ok: false, error: 'type' };
  const max = isVideo('file' + ext) ? MAX.video : MAX[kind];
  if (typeof data !== 'string' || data.length > Math.ceil(max / 3) * 4) return { ok: false, error: 'size' };
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > max) return { ok: false, error: 'size' };
  if (bytes.toString('base64') !== data || !descriptor[2](bytes)) return { ok: false, error: 'type' };
  const stem = path.basename(name, path.extname(name)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'asset';
  const fileName = stem + '-' + crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24) + ext;
  const file = location(base, id, kind, fileName);
  if (!file) return { ok: false, error: 'path' };
  write(file, bytes);
  return { ok: true, name: fileName };
}

module.exports = { upload, validName, isVideo, mime, location, safeDirectory, regularFile, write };
