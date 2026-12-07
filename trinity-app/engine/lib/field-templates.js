'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const { paths } = require('./paths.js');
const flows = require('./flows.js');

/**
 * Templates of fields, in groups — the same for modules (Einstellungen › Module) and for the
 * project's documents (Einstellungen › Projekt). One file per template: <folder>/<id>.json;
 * <folder> defaults to <brain>/templates/<defaultFolder> and can be moved in the project config
 * (trinity-memory/project/config.json → "folders": { "<key>": … }).
 *
 *   { "name": "Standard", "description": "…", "standard": true,
 *     "groups": [ { "name": "Grundlage", "fields": [
 *       { "id": "status", "name": "Status", "kind": "choice", "values": ["geplant", "aktiv"] },
 *       { "id": "owners", "name": "Verantwortlich", "kind": "list", "columns": ["Name", "Rolle", "Link"] } ] } ] }
 *
 * Kinds: text, section, choice (values), list (columns; optional: the columns a table may leave out while they are
 * empty, e.g. "Quelle" in Entscheidungen), paths, modules, file (file name).
 * A field keeps its id when it is renamed, so documents keep their values. after: "<field id>" puts a field right
 * behind that one in the document's text (an own field "after Technik"); without it fields keep the template's order.
 * after is a field's place in the text only — the page still shows it in its group.
 * Until a project saves its first template, the built-in standard one is offered.
 */

const KINDS = ['text', 'section', 'choice', 'list', 'paths', 'modules', 'file'];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RESERVED = ['name', 'description', 'template', 'local', 'rules', 'docs', 'conventions'];
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** A field id from its name, unique among `taken`. */
function fieldId(name, taken) {
  let base = flows.toTaskSlug(name).slice(0, 40);
  if (RESERVED.includes(base)) base += '-feld';
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

/** One field, well-formed; `taken` collects the ids in use. */
function cleanField(x, taken) {
  const name = line(x?.name).slice(0, 80) || 'Feld';
  const kind = KINDS.includes(x?.kind) ? x.kind : 'section';
  let id = String(x?.id || '');
  if (!ID.test(id) || RESERVED.includes(id) || taken.has(id)) id = fieldId(name, taken);
  taken.add(id);
  const out = { id, name, kind };
  const list = (a, max) => [...new Set((Array.isArray(a) ? a : []).map(v => line(v).slice(0, max)).filter(Boolean))];
  if (kind === 'choice') out.values = list(x?.values, 60);
  if (kind === 'list') {
    out.columns = list(x?.columns, 40); if (!out.columns.length) out.columns = ['Name'];
    // columns a document may leave out: not written while no row has a value there (lib/field-doc.js)
    const opt = list(x?.optional, 40).filter(c => out.columns.includes(c));
    if (opt.length) out.optional = opt;
  }
  if (kind === 'file') out.file = line(x?.file).replace(/[\\/:*?"<>|]/g, '').slice(0, 80) || 'note.md';
  const hint = line(x?.hint).slice(0, 120);
  if (hint) out.hint = hint;
  // where it stands in the text: right after this field (lib/field-doc.js); without it in the template's order, own
  // fields at the end
  const after = String(x?.after || '');
  if (ID.test(after) && after !== id) out.after = after;
  return out;
}

function clean(t) {
  const taken = new Set();
  return {
    id: String(t?.id || ''),
    name: line(t?.name).slice(0, 80) || 'Vorlage',
    description: line(t?.description).slice(0, 300),
    standard: !!t?.standard,
    ...(t?.numbered ? { numbered: true } : {}),   // documents with it get a running number (0001-…)
    groups: (Array.isArray(t?.groups) ? t.groups : []).map(g => ({
      name: line(g?.name).slice(0, 80) || 'Gruppe',
      fields: (Array.isArray(g?.fields) ? g.fields : []).map(x => cleanField(x, taken)),
    })),
  };
}

const fieldsOf = t => t.groups.flatMap(g => g.fields);

/**
 * A store of templates.
 *   key           the project config key under "folders" that moves the folder
 *   defaultFolder the folder name below <brain>/templates
 *   standard      the built-in template offered until the project saves its own
 *   label         for commit messages ("Modul-Vorlage")
 *   extras        more built-in templates, offered next to the standard one until a file of the same id exists
 *   i18n          key prefix of its texts in setup/i18n/<lang>.json (lib/builtins.js): the built-ins follow the work language
 */
function store({ key, defaultFolder, standard, label, extras = [], i18n = 'tpl.' }) {
  const defaultDir = root => path.join(paths(root).templatesDir, defaultFolder);
  // the built-in ones in the work language (English as written, the others from setup/i18n)
  const builtin = root => { const B = require('./builtins'), lang = B.langOf(root); return { standard: B.template(standard, lang, i18n + standard.id), extras: extras.map(t => B.template(t, lang, i18n + t.id)) }; };

  function dir(root) {
    const set = ((readJson(paths(root).projectConfigFile) || {}).folders || {})[key];
    return typeof set === 'string' && set.trim() ? path.resolve(root, set.trim()) : defaultDir(root);
  }

  // folders the templates were left in when the folder moved („Liegen lassen“): still read, never written to
  const readKey = key + 'Read';
  function keptDirs(root) {
    const set = ((readJson(paths(root).projectConfigFile) || {}).folders || {})[readKey];
    return (Array.isArray(set) ? set : []).filter(x => typeof x === 'string' && x.trim()).map(x => path.resolve(root, x.trim()));
  }
  const filesIn = d => { try { return fs.readdirSync(d).filter(f => /\.json$/i.test(f) && ID.test(f.slice(0, -5))); } catch { return []; } };

  function list(root) {
    const out = filesIn(dir(root)).map(f => { const j = readJson(path.join(dir(root), f)); return j ? clean({ ...j, id: f.slice(0, -5) }) : null; }).filter(Boolean);
    for (const d of keptDirs(root)) {
      if (path.resolve(d) === path.resolve(dir(root))) continue;
      for (const f of filesIn(d)) {
        if (out.some(x => x.id === f.slice(0, -5))) continue;
        const j = readJson(path.join(d, f));
        if (j) out.push({ ...clean({ ...j, id: f.slice(0, -5) }), kept: path.relative(root, d).split(path.sep).join('/') });
      }
    }
    // the built-in ones stay on offer as long as the project has no file of their id
    const bi = builtin(root);
    const builtIns = [bi.standard, ...bi.extras].map(t => ({ ...clean(t), builtIn: true })).filter(b => !out.some(x => x.id === b.id));
    const all = [...out, ...builtIns];
    const std = out.find(t => t.standard) || builtIns.find(t => t.id === standard.id) || out[0] || all[0];
    for (const t of all) t.standard = t === std;
    return all.sort((a, b) => (b.standard - a.standard) || a.name.localeCompare(b.name));
  }

  /** The template with this id, else the standard one. */
  function get(root, id) {
    const all = list(root);
    return all.find(t => t.id === id) || all.find(t => t.standard) || all[0];
  }

  function save(root, input, { commit = false, was = null } = {}) {
    const t = clean(input);
    const id = was || t.id || flows.toTaskSlug(t.name).slice(0, 40);
    if (!ID.test(id)) return { ok: false, error: 'id' };
    const touched = [];
    mkdirp(dir(root));
    // the first template a project saves: the standard one is written too, so it stays
    if (list(root).every(x => x.builtIn) && id !== standard.id) {
      const f = path.join(dir(root), standard.id + '.json');
      const { id: _s, ...std } = clean(builtin(root).standard);
      fs.writeFileSync(f, JSON.stringify(std, null, 2) + '\n', 'utf8');
      touched.push(f);
    }
    const all = list(root).filter(x => !x.builtIn);
    if (!was && list(root).some(x => x.id === id)) return { ok: false, error: 'exists' };
    // only one standard: setting it here takes it from the others
    if (t.standard) for (const x of all) if (x.id !== id && x.standard) {
      const f = path.join(dir(root), x.id + '.json');
      const { id: _, builtIn, ...rest } = { ...x, standard: false };
      fs.writeFileSync(f, JSON.stringify(rest, null, 2) + '\n', 'utf8');
      touched.push(f);
    }
    if (!t.standard && !all.some(x => x.id !== id && x.standard)) t.standard = true;   // there is always one
    const file = path.join(dir(root), id + '.json');
    const { id: _, ...body } = t;
    fs.writeFileSync(file, JSON.stringify(body, null, 2) + '\n', 'utf8');
    touched.push(file);
    // a template left in an old folder moves into the current one when it is saved
    for (const d of keptDirs(root)) { const old = path.join(d, id + '.json'); if (path.resolve(old) !== path.resolve(file) && fs.existsSync(old)) { fs.unlinkSync(old); touched.push(old); } }
    const r = flows.saved(root, commit, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'tpl.' + key, { name: t.name }), false);
    return { ok: true, template: get(root, id), committed: !!r.committed, error: r.error || null };
  }

  /** The template files a move to `rel` would concern (the ones in the current folder), or an error. */
  function plan(root, rel) {
    const want = String(rel || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    const to = want ? path.resolve(root, want) : defaultDir(root);
    const back = path.relative(root, to);
    if (!back || back.startsWith('..') || path.isAbsolute(back)) return { ok: false, error: 'outside' };
    if (path.resolve(to) === path.resolve(dir(root))) return { ok: false, error: 'same' };
    return { ok: true, names: filesIn(dir(root)).map(f => f.slice(0, -5)) };
  }

  /**
   * Another folder for the templates (inside the project); the project config remembers it.
   * move true (Mitnehmen): the files go along. move false (Liegen lassen): they stay and are still read from there.
   */
  function setDir(root, rel, { commit = false, move = true } = {}) {
    const want = String(rel || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    const to = want ? path.resolve(root, want) : defaultDir(root);
    const back = path.relative(root, to);
    if (!back || back.startsWith('..') || path.isAbsolute(back)) return { ok: false, error: 'outside' };
    const from = dir(root);
    const touched = [];
    const keep = !move && path.resolve(from) !== path.resolve(to) && filesIn(from).length > 0;
    if (move && path.resolve(from) !== path.resolve(to)) {
      let files = [];
      try { files = fs.readdirSync(from).filter(f => /\.json$/i.test(f)); } catch { /* nothing saved yet */ }
      if (files.some(f => fs.existsSync(path.join(to, f)))) return { ok: false, error: 'exists' };
      mkdirp(to);
      for (const f of files) { fs.renameSync(path.join(from, f), path.join(to, f)); touched.push(path.join(from, f), path.join(to, f)); }
      try { if (!fs.readdirSync(from).length) fs.rmdirSync(from); } catch { /* keep */ }
    }
    const cfgFile = paths(root).projectConfigFile;
    const cfg = readJson(cfgFile) || {};
    const folders = { ...(cfg.folders || {}) };
    if (path.resolve(to) === path.resolve(defaultDir(root))) delete folders[key];
    else folders[key] = back.split(path.sep).join('/');
    const kept = new Set(Array.isArray(folders[readKey]) ? folders[readKey] : []);
    if (keep) kept.add(path.relative(root, from).split(path.sep).join('/'));
    kept.delete(back.split(path.sep).join('/'));   // the folder written to is read anyway
    if (kept.size) folders[readKey] = [...kept]; else delete folders[readKey];
    if (Object.keys(folders).length) cfg.folders = folders; else delete cfg.folders;
    mkdirp(path.dirname(cfgFile));
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    touched.push(cfgFile);
    const r = flows.saved(root, commit, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'tpl.dir.' + key), false);
    return { ok: true, dir: back.split(path.sep).join('/'), committed: !!r.committed, error: r.error || null };
  }

  return { dir, plan, setDir, list, get, save, clean, fieldsOf, KINDS, STANDARD: standard };
}

module.exports = { store, clean, fieldsOf, KINDS, RESERVED };
