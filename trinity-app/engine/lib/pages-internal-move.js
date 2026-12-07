'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const P = require('./pages');
const I = require('./pages-internal');
const S = require('./storage-location');
const { paths } = require('./paths.js');
const fail = error => ({ ok: false, error });
const link = (root, slug) => path.join(require('./storage-location').directory(root, 'pages', paths(root).memoryDir), slug + '.link.json');
async function target(root, id, to) {
  const r = await P.read(root, id); if (!r.ok) return r;
  if (r.parent || r.path.includes('/')) return fail('top-only');
  const c = S.validate('pages', to, root); if (!c.ok) return c;
  if (r.offline) return fail('offline');
  if (r.where === to) return { ok: true, id };
  if (to === 'internal') return I.destination(root, { title: r.path });
  return P.destination(root, { title: r.path, where: to });
}
function commit(root, files, title) {
  return require('./runs').commitAlone(root, files, 'trinity: ' + require('./i18n').commitMsg(root, 'seite.move', { name: title }));
}
async function snapshot(root, id) {
  const p = await P.read(root, id); if (!p.ok || p.offline) throw p.ok ? fail('offline') : p;
  const out = { page: p, children: [] };
  if (p.kind === 'datenbank') {
    const D = require('./databases'), s = await D.schema(root, id), e = await D.entries(root, id);
    if (!s.ok || !e.ok || e.offline) throw !s.ok ? s : !e.ok ? e : fail('offline');
    out.schema = { fields: s.fields, views: s.views }; out.entries = [];
    for (const row of e.entries) { const r = await D.entry(root, id, row.id); if (!r.ok) throw r;
      if (p.where !== 'internal') r.fields = D.parse(fs.readFileSync(D.locate(root, id, row.id).file, 'utf8')).values;
      out.entries.push(r); }
  }
  for (const c of p.children) out.children.push(await snapshot(root, c.id));
  return out;
}
async function upload(root, snap, parent, chosen) {
  const p = snap.page;
  let id = chosen;
  if (!id) { const dest = await I.destination(root, { title: p.path.split('/').pop(), parent }); if (!dest.ok) throw dest; id = dest.id; }
  const platform = require('./platform');
  const r = await platform.callAs(root, 'PUT', `/projects/${I.project(root)}/pages/${id.slice(9)}`, { title: p.title, body: p.body, kind: p.kind, ...(p.order != null ? { order: p.order } : {}), parent: parent ? parent.slice(9) : null, ...(snap.schema ? { schema: snap.schema } : {}) });
  if (r.status < 200 || r.status >= 300) throw { ...r.body, ok: false, error: !r.status ? 'offline' : r.body?.error || 'server' };
  for (const e of snap.entries || []) {
    const r = await I.addImportedEntry(root, id, e); if (!r.ok) throw r;
  }
  for (const c of snap.children) await upload(root, c, id);
  return id;
}
function download(root, snap, dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const p = snap.page;
  fs.writeFileSync(path.join(dir, 'page.md'), P.render({ front: '', body: '' }, { title: p.title, body: p.body, kind: p.kind, ...(p.order != null ? { order: p.order } : {}) }));
  if (snap.schema) fs.writeFileSync(path.join(dir, 'fields.json'), JSON.stringify(snap.schema, null, 2) + '\n');
  const entriesDir = S.directory(root, 'entries', dir);
  for (const e of snap.entries || []) {
    fs.mkdirSync(entriesDir, { recursive: true });
    const front = Object.entries(e.fields).map(([k, v]) => k + ': ' + v).join('\n');
    fs.writeFileSync(path.join(entriesDir, e.id + '.md'), P.render({ front, body: e.body }, { title: e.title }));
  }
  for (const c of snap.children) download(root, c, path.join(dir, c.page.path.split('/').pop()));
}
async function move(root, id, to) {
  const dest = await target(root, id, to); if (!dest.ok) return dest;
  if (dest.id === id) return { ok: true, id, committed: false };
  let temp, restore;
  try {
    const snap = await snapshot(root, id);
    if (to === 'internal') {
      await upload(root, snap, '', dest.id);
      const source = P.locate(root, id), pointer = link(root, source.path);
      temp = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-page-move-'));
      fs.cpSync(source.dir, path.join(temp, 'source'), { recursive: true });
      const oldPointer = fs.existsSync(pointer) ? fs.readFileSync(pointer) : null;
      restore = () => {
        fs.cpSync(path.join(temp, 'source'), source.dir, { recursive: true });
        if (source.where === 'git') { if (oldPointer) fs.writeFileSync(pointer, oldPointer); else fs.rmSync(pointer, { force: true }); }
      };
      fs.rmSync(source.dir, { recursive: true });
      let c = { committed: false };
      if (source.where === 'git') {
        fs.writeFileSync(pointer, JSON.stringify({ internal: dest.id.slice(9), title: snap.page.title }, null, 2) + '\n');
        c = commit(root, [source.dir, pointer], snap.page.title);
        if (c.error) { restore(); restore = null; return fail(c.error); }
      }
      restore = null;
      return { ok: true, id: dest.id, committed: !!c.committed };
    }
    const local = P.locate(root, dest.id);
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-page-move-'));
    download(root, snap, path.join(temp, 'download'));
    fs.mkdirSync(path.dirname(local.dir), { recursive: true });
    fs.cpSync(path.join(temp, 'download'), local.dir, { recursive: true, force: false, errorOnExist: true });
    // A pointer may retain its original slug even when the destination slug had a collision.
    const base = path.dirname(link(root, 'x')), pointers = [];
    if (fs.existsSync(base)) for (const name of fs.readdirSync(base).filter(n => n.endsWith('.link.json'))) {
      const file = path.join(base, name); let text; try { text = fs.readFileSync(file, 'utf8'); if (JSON.parse(text).internal === id.slice(9)) pointers.push({ file, text }); } catch { /* unrelated file */ }
    }
    restore = () => { for (const p of pointers) fs.writeFileSync(p.file, p.text); };
    for (const p of pointers) fs.unlinkSync(p.file);
    let c = { committed: false };
    if (to === 'git' || pointers.length) c = commit(root, [...(to === 'git' ? [local.dir] : []), ...pointers.map(p => p.file)], snap.page.title);
    if (c.error) { restore(); restore = null; return fail(c.error); }
    restore = null;
    const removed = await I.remove(root, id); if (!removed.ok) return { ...removed, id: dest.id, committed: !!c.committed };
    return { ok: true, id: dest.id, committed: !!c.committed };
  } catch (e) { if (restore) restore(); return e?.ok === false ? e : fail(e.code || 'server'); }
  finally { if (temp) fs.rmSync(temp, { recursive: true, force: true }); }
}
module.exports = { target, move };
