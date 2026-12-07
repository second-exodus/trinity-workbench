'use strict';

/**
 * 1.66: the company mascot (Firmen-Maskottchen) of trinity-internal (docs/maskottchen.md). The admin sets it under
 * Einstellungen › Maskottchen of the internal; every workbench connected to it lets this figure walk through its top bar
 * now and then instead of the built-in Mnemo. A person still chooses how often, or never (look.json mascot).
 *
 * The server keeps a name and four or five pictures of one size (GET/PUT/DELETE /mascot, GET /mascot/files/{name}).
 * Here they are kept once in .cache/platform/mascot/ (state.json and the pictures), fetched again only when
 * About.mascot.hash changes; the top bar reads them through /api/platform/company-mascot/file/<name>.
 *
 *   read(root)        the mascot as kept here { name, hash, updated, pictures: { 'walk-1': 'walk-1.png', … } } or null
 *   picture(root, n)  one kept picture { file, mime } or null
 *   sync(root)        bring the copy here up to the server's state
 *   set(root, body)   { name, files: [{ name, mime, data }] } or { remove: true }; admin only on the server
 *   info(root)        for the pages: { ok, error, connected, admin, mascot }
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const NAMES = ['walk-1', 'walk-2', 'walk-3', 'front', 'wave'];
const EXT = { 'image/png': '.png', 'image/webp': '.webp' };
const MIME = { '.png': 'image/png', '.webp': 'image/webp' };
const base = root => path.join(root, '.cache', 'platform', 'mascot');
const lib = () => require('./platform');
const STATE = 'state.json';

function stateOf(root) {
  try { return JSON.parse(fs.readFileSync(path.join(base(root), STATE), 'utf8')); } catch { return null; }
}
const fileOk = f => typeof f === 'string' && /^(walk-[123]|front|wave)\.(png|webp)$/.test(f);

/** The company mascot as kept here, or null (also when a picture is missing). No network. */
function read(root) {
  const st = stateOf(root);
  if (!st || !st.pictures || typeof st.pictures !== 'object') return null;
  const pictures = {};
  for (const n of NAMES) {
    const f = st.pictures[n];
    if (f === undefined && n === 'wave') continue;
    if (!fileOk(f) || !f.startsWith(n + '.') || !fs.existsSync(path.join(base(root), f))) return null;
    pictures[n] = f;
  }
  return { name: String(st.name || ''), hash: String(st.hash || ''), updated: String(st.updated || ''), pictures };
}

/** One kept picture (for /api/platform/company-mascot/file/<name>). */
function picture(root, name) {
  const m = read(root);
  const f = m && NAMES.includes(name) ? m.pictures[name] : null;
  return f ? { file: path.join(base(root), f), mime: MIME[path.extname(f)] } : null;
}

function clear(root) { fs.rmSync(base(root), { recursive: true, force: true }); }
const pick = m => m && { name: m.name, hash: m.hash, updated: m.updated };

/**
 * Bring the copy here up to the server's state: { ok, mascot: { name, hash, updated } | null, changed }.
 * Without a server (or the example data) there is no company mascot.
 */
async function sync(root) {
  const { url } = lib().connection(root);
  if (!url) { const had = !!stateOf(root); if (had) clear(root); return { ok: true, mascot: null, changed: had }; }
  const about = await lib().callAs(root, 'GET', '/about');
  if (about.status !== 200 || !about.body) return { ok: false, error: 'unreachable', mascot: pick(read(root)) };
  const want = about.body.mascot;
  const st = stateOf(root);
  if (!want || !want.hash) { if (st) clear(root); return { ok: true, mascot: null, changed: !!st }; }
  if (st && st.hash === want.hash && read(root)) return { ok: true, mascot: pick(read(root)), changed: false };
  const r = await lib().callAs(root, 'GET', '/mascot');
  if (r.status !== 200 || !r.body || !r.body.mascot) return { ok: false, error: r.status === 404 ? 'missing' : 'server', mascot: null };
  const m = r.body.mascot;
  // build the new folder beside the old one, then swap: a half fetched mascot never walks
  const tmp = path.join(path.dirname(base(root)), 'mascot.' + process.pid + '.part');
  fs.rmSync(tmp, { force: true, recursive: true });
  try {
    const pe = require('./sharing').loadPersonalSettings(root);
    fs.mkdirSync(tmp, { recursive: true });
    const pictures = {};
    for (const f of Array.isArray(m.files) ? m.files : []) {
      if (!NAMES.includes(f.name) || !EXT[f.mime]) continue;
      const res = await fetch(`${url}/api/v1/mascot/files/${f.name}`, { headers: lib().headers(pe.platformKey), signal: AbortSignal.timeout(60000) });
      if (res.status !== 200) return { ok: false, error: res.status === 401 ? 'sign-in' : 'server', mascot: null };
      const buf = Buffer.from(await res.arrayBuffer());
      if (crypto.createHash('sha256').update(buf).digest('hex') !== f.hash) return { ok: false, error: 'server', mascot: null };
      fs.writeFileSync(path.join(tmp, f.name + EXT[f.mime]), buf);
      pictures[f.name] = f.name + EXT[f.mime];
    }
    if (NAMES.slice(0, 4).some(n => !pictures[n])) return { ok: false, error: 'server', mascot: null };
    const keep = { name: String(m.name || ''), hash: m.hash, updated: m.updated, pictures };
    fs.writeFileSync(path.join(tmp, STATE), JSON.stringify(keep, null, 2) + '\n');
    clear(root);
    fs.renameSync(tmp, base(root));
    return { ok: true, mascot: pick(keep), changed: true };
  } catch { return { ok: false, error: 'unreachable', mascot: null }; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** Set ({ name, files: [{ name, mime, data }] }) or remove ({ remove: true }) the company mascot; admin only on the server. */
async function set(root, body = {}) {
  const pe = require('./sharing').loadPersonalSettings(root);
  if (!pe.platformUrl) return { ok: false, error: 'not-connected' };
  if (body.remove) {
    const r = await lib().callAs(root, 'DELETE', '/mascot');
    if (r.status !== 204) return { ok: false, error: (r.body && r.body.error) || 'server' };
    await sync(root);
    return { ok: true, mascot: null };
  }
  const name = String(body.name || '').trim().slice(0, 40);
  const files = (Array.isArray(body.files) ? body.files : [])
    .filter(f => f && NAMES.includes(f.name) && EXT[f.mime] && typeof f.data === 'string')
    .map(f => ({ name: f.name, mime: f.mime, data: f.data }));
  if (!name) return { ok: false, error: 'invalid', details: ['name'] };
  try {
    const r = await fetch(`${pe.platformUrl}/api/v1/mascot`, { method: 'PUT', headers: lib().headers(pe.platformKey, { 'content-type': 'application/json' }), body: JSON.stringify({ name, files }), signal: AbortSignal.timeout(120000) });
    const res = await r.json().catch(() => ({}));
    if (r.status !== 200) return { ok: false, error: r.status === 413 ? 'big' : res.error || 'server', details: Array.isArray(res.details) ? res.details : [] };
    const s = await sync(root);
    return { ok: true, mascot: s.mascot || pick(res.mascot) };
  } catch { return { ok: false, error: 'unreachable' }; }
}

/** For the pages and the top bar: the company mascot (as kept here after a sync) and whether one may set it. */
async function info(root) {
  const s = await sync(root);
  const c = lib().connection(root), me = c.person;
  return { ok: s.ok, error: s.error, connected: !!c.url, admin: !!(me && me.role === 'admin'), mascot: read(root) };
}

module.exports = { read, picture, sync, set, info, NAMES };
