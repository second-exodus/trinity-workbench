'use strict';
const fs = require('node:fs');
const path = require('node:path');
const platform = require('./platform');
const S = require('./storage-location');
const { writeIfChanged } = require('./write-if-changed');
const valid = id => typeof id === 'string' && /^internal:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
const fail = error => ({ ok: false, error });
const slug = s => require('./kinds').taskTypeSlug(String(s)) || 'seite';
const cacheFile = root => path.join(S.localDir(root), 'internal-cache', 'pages.json');
function cache(root) { try { return JSON.parse(fs.readFileSync(cacheFile(root), 'utf8')); } catch { return { pages: {}, entries: {} }; } }
function store(root, c) { writeIfChanged(cacheFile(root), JSON.stringify(c, null, 2) + '\n'); }
function project(root) { return platform.projectId(platform.localBrief(root).repo); }
function ready(root) { return !!(platform.connection(root).url && project(root)); }
async function call(root, method, suffix = '', body) {
  if (!ready(root)) return { status: 0, body: { error: 'offline' } };
  try { return await platform.callAs(root, method, `/projects/${project(root)}/pages${suffix}`, body); }
  catch { return { status: 0, body: null }; }
}
function result(r) { return r.status >= 200 && r.status < 300 ? { ok: true, ...r.body } : { ...r.body, ok: false, error: !r.status || r.status >= 500 ? 'offline' : r.body?.error || 'server' }; }
function remember(root, page) { const c = cache(root); c.pages[page.id] = { ...c.pages[page.id], ...page }; store(root, c); }
async function pages(root) {
  const r = await call(root, 'GET');
  if (r.status !== 200) return { pages: Object.values(cache(root).pages), offline: true };
  const c = cache(root), next = {};
  for (const p of r.body.pages) next[p.id] = { ...c.pages[p.id], ...p };
  c.pages = next;
  for (const id of Object.keys(c.entries)) if (!next[id]) delete c.entries[id];
  store(root, c);
  return { pages: r.body.pages, offline: false };
}
async function tree(root) {
  const r = await pages(root), map = new Map();
  for (const p of r.pages) map.set(p.id, { ...p, id: 'internal:' + p.id, path: p.id, where: 'internal', offline: r.offline, children: [] });
  const out = [];
  for (const p of map.values()) {
    let at = p.parent, seen = new Set([p.id.slice(9)]);
    while (at && map.has(at) && !seen.has(at)) { seen.add(at); at = map.get(at).parent; }
    if (at && seen.has(at)) continue;
    if (p.parent && map.has(p.parent)) map.get(p.parent).children.push(p); else out.push(p);
  }
  const sort = nodes => { nodes.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.title.localeCompare(b.title)); nodes.forEach(p => sort(p.children)); return nodes; };
  return sort(out);
}
async function entries(root, id) {
  if (!valid(id)) return fail('id');
  const key = id.slice(9), r = await call(root, 'GET', `/${key}/entries`);
  if (r.status === 200) { if (r.body.entries.some(e => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(e.id))) return fail('eid'); const c = cache(root); c.entries[key] = r.body.entries; store(root, c); return { ok: true, ...r.body, offline: false }; }
  const rows = cache(root).entries[key];
  return (!r.status || r.status >= 500) && rows ? { ok: true, entries: rows, offline: true } : result(r);
}
async function read(root, id) {
  if (!valid(id)) return fail('id');
  const key = id.slice(9), r = await call(root, 'GET', '/' + key);
  let p, offline = false;
  if (r.status === 200) { p = r.body; remember(root, p); await pages(root); if (p.kind === 'datenbank') await entries(root, id); }
  else if (!r.status || r.status >= 500) { p = cache(root).pages[key]; offline = true; if (!p || typeof p.body !== 'string') return fail('offline'); }
  else return result(r);
  const c = cache(root), crumbs = [], seen = new Set(); let at = key;
  while (at && !seen.has(at)) { seen.add(at); const x = c.pages[at]; if (!x) break; crumbs.unshift({ id: 'internal:' + at, title: x.title }); at = x.parent; }
  return { ...p, ok: true, id, where: 'internal', path: key, file: id, offline, crumbs, children: Object.values(c.pages).filter(x => x.parent === key).map(x => ({ id: 'internal:' + x.id, title: x.title })) };
}
async function destination(root, input = {}) {
  if (typeof input.title !== 'string' || !input.title.trim()) return fail('title');
  if (!ready(root)) return fail('offline');
  if (input.parent) { const p = await read(root, input.parent); if (!p.ok) return p; if (p.offline) return fail('offline'); }
  const r = await pages(root); if (r.offline) return fail('offline');
  const taken = new Set(r.pages.map(p => p.id)), stem = slug(input.title); let key = stem, n = 2;
  while (taken.has(key)) key = stem + '-' + n++;
  return { ok: true, id: 'internal:' + key, title: input.title.trim(), where: 'internal', parent: input.parent ? input.parent.slice(9) : null };
}
async function create(root, input = {}) {
  const p = await destination(root, input); if (!p.ok) return p;
  const body = { title: p.title, parent: p.parent, kind: input.kind || 'seite', body: input.body || '', ...(input.schema ? { schema: input.schema } : {}) };
  const r = await call(root, 'PUT', '/' + p.id.slice(9), body), out = result(r);
  if (out.ok) remember(root, r.body);
  return { ...out, ...(out.ok ? { id: p.id } : {}) };
}
async function save(root, id, input = {}) {
  if (!valid(id)) return fail('id');
  if (input.title !== undefined && (typeof input.title !== 'string' || !input.title.trim())) return fail('title');
  if (input.body !== undefined && typeof input.body !== 'string') return fail('body');
  const before = await read(root, id); if (!before.ok) return before; if (before.offline) return fail('offline');
  const person = platform.connection(root).person;
  if (input.body !== undefined && before.editor && before.editor.id !== person?.id) return { ...fail('editing'), editor: before.editor };
  const body = { title: input.title ?? before.title, version: input.version ?? before.version };
  for (const k of ['body', 'schema', 'kind', 'order']) if (input[k] !== undefined) body[k] = input[k];
  // The server owns lock identity and expiry; it rejects another editor's body atomically.
  const r = await call(root, 'PUT', '/' + id.slice(9), body), out = result(r);
  if (out.ok) remember(root, r.body);
  return { ...out, ...(out.ok ? { id } : {}) };
}
async function view(root, id, { editing = false } = {}) {
  if (!valid(id)) return fail('id');
  return result(await call(root, 'POST', '/' + id.slice(9) + '/view', { editing: !!editing }));
}
async function remove(root, id) {
  if (!valid(id)) return fail('id');
  const r = result(await call(root, 'DELETE', '/' + id.slice(9)));
  if (r.ok) { const c = cache(root), gone = new Set([id.slice(9)]); let n;
    do { n = gone.size; for (const p of Object.values(c.pages)) if (gone.has(p.parent)) gone.add(p.id); } while (n !== gone.size);
    for (const k of gone) { delete c.pages[k]; delete c.entries[k]; } store(root, c); r.removed = gone.size;
  }
  return r;
}
async function schema(root, id) { const p = await read(root, id); return !p.ok ? p : p.kind !== 'datenbank' ? fail('kind') : { ...require('./databases').validateSchema(p.schema), offline: p.offline, version: p.version }; }
async function setSchema(root, id, input) { const current = await schema(root, id); if (!current.ok) return current; const s = require('./databases').validateSchema(input); return s.ok ? save(root, id, { schema: { fields: s.fields, views: s.views }, version: input.version ?? current.version }) : s; }
async function entry(root, id, eid) { if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(eid || '')) return fail('eid'); const r = await entries(root, id); if (!r.ok) return r; const e = r.entries.find(e => e.id === eid); return e ? { ok: true, ...e, offline: r.offline, file: id + '#' + eid } : fail('missing'); }
async function entryId(root, id, title) {
  if (typeof title !== 'string' || !title.trim()) return fail('title');
  const r = await entries(root, id); if (!r.ok) return r;
  let eid = slug(title), n = 2; while (r.entries.some(e => e.id === eid)) eid = slug(title) + '-' + n++;
  return { ok: true, eid };
}
async function planEntry(root, id, eid, input = {}) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(eid || '')) return fail('eid');
  const s = await schema(root, id); if (!s.ok) return s;
  if (s.offline) return fail('offline');
  if (input.title !== undefined && (typeof input.title !== 'string' || !input.title.trim())) return fail('title');
  if (input.body !== undefined && typeof input.body !== 'string') return fail('body');
  if (input.fields !== undefined && (!input.fields || typeof input.fields !== 'object' || Array.isArray(input.fields))) return fail('fields');
  const fields = {}, K = require('./kinds');
  for (const [key, value] of Object.entries(input.fields || {})) { const f = s.fields.find(f => f.id === key); if (!f) return { ...fail('field'), field: key }; if (K.valueProblem(f, value)) return { ...fail('value'), field: key }; fields[key] = value == null ? '' : K.toValue(f, value); }
  return { ok: true, body: { ...(input.title !== undefined ? { title: input.title.trim() } : {}), ...(input.body !== undefined ? { body: input.body } : {}), ...(input.version !== undefined ? { version: input.version } : {}), fields } };
}
async function putEntry(root, id, eid, input) { const p = await planEntry(root, id, eid, input); if (!p.ok) return p; const r = result(await call(root, 'PUT', `/${id.slice(9)}/entries/${eid}`, p.body)); if (r.ok) await entries(root, id); return r; }
async function add(root, id, input = {}) { const r = await entryId(root, id, input.title); return r.ok ? { ...await putEntry(root, id, r.eid, input), eid: r.eid } : r; }
async function update(root, id, eid, input = {}) { const r = await entry(root, id, eid); return r.ok ? putEntry(root, id, eid, input) : r; }
async function removeEntry(root, id, eid) { if (!valid(id) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(eid || '')) return fail('eid'); const r = result(await call(root, 'DELETE', `/${id.slice(9)}/entries/${eid}`)); if (r.ok) await entries(root, id); return r; }
async function reorder(root, ids) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !valid(id))) return fail('order');
  const ps = await Promise.all(ids.map(id => read(root, id))); const bad = ps.find(p => !p.ok); if (bad) return bad;
  if (ps.some(p => p.parent !== ps[0].parent)) return fail('siblings');
  for (let i = 0; i < ids.length; i++) { const r = await save(root, ids[i], { order: i, version: ps[i].version }); if (!r.ok) return r; }
  return { ok: true };
}
async function addImportedEntry(root, id, e) { return result(await call(root, 'PUT', `/${id.slice(9)}/entries/${e.id}`, { title: e.title, body: e.body, fields: e.fields })); }
async function toDatabase(root, id) { const p = await read(root, id); return !p.ok ? p : p.kind === 'datenbank' ? { ok: true, committed: false } : save(root, id, { kind: 'datenbank', schema: require('./databases').defaults(), version: p.version }); }
module.exports = { toDatabase, addImportedEntry, valid, ready, project, tree, read, create, destination, save, view, remove, schema, setSchema, entries, entry, entryId, planEntry, add, update, removeEntry, reorder, cacheFile };
