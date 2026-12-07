'use strict';

/**
 * platform-people — trinity-internal › Personen in the workbench (K5, contract 1.11; design
 * entwicklung/design/person-v2.html).
 *
 *   list(root)               { source, people, me, error? } — me: { id, visible, bio } of the person here
 *   person(root, id)         { person } or { error } (missing while the profile is off)
 *   saveProfile(root, body)  { visible?, bio?, trades?, gitAddresses? } → { ok, profile } or { ok: false, error };
 *                            gitAddresses (J): one's git addresses — kept in personal.json, the server gets only their
 *                            hashes (setup-detect emailHash), with which it finds one's projects in their git history
 *   trades(root)             { trades: [{ id, name, people, members? }] } — the Gewerke (D: top level of the topic
 *                            tree), members only for an admin
 *   setTrade(root, id, members)  admin (Einrichtung): who belongs to a Gewerk → { ok, trade } or { ok: false, error }
 *
 *   photoSet(root, body)     1.33: { mime, data (base64) } sets one's profile picture (drawn small in the browser
 *                            beforehand), { remove: true } takes it away → { ok, photo? } or { ok: false, error }
 *   photo(root, id, hash)    1.33: { file, mime } of someone's picture, fetched once by its hash into .cache/platform/media
 *
 * Mein Profil (1.33, design entwicklung/design/internal-zugang-profil.html): saveProfile also takes displayName (one's
 * own name, how one appears) and about ("Über mich"); the fixed handle and the account's name come with me.
 *
 * A profile is off until the person switches it on. Without a server the examples answer (a few people of the
 * made-up company with their profile on); switching needs a server.
 */

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const platform = require('./platform');

const MAIL = /^[^\s@]+@[^\s@]+$/;
const addresses = root => { const a = require('./sharing').loadPersonalSettings(root).gitAddresses; return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; };
const failed = r => (r.status === 0 ? 'unreachable' : r.status === 401 ? 'sign-in' : 'server');

async function list(root) {
  const connected = !!platform.connection(root).url;
  const [r, me] = await Promise.all([
    platform.ask(root, '/people'),
    connected ? platform.callAs(root, 'GET', '/me') : Promise.resolve({ status: 0 }),
  ]);
  if (r.status !== 200 || !r.body) return { source: r.source, people: [], me: null, error: failed(r) };
  let mine = null;
  if (me.status === 200 && me.body) {
    const p = await platform.callAs(root, 'GET', '/me/profile');
    mine = { id: me.body.id, name: me.body.name, ...(p.status === 200 && p.body ? p.body : { visible: false, bio: '' }), gitAddresses: addresses(root) };
  }
  return { source: r.source, people: r.body.people, me: mine };
}

async function person(root, id) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(id))) return { error: 'missing' };
  const r = await platform.ask(root, '/people/' + id);
  if (r.status === 404) return { error: 'missing' };
  return r.status === 200 && r.body ? { source: r.source, person: r.body } : { error: failed(r) };
}

async function saveProfile(root, body = {}) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const out = {};
  if (typeof body.visible === 'boolean') out.visible = body.visible;
  if (typeof body.bio === 'string') out.bio = body.bio.slice(0, 160);
  if (typeof body.displayName === 'string') out.displayName = body.displayName.trim().slice(0, 60);
  if (typeof body.about === 'string') out.about = body.about.slice(0, 2000);
  // D: one's Gewerke (several possible); they count for Zugang und Freigabe also while the profile is off
  if (Array.isArray(body.trades)) out.trades = body.trades.map(String).filter(Boolean).slice(0, 40);
  // J: one's git addresses: here as typed, to the server only as hashes
  let mails = null;
  if (Array.isArray(body.gitAddresses)) {
    mails = [...new Set(body.gitAddresses.map(x => String(x).trim()).filter(Boolean))];
    if (mails.length > 10 || mails.some(m => !MAIL.test(m))) return { ok: false, error: 'git-invalid' };
    const { emailHash } = require('./setup-detect');
    out.gitHashes = [...new Set(mails.map(emailHash))];
  }
  const r = await platform.callAs(root, 'PUT', '/me/profile', out);
  if (r.status === 200 && mails) require('./sharing').storePersonalSettings(root, { gitAddresses: mails });
  return r.status === 200 ? { ok: true, profile: { ...r.body, gitAddresses: addresses(root) } } : { ok: false, error: r.status === 400 ? 'invalid' : failed(r) };
}

async function trades(root) {
  const r = await platform.ask(root, '/trades');
  return r.status === 200 && r.body ? { source: r.source, trades: r.body.trades || [] } : { trades: [], error: failed(r) };
}

async function setTrade(root, id, members) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!/^[^/\?#]{1,80}$/.test(String(id || ''))) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'PUT', '/trades/' + encodeURIComponent(id), { members: (Array.isArray(members) ? members : []).map(String) });
  return r.status === 200 ? { ok: true, trade: r.body } : { ok: false, error: r.status === 403 ? 'not-admin' : r.status === 400 ? 'invalid' : r.status === 404 ? 'missing' : failed(r) };
}

// 1.33: the picture as PNG, JPEG or WebP, at most 1 MB (the browser made it 480 px before)
const PHOTO_MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const PHOTO_MAX = 1024 * 1024;

async function photoSet(root, body = {}) {
  const pe = require('./sharing').loadPersonalSettings(root);
  if (!pe.platformUrl) return { ok: false, error: 'not-connected' };
  if (body.remove) {
    const r = await platform.callAs(root, 'DELETE', '/me/photo');
    return r.status === 204 ? { ok: true } : { ok: false, error: failed(r) };
  }
  const buf = PHOTO_MIME[body.mime] && typeof body.data === 'string' ? Buffer.from(body.data, 'base64') : null;
  if (!buf || !buf.length) return { ok: false, error: 'type' };
  if (buf.length > PHOTO_MAX) return { ok: false, error: 'big' };
  try {
    const r = await fetch(`${pe.platformUrl}/api/v1/me/photo`, { method: 'PUT', headers: platform.headers(pe.platformKey, { 'content-type': body.mime }), body: buf, signal: AbortSignal.timeout(60000) });
    if (r.status === 200) return { ok: true, photo: (await r.json()).photo };
    return { ok: false, error: r.status === 413 ? 'big' : r.status === 400 ? 'type' : r.status === 401 ? 'sign-in' : 'server' };
  } catch { return { ok: false, error: 'unreachable' }; }
}

/** Someone's picture: kept by its hash, so a new picture is a new file and an old one is never shown again. */
async function photo(root, id, hash) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(id)) || !/^[0-9a-f]{64}$/.test(String(hash))) return { error: 'missing' };
  const path = require('node:path');
  const dir = path.join(root, '.cache', 'platform', 'media');
  for (const [mime, ext] of Object.entries(PHOTO_MIME)) { const abs = path.join(dir, hash + ext); if (fs.existsSync(abs)) return { file: abs, mime }; }
  const { url } = platform.connection(root);
  if (!url) return { error: 'missing' };
  const pe = require('./sharing').loadPersonalSettings(root);
  try {
    const r = await fetch(`${url}/api/v1/people/${encodeURIComponent(id)}/photo`, { headers: platform.headers(pe.platformKey), signal: AbortSignal.timeout(60000) });
    if (r.status !== 200) return { error: r.status === 401 ? 'sign-in' : r.status === 404 ? 'missing' : 'server' };
    const mime = String(r.headers.get('content-type') || '').split(';')[0].trim();
    const buf = Buffer.from(await r.arrayBuffer());
    if (!PHOTO_MIME[mime] || require('node:crypto').createHash('sha256').update(buf).digest('hex') !== hash) return { error: 'server' };
    mkdirp(dir);
    const abs = path.join(dir, hash + PHOTO_MIME[mime]), tmp = abs + '.' + process.pid + '.part';
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, abs);
    platform.trimMedia(root, abs);
    return { file: abs, mime };
  } catch { return { error: 'unreachable' }; }
}

module.exports = { list, person, saveProfile, trades, setTrade, photoSet, photo };
