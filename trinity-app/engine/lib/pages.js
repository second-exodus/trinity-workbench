"use strict";

const fs = require('node:fs');
const path = require('node:path');
const S = require('./storage-location');
const internal = () => require('./pages-internal');
const isInternal = id => typeof id === 'string' && id.startsWith('internal:');
const { paths } = require('./paths.js');
const { writeIfChanged } = require('./write-if-changed');
const slash = p => p.split(path.sep).join(path.posix.sep);
const fail = error => ({ ok: false, error });
const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'seite';
const base = (root, where) => S.directory(root, 'pages', where === 'git' ? paths(root).memoryDir : S.localDir(root));

/** Validate before resolving; never follow a link out of the page tree. */
function locate(root, id) {
  if (typeof id !== 'string' || !/^(git|local|internal):[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(id)) return fail('id');
  const [where, rel] = id.split(':');
  if (where === 'internal') return fail('internal-later');
  const dir = base(root, where);
  let at = dir;
  for (const part of ['', ...rel.split('/')]) {
    if (part) at = path.join(at, part);
    if (fs.existsSync(at) && fs.lstatSync(at).isSymbolicLink()) return fail('id');
  }
  const { migrate, stat } = require('./storage-names');
  for (const [old, name] of [['seite.md', 'page.md'], ['felder.json', 'fields.json']]) {
    migrate(root, path.join(at, old), path.join(at, name));
    if (stat(path.join(at, name))?.isSymbolicLink()) return fail('id');
  }
  const entriesDir = S.directory(root, 'entries', at);
  return { ok: true, id, where, path: rel, dir: at, entriesDir, file: path.join(at, 'page.md') };
}
function parse(text) {
  text = text.replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  const front = m ? m[1] : '';
  const value = key => { const v = new RegExp('^' + key + ':\\s*(.*)$', 'm').exec(front)?.[1] || ''; try { return JSON.parse(v); } catch { return v.replace(/^'(.*)'$/, '$1').replace(/''/g, "'"); } };
  const n = Number(value('order'));
  return { front, kind: value('kind') === 'datenbank' ? 'datenbank' : 'seite', title: String(value('title')), order: /^order:/m.test(front) && Number.isFinite(n) ? n : null, body: m ? text.slice(m[0].length) : text };
}
function render(before, input) {
  let front = before.front;
  for (const key of ['title', 'order', 'kind']) if (input[key] !== undefined) {
    const line = key + ': ' + JSON.stringify(input[key]);
    const re = new RegExp('^' + key + ':.*$', 'm');
    front = re.test(front) ? front.replace(re, () => line) : (front ? front + '\n' : '') + line;
  }
  return '---\n' + front + '\n---\n' + (input.body === undefined ? before.body : input.body);
}
const display = (root, p) => p.where === 'git' ? slash(path.relative(root, p.file)) : S.displayPath(p.file);
function scan(root, where, parent = '') {
  const dir = parent ? locate(root, where + ':' + parent).dir : base(root, where);
  if (!dir || !fs.existsSync(dir) || fs.lstatSync(dir).isSymbolicLink()) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { encoding: 'utf8', withFileTypes: true })) {
    if (e.isDirectory() === false) continue;
    const rel = parent ? parent + '/' + e.name : e.name, p = locate(root, where + ':' + rel);
    if (!p.ok || !fs.existsSync(p.file) || !fs.statSync(p.file).isFile()) continue;
    const data = parse(fs.readFileSync(p.file, 'utf8'));
    out.push({ id: p.id, where, path: rel, title: data.title, kind: data.kind, order: data.order, children: scan(root, where, rel) });
  }
  return sort(out);
}
const sort = a => a.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
function tree(root) { const nodes = [...scan(root, 'git'), ...scan(root, 'local')]; return internal().ready(root) || fs.existsSync(internal().cacheFile(root)) ? internal().tree(root).then(more => sort([...nodes, ...more])) : sort(nodes); }
function read(root, id) {
  if (isInternal(id)) return internal().read(root, id);
  const p = locate(root, id);
  if (!p.ok) return p;
  if (!fs.existsSync(p.file)) return fail('missing');
  const data = parse(fs.readFileSync(p.file, 'utf8'));
  const crumbs = p.path.split('/').map((_, i, parts) => {
    const cid = p.where + ':' + parts.slice(0, i + 1).join('/'), cp = locate(root, cid);
    return { id: cid, title: fs.existsSync(cp.file) ? parse(fs.readFileSync(cp.file, 'utf8')).title : parts[i] };
  });
  return { ok: true, id, where: p.where, path: p.path, title: data.title, kind: data.kind, order: data.order, body: data.body, file: display(root, p), children: scan(root, p.where, p.path).map(({ id, title }) => ({ id, title })), crumbs };
}
function unique(root, where, parent, title) {
  const stem = slug(title); let name = stem, n = 2;
  const dir = parent ? locate(root, parent).dir : base(root, where);
  while (fs.existsSync(path.join(dir, name))) name = stem + '-' + n++;
  return where + ':' + (parent ? parent.split(':')[1] + '/' : '') + name;
}
function commit(root, where, files, key, name) {
  if (where !== 'git') return { committed: false };
  const r = require('./flows').commitChangedFiles(root, files, 'trinity: ' + require('./i18n').commitMsg(root, 'seite.' + key, { name }), false);
  return { committed: !!r.committed, ...(r.error ? { commitError: r.error } : {}) };
}
function destination(root, { parent = '', title, where } = {}) {
  if (isInternal(parent) || (!parent && (where ?? S.where(root, 'pages')) === 'internal')) return internal().destination(root, { parent, title, where });
  if (typeof title !== 'string' || !title.trim()) return fail('title');
  if (parent) { const p = read(root, parent); if (!p.ok) return p; where = p.where; }
  else where = where === undefined ? S.where(root, 'pages') : where;
  const check = S.validate('pages', where, root); if (!check.ok) return check;
  const id = unique(root, where, parent, title.trim()), p = locate(root, id);
  return p.ok ? { ...p, title: title.trim() } : p;
}
function create(root, input = {}) {
  if (isInternal(input.parent) || (!input.parent && (input.where ?? S.where(root, 'pages')) === 'internal')) return internal().create(root, input);
  const p = destination(root, input); if (!p.ok) return p;
  writeIfChanged(p.file, render({ front: '', body: '' }, { title: p.title }));
  return { ok: true, id: p.id, ...commit(root, p.where, [p.file], 'new', p.title) };
}
function update(root, id, input) {
  const r = read(root, id); if (!r.ok) return r;
  if (input.title !== undefined && (typeof input.title !== 'string' || !input.title.trim())) return fail('title');
  if (input.body !== undefined && typeof input.body !== 'string') return fail('body');
  const p = locate(root, id), before = parse(fs.readFileSync(p.file, 'utf8'));
  const changed = writeIfChanged(p.file, render(before, input));
  return { ok: true, ...(changed ? commit(root, p.where, [p.file], 'save', input.title ?? r.title) : { committed: false }) };
}
function save(root, id, input = {}) { return isInternal(id) ? internal().save(root, id, input) : update(root, id, { title: input.title, body: input.body }); }
function order(root, id, n) {
  if (isInternal(id)) return typeof n === 'number' && Number.isFinite(n) ? internal().save(root, id, { order: n }) : Promise.resolve(fail('order'));
  return typeof n === 'number' && Number.isFinite(n) ? update(root, id, { order: n }) : fail('order'); }
/** Drag and drop in the sidebar: the siblings in their new order, written as order 0, 1, 2 … in one commit. */
function reorder(root, ids) {
  if (Array.isArray(ids) && ids.some(isInternal)) return internal().reorder(root, ids);
  if (!Array.isArray(ids) || !ids.length) return fail('order');
  const ps = ids.map(id => locate(root, id));
  const bad = ps.find(p => !p.ok); if (bad) return bad;
  const parentOf = p => p.where + ':' + p.path.split('/').slice(0, -1).join('/');
  if (ps.some(p => parentOf(p) !== parentOf(ps[0])) || new Set(ids).size !== ids.length) return fail('siblings');
  if (ps.some(p => !fs.existsSync(p.file))) return fail('missing');
  const files = [];
  ps.forEach((p, i) => { if (writeIfChanged(p.file, render(parse(fs.readFileSync(p.file, 'utf8')), { order: i }))) files.push(p.file); });
  return { ok: true, ...(files.length ? commit(root, ps[0].where, files, 'order', read(root, ids[0]).title) : { committed: false }) };
}
function remove(root, id) {
  if (isInternal(id)) return internal().remove(root, id);
  const r = read(root, id); if (!r.ok) return r;
  const p = locate(root, id), count = nodes => nodes.reduce((n, x) => n + 1 + count(x.children), 0);
  const removed = 1 + count(scan(root, p.where, p.path));
  fs.rmSync(p.dir, { recursive: true });
  return { ok: true, removed, ...commit(root, p.where, [p.dir], 'remove', r.title) };
}
function moveTarget(root, id, to) {
  if (isInternal(id) || to === 'internal') return require('./pages-internal-move').target(root, id, to);
  const r = read(root, id); if (!r.ok) return r;
  if (r.path.includes('/')) return fail('top-only');
  const check = S.validate('pages', to, root); if (!check.ok) return check;
  return { ok: true, id: to === r.where ? id : unique(root, to, '', r.path) };
}
function move(root, id, to) {
  if (isInternal(id) || to === 'internal') return require('./pages-internal-move').move(root, id, to);
  const target = moveTarget(root, id, to); if (!target.ok) return target;
  if (target.id === id) return { ok: true, id, committed: false };
  const from = locate(root, id), dest = locate(root, target.id), r = read(root, id);
  fs.mkdirSync(path.dirname(dest.dir), { recursive: true });
  fs.cpSync(from.dir, dest.dir, { recursive: true, errorOnExist: true, force: false });
  fs.rmSync(from.dir, { recursive: true });
  return { ok: true, id: target.id, ...commit(root, 'git', [from.where === 'git' ? from.dir : dest.dir], 'move', r.title) };
}
const view = (root, id, input) => internal().view(root, id, input);
const localTree = root => sort([...scan(root, 'git'), ...scan(root, 'local')]);
module.exports = { localTree, view, tree, read, create, save, remove, move, order, reorder, destination, moveTarget, locate, render, parse, display };
