'use strict';

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

/**
 * platform-files — Thema D step 3 (T-Z3HC, design entwicklung/design/dateiablage.html): an asset whose type is stored
 * „trinity-internal“ (Einstellungen › Assets) goes into the project's file store on the internal (A14, contract 1.45).
 * The file lands in the local folder first (like „hochladen“), waits in a queue, is uploaded, and then becomes a
 * reference in ASSETS.md (lib/assets.js uploaded): the repo keeps only the link, the local copy goes after its days.
 * When the internal cannot be reached the file waits; the queue is tried again every five minutes (engine/ui.js).
 *
 *   <root>/.cache/assets-internal.json   [{ file, at, tries, error }]
 *
 *   enqueue(root, file, home)  put a placed file in the queue; home: the folder its reference goes to (relative)
 *   status(root)          { waiting: [{ file, name, at, tries, error }] }
 *   run(root, { commit }) upload what waits → { done: [{ file, url }], failed: [{ file, error }], touched }
 *   linkOf(root, id)      the address of a file on the internal (the company link, A14 getFileByLink)
 *   isInternal(root, url) is this address a file of this project's internal
 *   fetchFile(root, url, range)  the file through the workbench (the browser has no key): { status, headers, body }
 */

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  pdf: 'application/pdf', zip: 'application/zip', json: 'application/json', md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', html: 'text/html',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', fig: 'application/octet-stream' };
const mimeOf = f => MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream';
const queueFile = root => path.join(root, '.cache', 'assets-internal.json');
const read = root => { try { const q = JSON.parse(fs.readFileSync(queueFile(root), 'utf8')); return Array.isArray(q) ? q : []; } catch { return []; } };
const write = (root, q) => { fs.mkdirSync(path.dirname(queueFile(root)), { recursive: true }); fs.writeFileSync(queueFile(root), JSON.stringify(q, null, 1) + '\n'); };

function conn(root) {
  const pe = require('./sharing').loadPersonalSettings(root);
  if (!pe.platformUrl || !pe.platformKey) return null;
  const platform = require('./platform');
  const id = platform.projectId(platform.local(root).repo);
  return id ? { url: String(pe.platformUrl).replace(/\/+$/, ''), key: pe.platformKey, id } : null;
}

function enqueue(root, file, home = '') {
  const q = read(root);
  if (!q.some(x => x.file === file)) { q.push({ file, home, at: new Date().toISOString(), tries: 0, error: '' }); write(root, q); }
  return true;
}

function status(root) {
  return { waiting: read(root).map(x => ({ ...x, name: path.basename(x.file) })) };
}

const linkOf = (c, id) => `${c.url}/api/v1/files/${id}`;

async function upload(root, c, file) {
  const abs = path.resolve(root, file);
  if (!fs.existsSync(abs)) return { gone: true };
  const buf = fs.readFileSync(abs);
  let r;
  try {
    r = await fetch(`${c.url}/api/v1/projects/${encodeURIComponent(c.id)}/files?name=${encodeURIComponent(path.basename(file))}`, {
      method: 'PUT', headers: { authorization: 'Bearer ' + c.key, 'content-type': mimeOf(file), 'x-trinity-workbench': '1' }, body: buf, signal: AbortSignal.timeout(10 * 60 * 1000) });
  } catch { return { error: 'unreachable' }; }
  let body = null; try { body = await r.json(); } catch { body = null; }
  if (r.status === 200 || r.status === 201) return { id: body.id };
  return { error: (body && body.error) || 'status-' + r.status };
}

/** Upload what waits. Never throws. */
async function run(root, { commit = true } = {}) {
  const q = read(root);
  const out = { done: [], failed: [], touched: [] };
  if (!q.length) return out;
  const c = conn(root);
  if (!c) { for (const x of q) out.failed.push({ file: x.file, error: 'not-connected' }); return out; }
  const assets = require('./assets');
  const rest = [];
  for (const x of q) {
    const r = await upload(root, c, x.file);
    if (r.gone) continue;
    if (r.error) { rest.push({ ...x, tries: (x.tries || 0) + 1, error: r.error }); out.failed.push({ file: x.file, error: r.error }); continue; }
    const url = linkOf(c, r.id);
    const u = assets.uploaded(root, x.file, url, x.home || '');
    if (u && u.ok) { out.done.push({ file: x.file, url }); out.touched.push(...(u.touched || [])); }
    else { rest.push({ ...x, tries: (x.tries || 0) + 1, error: (u && u.error) || 'reference' }); out.failed.push({ file: x.file, error: (u && u.error) || 'reference' }); }
  }
  write(root, rest);
  if (commit && out.done.length && out.touched.length) {
    try { require('./flows').commitChangedFiles(root, [...new Set(out.touched)], 'trinity: ' + require('./i18n').commitMsg(root, 'asset.internal', { n: out.done.length }), false, 'assets'); } catch { /* committed later with the next change */ }
  }
  return out;
}

function isInternal(root, url) {
  const pe = require('./sharing').loadPersonalSettings(root);
  const base = String(pe.platformUrl || '').replace(/\/+$/, '');
  return !!base && new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/api/v1/files/f-[0-9a-f]{12}$').test(String(url || ''));
}

/** The file through the workbench, with the person's key (the browser has none); Range is passed on. */
async function fetchFile(root, url, range = '') {
  if (!isInternal(root, url)) return { status: 404 };
  const pe = require('./sharing').loadPersonalSettings(root);
  try {
    const r = await fetch(url, { headers: { authorization: 'Bearer ' + pe.platformKey, ...(range ? { range } : {}) }, signal: AbortSignal.timeout(10 * 60 * 1000) });
    const headers = {};
    for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition', 'etag']) { const v = r.headers.get(k); if (v) headers[k] = v; }
    return { status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) };
  } catch { return { status: 502 }; }
}

// ── step 4: internal › Projekt › Dateien (the project's store as a list, its share, delete, open) ──
const PID = /^[a-z0-9][a-z0-9-]*$/;
const FID = /^f-[0-9a-f]{12}$/;
const SHARES = ['me', 'team', 'company'];
function pidOf(root, id) {
  if (id && id !== 'local') return String(id);
  const platform = require('./platform');
  return platform.projectId(platform.local(root).repo) || '';
}
// the preview without a server: made-up files, so the tab shows what it will look like
function examples() {
  const at = d => `2026-11-${d}T10:00:00.000Z`;
  const f = (id, name, mime, size, by, d, share) => ({ id: 'f-' + id.padEnd(12, '0'), name, mime, size, sha256: id.padEnd(64, '0'), share, by: { id: by.toLowerCase(), name: by }, at: at(d) });
  // a drawing per picture or video, so the tiles and the large view show something (data: URLs, no request)
  const svg = body => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#f3f0e8"/>${body}</svg>`);
  const page = svg('<rect x="20" y="18" width="280" height="24" rx="5" fill="#1c1b19"/><rect x="20" y="58" width="170" height="14" rx="4" fill="#9a958a"/><rect x="20" y="80" width="130" height="10" rx="4" fill="#c9c4b8"/><rect x="20" y="112" width="84" height="68" rx="8" fill="#b9a8f0"/><rect x="118" y="112" width="84" height="68" rx="8" fill="#9cc3f5"/><rect x="216" y="112" width="84" height="68" rx="8" fill="#9fe0b4"/>');
  const shot = svg('<rect x="24" y="24" width="272" height="152" rx="10" fill="#fff" stroke="#c9c4b8"/><rect x="40" y="44" width="120" height="12" rx="4" fill="#1c1b19"/><rect x="40" y="70" width="240" height="10" rx="4" fill="#e3ded3"/><rect x="40" y="90" width="240" height="10" rx="4" fill="#e3ded3"/><rect x="40" y="120" width="96" height="30" rx="8" fill="#e5484d"/><text x="88" y="140" font-family="sans-serif" font-size="12" fill="#fff" text-anchor="middle">Fehler 502</text>');
  const film = svg('<rect width="320" height="200" fill="#26241f"/><rect x="40" y="40" width="240" height="120" rx="10" fill="#3a372f"/><path d="M146 78 L182 100 L146 122 Z" fill="#f3f0e8"/>');
  const files = [f('a1', 'Startseite-Entwurf.png', 'image/png', 2.4e6, 'Mara', 14, 'team'), f('a5', 'Kasse-Fehler.png', 'image/png', 0.6e6, 'Jonas', 15, 'team'), f('a2', 'Demo-Ablauf.mp4', 'video/mp4', 86e6, 'Jonas', 12, 'team'),
    f('a3', 'Architektur.pdf', 'application/pdf', 1.1e6, 'Mara', 10, 'company'), f('a4', 'Logo-Varianten.fig', 'application/octet-stream', 14e6, 'Selin', '09', 'me')];
  files[0].demo = page; files[1].demo = shot; files[2].demo = film;
  return { files, used: files.reduce((n, x) => n + x.size, 0), limit: 5120 * 1024 * 1024, preview: true };
}
async function list(root, id, { preview = false } = {}) {
  const platform = require('./platform');
  if (!platform.connection(root).url) return examples();
  const pid = pidOf(root, id);
  if (!PID.test(pid)) return preview ? examples() : { error: 'missing' };
  const r = await platform.callAs(root, 'GET', `/projects/${pid}/files`);
  if (r.status === 200 && r.body) return { ...r.body, files: r.body.files.map(x => ({ ...x, link: linkFor(root, x.id) })), project: pid };
  return preview ? examples() : { error: r.status === 0 ? 'unreachable' : r.status === 404 ? 'missing' : 'server' };
}
async function share(root, id, file, to) {
  const pid = pidOf(root, id);
  if (!PID.test(pid) || !FID.test(String(file)) || !SHARES.includes(to)) return { ok: false, error: 'invalid' };
  const r = await require('./platform').callAs(root, 'POST', `/projects/${pid}/files/${file}`, { share: to });
  return r.status === 200 ? { ok: true, file: r.body } : { ok: false, error: (r.body && r.body.error) || 'server' };
}
async function remove(root, id, file) {
  const pid = pidOf(root, id);
  if (!PID.test(pid) || !FID.test(String(file))) return { ok: false, error: 'invalid' };
  const r = await require('./platform').callAs(root, 'DELETE', `/projects/${pid}/files/${file}`);
  return r.status === 204 ? { ok: true } : { ok: false, error: (r.body && r.body.error) || 'server' };
}
/** The address that „Link kopieren“ gives: the company link on the internal (only who may see the file opens it). */
function linkFor(root, file) {
  const pe = require('./sharing').loadPersonalSettings(root);
  const base = String(pe.platformUrl || '').replace(/\/+$/, '');
  return base && FID.test(String(file)) ? `${base}/api/v1/files/${file}` : '';
}

// ── step 5: any AI fetches a file over MCP (trinity_internal project-file) into a cache it can read from ──
const CACHE = '.cache/internal-files';
const CACHE_DAYS = 7;
const FETCH_MAX = 200 * 1024 * 1024;
function sweepCache(root, now = Date.now()) {
  const dir = path.join(root, CACHE);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) { try { const f = path.join(dir, n); if (now - fs.statSync(f).mtimeMs > CACHE_DAYS * 864e5) fs.rmSync(f, { force: true }); } catch { /* next */ } }
}
const safeName = n => String(n || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120);
/**
 * A file of the project's store into <root>/.cache/internal-files/<id>-<name> (kept 7 days): by its company link (as it
 * stands in ASSETS.md) or by its id. Only this internal, only what the person may see (the server decides).
 * → { ok, file (relative path), name, mime, size, link } or { ok: false, error }
 */
async function fetchTo(root, { url = '', file = '' } = {}) {
  const link = url ? String(url) : FID.test(String(file)) ? linkFor(root, file) : '';
  if (!link) return { ok: false, error: FID.test(String(file)) ? 'not-connected' : 'invalid' };
  if (!isInternal(root, link)) return { ok: false, error: 'not-internal' };
  const r = await fetchFile(root, link);
  if (r.status !== 200) return { ok: false, error: r.status === 502 ? 'unreachable' : r.status === 404 ? 'missing' : r.status === 403 ? 'forbidden' : 'status-' + r.status };
  if (r.body.length > FETCH_MAX) return { ok: false, error: 'too-large' };
  const id = link.split('/').pop();
  const cd = String(r.headers['content-disposition'] || '');
  const m = cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="?([^";]+)"?/i);
  let name = '';
  try { name = safeName(m ? decodeURIComponent(m[1]) : ''); } catch { name = safeName(m && m[1]); }
  const mime = String(r.headers['content-type'] || 'application/octet-stream').split(';')[0].trim();
  if (!name) name = id + (Object.entries(MIME).find(([, v]) => v === mime) || [''])[0].replace(/^(?=.)/, '.');
  sweepCache(root);
  const dir = path.join(root, CACHE);
  mkdirp(dir);
  const abs = path.join(dir, `${id}-${name}`);
  fs.writeFileSync(abs, r.body);
  return { ok: true, file: path.relative(root, abs).split(path.sep).join('/'), path: abs, name, mime, size: r.body.length, link };
}

// ── T-8945: files in the chat (server /chat-files, contract 1.45) ──
const CONV = /^(p:[a-z0-9][a-z0-9-]*(#[a-z0-9][a-z0-9-]*)?|d:[A-Za-z0-9_-]{1,80}|t:[^#@~]{1,800})$/;
/** Upload into a conversation's own store (never the project's Dateiablage); conv „p:<project>#<channel>“ | „d:<dm>“ | „t:<topic>“, „p:local…“ is this project. */
async function chatUpload(root, conv, name, mime, buf) {
  const platform = require('./platform');
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  let c = String(conv || '');
  if (c.startsWith('p:local')) { const pid = pidOf(root, 'local'); if (!pid) return { ok: false, error: 'missing' }; c = 'p:' + pid + c.slice('p:local'.length); }
  const n = String(name || '').trim().replace(/[\\/\r\n\0]/g, '_').slice(0, 200);
  if (!CONV.test(c) || !n || !Buffer.isBuffer(buf) || !buf.length) return { ok: false, error: 'invalid' };
  const pe = require('./sharing').loadPersonalSettings(root);
  try {
    const r = await fetch(`${String(pe.platformUrl).replace(/\/+$/, '')}/api/v1/chat-files?conv=${encodeURIComponent(c)}&name=${encodeURIComponent(n)}`, {
      method: 'PUT', headers: { authorization: 'Bearer ' + pe.platformKey, 'content-type': String(mime || mimeOf(n)).split(';')[0] || mimeOf(n), 'x-trinity-workbench': '1' }, body: buf, signal: AbortSignal.timeout(10 * 60 * 1000) });
    let body = null; try { body = await r.json(); } catch { body = null; }
    return r.status === 200 || r.status === 201 ? { ok: true, file: body } : { ok: false, error: (body && body.error) || 'status-' + r.status };
  } catch { return { ok: false, error: 'unreachable' }; }
}
/** A chat file's content through the workbench (the browser has no key); Range is passed on. */
async function chatFetch(root, id, range = '') {
  if (!FID.test(String(id))) return { status: 404 };
  const pe = require('./sharing').loadPersonalSettings(root);
  if (!pe.platformUrl) return { status: 404 };
  try {
    const r = await fetch(`${String(pe.platformUrl).replace(/\/+$/, '')}/api/v1/chat-files/${id}`, { headers: { authorization: 'Bearer ' + pe.platformKey, ...(range ? { range } : {}) }, signal: AbortSignal.timeout(10 * 60 * 1000) });
    if (r.status !== 200 && r.status !== 206) return { status: r.status };
    const headers = {};
    for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition', 'etag']) { const v = r.headers.get(k); if (v) headers[k] = v; }
    return { status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) };
  } catch { return { status: 502 }; }
}
/** „In die Dateiablage“: a project channel's chat file into the project's file store — only by hand. */
async function chatToProject(root, id) {
  if (!FID.test(String(id))) return { ok: false, error: 'invalid' };
  const r = await require('./platform').callAs(root, 'POST', `/chat-files/${id}/to-project`);
  return r.status === 200 || r.status === 201 ? { ok: true, file: r.body, already: r.status === 200 } : { ok: false, error: (r.body && r.body.error) || 'server' };
}

module.exports = { chatUpload, chatFetch, chatToProject, enqueue, status, run, isInternal, fetchFile, mimeOf, queueFile, list, share, remove, linkFor, examples, fetchTo, sweepCache, CACHE };
