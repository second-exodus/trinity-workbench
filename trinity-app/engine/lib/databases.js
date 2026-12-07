'use strict';
const fs = require('node:fs');
const path = require('node:path');
const P = require('./pages');
const K = require('./kinds');
const S = require('./storage-location');
const internal = () => require('./pages-internal');
const isInternal = id => typeof id === 'string' && id.startsWith('internal:');
const { writeIfChanged } = require('./write-if-changed');
const fail = error => ({ ok: false, error });
const slug = s => typeof s === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const defaults = () => ({ fields: [{ id: 'status', name: 'Status', type: 'choice', values: ['Offen', 'In Arbeit', 'Erledigt'] }, { id: 'datum', name: 'Datum', type: 'date' }], views: [{ id: 'tabelle', name: 'Tabelle', type: 'table' }, { id: 'brett', name: 'Brett', type: 'board', group: 'status' }, { id: 'liste', name: 'Liste', type: 'list' }] });
function locate(root, id, eid) {
  const p = P.locate(root, id); if (!p.ok) return p;
  if (!fs.existsSync(p.file)) return fail('missing');
  if (P.parse(fs.readFileSync(p.file, 'utf8')).kind !== 'datenbank') return fail('kind');
  for (const f of [path.join(p.dir, 'fields.json'), p.entriesDir]) if (fs.existsSync(f) && fs.lstatSync(f).isSymbolicLink()) return fail('id');
  if (eid !== undefined) {
    if (!slug(eid)) return fail('eid');
    p.file = path.join(p.entriesDir, eid + '.md');
    if (fs.existsSync(p.file) && fs.lstatSync(p.file).isSymbolicLink()) return fail('eid');
  }
  return p;
}
function commit(root, p, files, key, name) {
  if (p.where !== 'git') return { committed: false };
  const r = require('./flows').commitChangedFiles(root, files, 'trinity: ' + require('./i18n').commitMsg(root, 'db.' + key, { name }), false);
  return { committed: !!r.committed, ...(r.error ? { commitError: r.error } : {}) };
}
function validateSchema(input) {
  if (!object(input) || !Array.isArray(input.fields) || !Array.isArray(input.views)) return fail('schema');
  const fields = [], views = [], ids = new Set();
  for (const f of input.fields) {
    if (!object(f) || !slug(f.id) || f.id === 'title' || ids.has(f.id)) return fail('field-id');
    if (!K.TYPES.includes(f.type)) return fail('type');
    if (typeof f.name !== 'string' || !f.name.trim() || (f.required !== undefined && typeof f.required !== 'boolean')) return fail('field');
    if (f.values !== undefined && !K.WITH_VALUES.includes(f.type)) return fail('values');
    ids.add(f.id);
    fields.push({ id: f.id, name: f.name.trim(), type: f.type, ...(K.WITH_VALUES.includes(f.type) ? { values: K.cleanField(f).values } : {}), ...(f.required !== undefined ? { required: f.required } : {}) });
  }
  const seen = new Set();
  for (const v of input.views) {
    if (!object(v) || !slug(v.id) || seen.has(v.id) || typeof v.name !== 'string' || !v.name.trim() || !['table', 'board', 'list'].includes(v.type)) return fail('view');
    if (v.group !== undefined && !fields.some(f => f.id === v.group && f.type === 'choice')) return fail('group');
    if (v.sort !== undefined && (!object(v.sort) || !ids.has(v.sort.field) || !['asc', 'desc'].includes(v.sort.dir))) return fail('sort');
    if (v.hide !== undefined && (!Array.isArray(v.hide) || v.hide.some(id => !ids.has(id)))) return fail('hide');
    seen.add(v.id); views.push({ id: v.id, name: v.name.trim(), type: v.type, ...(v.group !== undefined ? { group: v.group } : {}), ...(v.sort !== undefined ? { sort: { field: v.sort.field, dir: v.sort.dir } } : {}), ...(v.hide !== undefined ? { hide: [...new Set(v.hide)] } : {}) });
  }
  return { ok: true, fields, views };
}
function schema(root, id) {
  if (isInternal(id)) return internal().schema(root, id);
  const p = locate(root, id); if (!p.ok) return p;
  try { return validateSchema(JSON.parse(fs.readFileSync(path.join(p.dir, 'fields.json'), 'utf8'))); } catch { return fail('schema'); }
}
function setSchema(root, id, input) {
  if (isInternal(id)) return internal().setSchema(root, id, input);
  const p = locate(root, id); if (!p.ok) return p;
  const r = validateSchema(input); if (!r.ok) return r;
  const file = path.join(p.dir, 'fields.json');
  const changed = writeIfChanged(file, JSON.stringify({ fields: r.fields, views: r.views }, null, 2) + '\n');
  return { ok: true, ...(changed ? commit(root, p, [file], 'schema', P.read(root, id).title) : { committed: false }) };
}
function destination(root, input = {}) { return P.destination(root, { ...input, where: input.where === undefined ? S.where(root, 'databases') : input.where }); }
function create(root, input = {}) {
  if (isInternal(input.parent) || (!input.parent && (input.where ?? S.where(root, 'databases')) === 'internal')) return internal().create(root, { ...input, kind: 'datenbank', schema: defaults() });
  const p = destination(root, input); if (!p.ok) return p;
  const file = path.join(p.dir, 'fields.json');
  writeIfChanged(p.file, P.render({ front: '', body: '' }, { title: p.title, kind: 'datenbank' }));
  writeIfChanged(file, JSON.stringify(defaults(), null, 2) + '\n');
  return { ok: true, id: p.id, ...commit(root, p, [p.file, file], 'new', p.title) };
}
function toDatabase(root, id) {
  if (isInternal(id)) return internal().toDatabase(root, id);
  const p = P.locate(root, id); if (!p.ok) return p;
  const r = P.read(root, id); if (!r.ok) return r;
  if (r.kind === 'datenbank') return { ok: true, committed: false };
  for (const f of [path.join(p.dir, 'fields.json'), p.entriesDir]) if (fs.existsSync(f)) return fail('exists');
  const file = path.join(p.dir, 'fields.json');
  writeIfChanged(p.file, P.render(P.parse(fs.readFileSync(p.file, 'utf8')), { kind: 'datenbank' }));
  writeIfChanged(file, JSON.stringify(defaults(), null, 2) + '\n');
  return { ok: true, ...commit(root, p, [p.file, file], 'new', r.title) };
}
function parse(text) {
  const p = P.parse(text), values = Object.create(null);
  for (const line of p.front.split('\n')) { const m = /^([a-z0-9-]+):[ \t]*(.*)$/.exec(line); if (m && m[1] !== 'title') values[m[1]] = m[2]; }
  return { ...p, values };
}
function entry(root, id, eid) {
  if (isInternal(id)) return internal().entry(root, id, eid);
  if (!slug(eid)) return fail('eid');
  const p = locate(root, id, eid); if (!p.ok) return p;
  if (!fs.existsSync(p.file)) return fail('missing');
  const s = schema(root, id); if (!s.ok) return s;
  const data = parse(fs.readFileSync(p.file, 'utf8'));
  return { ok: true, id: eid, title: data.title, fields: Object.fromEntries(s.fields.filter(f => Object.hasOwn(data.values, f.id)).map(f => [f.id, data.values[f.id]])), body: data.body, file: P.display(root, p) };
}
function entries(root, id) {
  if (isInternal(id)) return internal().entries(root, id);
  const p = locate(root, id); if (!p.ok) return p;
  const s = schema(root, id); if (!s.ok) return s;
  const dir = p.entriesDir, rows = [];
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!f.isFile() || !f.name.endsWith('.md') || !slug(f.name.slice(0, -3))) continue;
    const r = entry(root, id, f.name.slice(0, -3)); if (!r.ok) return r;
    rows.push({ id: r.id, title: r.title, fields: r.fields, updated: fs.statSync(path.join(dir, f.name)).mtime.toISOString() });
  }
  return { ok: true, entries: rows.sort((a, b) => a.id.localeCompare(b.id)) };
}
/** Shared by writes and read-only MCP plans. Unknown stored fields remain untouched. */
function planEntry(root, id, eid, input = {}) {
  if (isInternal(id)) return internal().planEntry(root, id, eid, input);
  if (!slug(eid)) return fail('eid');
  const p = locate(root, id, eid); if (!p.ok) return p;
  const s = schema(root, id); if (!s.ok) return s;
  if (!object(input)) return fail('input');
  const exists = fs.existsSync(p.file);
  if (input.title !== undefined && (typeof input.title !== 'string' || !input.title.trim())) return fail('title');
  if (!exists && input.title === undefined) return fail('title');
  if (input.body !== undefined && typeof input.body !== 'string') return fail('body');
  if (input.fields !== undefined && !object(input.fields)) return fail('fields');
  const before = exists ? parse(fs.readFileSync(p.file, 'utf8')) : { front: '', body: '', values: {} };
  let front = before.front;
  for (const [key, raw] of Object.entries(input.fields || {})) {
    const f = s.fields.find(f => f.id === key); if (!f) return { ...fail('field'), field: key };
    if (K.valueProblem(f, raw)) return { ...fail('value'), field: key };
    const empty = raw == null || raw === '' || (Array.isArray(raw) && !raw.length);
    const value = empty ? '' : K.toValue(f, raw), re = new RegExp('^' + key + ':.*$', 'm');
    front = front.split('\n').filter(line => !re.test(line)).join('\n');
    if (value) front += (front ? '\n' : '') + key + ': ' + value;
  }
  const text = P.render({ front, body: before.body }, { title: input.title === undefined ? undefined : input.title.trim(), body: input.body });
  return { ok: true, p, text };
}
function update(root, id, eid, input = {}) {
  if (isInternal(id)) return internal().update(root, id, eid, input);
  if (!slug(eid)) return fail('eid');
  const p = locate(root, id, eid); if (!p.ok) return p;
  if (!fs.existsSync(p.file)) return fail('missing');
  return saveEntry(root, id, eid, input, 'save');
}
function saveEntry(root, id, eid, input, key) {
  const r = planEntry(root, id, eid, input); if (!r.ok) return r;
  const changed = writeIfChanged(r.p.file, r.text);
  return { ok: true, ...(changed ? commit(root, r.p, [r.p.file], key, input.title || eid) : { committed: false }) };
}
function entryId(root, id, title) {
  if (isInternal(id)) return internal().entryId(root, id, title);
  const p = locate(root, id); if (!p.ok) return p;
  if (typeof title !== 'string' || !title.trim()) return fail('title');
  const stem = K.taskTypeSlug(title) || 'eintrag'; let eid = stem, n = 2;
  while (fs.existsSync(path.join(p.entriesDir, eid + '.md'))) eid = stem + '-' + n++;
  return { ok: true, eid };
}
function add(root, id, input = {}) {
  if (isInternal(id)) return internal().add(root, id, input);
  const r = entryId(root, id, input.title); if (!r.ok) return r;
  return { ...saveEntry(root, id, r.eid, input, 'add'), eid: r.eid };
}
function remove(root, id, eid) {
  if (isInternal(id)) return internal().removeEntry(root, id, eid);
  if (!slug(eid)) return fail('eid');
  const p = locate(root, id, eid); if (!p.ok) return p;
  if (!fs.existsSync(p.file)) return fail('missing');
  fs.unlinkSync(p.file);
  return { ok: true, ...commit(root, p, [p.file], 'remove', eid) };
}
module.exports = { parse, create, schema, setSchema, entries, entry, add, update, remove, toDatabase, validateSchema, destination, defaults, locate, planEntry, entryId };
