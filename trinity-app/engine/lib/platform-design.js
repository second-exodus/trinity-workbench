'use strict';

/**
 * 1.49: the company design (Firmendesign) of trinity-internal. The admin sets it under Einstellungen › Aussehen of the
 * internal; everyone signed in sees the internal in it, and the workbench offers it under „Meine Designs“ with the label
 * „Firma“ (scope company). Their own look in the workbench stays as it is.
 *
 * The server keeps the settings (design.json) and its files (GET/PUT/DELETE /design, GET /design/files/{kind}/{name}).
 * Here they are kept once in .cache/platform/design/<id>/ like a design folder (design.json, fonts/, images/), fetched
 * again only when About.design.hash changes; engine/lib/themes.js lists it from there without asking the server.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const media = require('./design-media');

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const base = root => path.join(root, '.cache', 'platform', 'design');
const lib = () => require('./platform');
const themes = () => require('./themes');
const STATE = 'state.json';

function stateOf(root) {
  try { return JSON.parse(fs.readFileSync(path.join(base(root), STATE), 'utf8')); } catch { return null; }
}

/** The company design as kept here, cleaned like an own design ({ id, scope: 'company', name, … }), or null. No network. */
function read(root) {
  const st = stateOf(root);
  if (!st || !ID.test(String(st.id || ''))) return null;
  try {
    const def = JSON.parse(fs.readFileSync(path.join(base(root), st.id, 'design.json'), 'utf8'));
    const clean = themes().clean({ ...def, name: st.name || def.name });
    return { id: st.id, scope: 'company', ...clean, updated: st.updated || '', hash: st.hash || '' };
  } catch { return null; }
}

/** One file of the company design kept here (for /api/designs/asset/company/<id>/<kind>/<name>). */
function asset(root, id, kind, name) {
  const st = stateOf(root);
  if (!st || st.id !== id || !media.validName(kind, name)) return null;
  const file = media.location(base(root), id, kind, name);
  return file && media.regularFile(file) ? { file, mime: media.mime(name) } : null;
}

function clear(root) { fs.rmSync(base(root), { recursive: true, force: true }); }

/**
 * Bring the copy here up to the server's state: { ok, design: { id, name, hash, updated } | null, changed }.
 * Without a server (or the example data) there is no company design.
 */
async function sync(root) {
  const { url } = lib().connection(root);
  if (!url) { const had = !!stateOf(root); if (had) clear(root); return { ok: true, design: null, changed: had, example: true }; }
  const about = await lib().callAs(root, 'GET', '/about');
  if (about.status !== 200 || !about.body) return { ok: false, error: 'unreachable', design: read(root) && pick(stateOf(root)) };
  const want = about.body.design;
  const st = stateOf(root);
  if (!want || !ID.test(String(want.id || ''))) { if (st) clear(root); return { ok: true, design: null, changed: !!st }; }
  if (st && st.hash === want.hash && read(root)) return { ok: true, design: pick(st), changed: false };
  const r = await lib().callAs(root, 'GET', '/design');
  if (r.status !== 200 || !r.body || !r.body.design) return { ok: false, error: r.status === 404 ? 'missing' : 'server', design: null };
  const d = r.body.design;
  if (!ID.test(String(d.id || ''))) return { ok: false, error: 'server', design: null };
  // build the new folder beside the old one, then swap: a half fetched design never shows
  const tmp = path.join(path.dirname(base(root)), 'design.' + process.pid + '.part');
  fs.rmSync(tmp, { force: true, recursive: true });
  try {
    const pe = require('./sharing').loadPersonalSettings(root);
    for (const f of Array.isArray(d.files) ? d.files : []) {
      const [kind, name] = String(f.path || '').split('/');
      if (!media.validName(kind, name)) continue;
      const res = await fetch(`${url}/api/v1/design/files/${kind}/${name}`, { headers: lib().headers(pe.platformKey), signal: AbortSignal.timeout(120000) });
      if (res.status !== 200) return { ok: false, error: res.status === 401 ? 'sign-in' : 'server', design: null };
      const buf = Buffer.from(await res.arrayBuffer());
      if (crypto.createHash('sha256').update(buf).digest('hex') !== f.hash) return { ok: false, error: 'server', design: null };
      media.write(path.join(tmp, d.id, kind, name), buf);
    }
    fs.mkdirSync(path.join(tmp, d.id), { recursive: true });
    fs.writeFileSync(path.join(tmp, d.id, 'design.json'), JSON.stringify(d.def || {}, null, 2) + '\n');
    const keep = { id: d.id, name: d.name, hash: d.hash, updated: d.updated };
    fs.writeFileSync(path.join(tmp, STATE), JSON.stringify(keep, null, 2) + '\n');
    clear(root);
    fs.renameSync(tmp, base(root));
    return { ok: true, design: keep, changed: true };
  } catch { return { ok: false, error: 'unreachable', design: null }; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const pick = st => st && { id: st.id, name: st.name, hash: st.hash, updated: st.updated };

const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'firma';

/**
 * What goes to the server: { id, name, def, files } from
 * - { from: 'me/<id>' | 'team/<id>' }: an own design with its fonts and pictures,
 * - { template: { type, version, color }, name }: a template card with its colour,
 * - { def, name }: design.json uploaded (only the settings; pictures named in it but not sent are left out).
 */
function build(root, body = {}) {
  if (body.from) {
    const [scope, id] = String(body.from).split('/');
    const d = themes().read(root, id, scope);
    if (!d) return { error: 'missing' };
    const { id: _i, scope: _s, preview: _p, ...def } = d;
    const files = [];
    for (const [kind, names] of [['fonts', [def.font?.display, def.font?.body]], ['images', Object.values(def.images || {})]]) {
      for (const name of new Set(names.filter(n => media.validName(kind, n)))) {
        const file = media.location(themes().dirOf(root, scope), id, kind, name);
        if (!file || !media.regularFile(file)) return { error: 'asset' };
        files.push({ path: kind + '/' + name, mime: media.mime(name), data: fs.readFileSync(file).toString('base64') });
      }
    }
    return { id, name: def.name, def, files };
  }
  if (body.template) {
    const x = body.template, name = String(body.name || '').trim().slice(0, 40);
    const design = themes().design({ type: x.type, version: x.version, color: x.color, changes: {} });
    if (!design || !name) return { error: 'type' };
    return { id: slug(name), name, def: { name, design }, files: [] };
  }
  if (body.def && typeof body.def === 'object') {
    const def = themes().clean(body.def);
    // a JSON copy carries file names only: without the files, the fields would point at nothing
    delete def.images;
    if (def.font) { for (const k of ['display', 'body']) if (media.validName('fonts', def.font[k])) delete def.font[k]; }
    const name = String(body.name || def.name || '').trim().slice(0, 40) || 'Firma';
    return { id: slug(name), name, def: { ...def, name }, files: [] };
  }
  return { error: 'type' };
}

/** Set ({ from } | { template, name } | { def, name }) or remove ({ remove: true }) the company design; admin only on the server. */
async function set(root, body = {}) {
  const pe = require('./sharing').loadPersonalSettings(root);
  if (!pe.platformUrl) return { ok: false, error: 'not-connected' };
  if (body.remove) {
    const r = await lib().callAs(root, 'DELETE', '/design');
    if (r.status !== 204) return { ok: false, error: (r.body && r.body.error) || 'server' };
    await sync(root);
    return { ok: true, design: null };
  }
  const b = build(root, body);
  if (b.error) return { ok: false, error: b.error };
  try {
    const r = await fetch(`${pe.platformUrl}/api/v1/design`, { method: 'PUT', headers: lib().headers(pe.platformKey, { 'content-type': 'application/json' }), body: JSON.stringify(b), signal: AbortSignal.timeout(120000) });
    const res = await r.json().catch(() => ({}));
    if (r.status !== 200) return { ok: false, error: r.status === 413 ? 'big' : res.error || 'server' };
    const s = await sync(root);
    return { ok: true, design: s.design || pick(res.design) };
  } catch { return { ok: false, error: 'unreachable' }; }
}

/** For the page and the AI: the company design (as kept here after a sync) and whether one may set it. */
async function info(root) {
  const s = await sync(root);
  const me = lib().connection(root).person;
  return { ok: s.ok, error: s.error, connected: !!lib().connection(root).url, admin: !!(me && me.role === 'admin'), design: read(root) };
}

module.exports = { read, asset, sync, set, info, build };
