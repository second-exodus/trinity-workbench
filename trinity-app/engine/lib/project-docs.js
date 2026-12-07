'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const paths = require('./paths').paths;
const flows = require('./flows.js');
const templates = require('./doc-templates');
const { doc } = require('./field-doc');

/**
 * Memory › Projekt: the documents that explain the project. On top the project description
 * (a document made of fields, template "Pitch" by default), below any other file — architecture,
 * the README, docs/onboarding.md … Which documents, in which order and whether the AI reads them
 * is kept in the project config (trinity-memory/project/config.json → "docs"):
 *
 *   "docs": [ { "id": "description", "name": "Projektbeschreibung", "path": "trinity-memory/docs/project/PROJECT.md", "ai": true },
 *             { "id": "readme", "name": "README", "path": "README.md", "ai": true } ]
 *
 * New documents go to trinity-memory/docs/project/ (config "folders.projectDocs" moves it). A document whose
 * file has a template in its head is shown with fields; any other file as it is ("Datei").
 * A file outside the project-docs folder counts as linked.
 *
 * The project description is the one place for the project's sentence: the setup writes its
 * name and sentence into PROJECT.md (title and first field), the setup, the platform and the
 * overview read it from there. An older project still has the sentence in its config
 * ("projectDescription") and maybe a product.md: until PROJECT.md is saved, the description is
 * put together from them; saving takes both away.
 *
 * The AI is told about every document it should read: a part of the instruction files
 * (CLAUDE.md …) lists their paths.
 */

const { fieldsFor, parse, render, has } = doc(templates);
const ALLOWED = /\.(md|markdown|txt)$/i;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BEGIN = '<!-- trinity:project-docs (verwaltet von Trinity, nicht von Hand ändern) -->';
const END = '<!-- /trinity:project-docs -->';

const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const cfgFile = root => paths(root).projectConfigFile;
const rel = (root, f) => slash(path.relative(root, f));

/** The project config, written back with the line ends it had (a CRLF file stays CRLF, so the diff is only the change). */
function writeConfig(root, cfg) {
  const file = cfgFile(root);
  let eol = '\n';
  try { if (fs.readFileSync(file, 'utf8').includes('\r\n')) eol = '\r\n'; } catch { /* a new file */ }
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, (JSON.stringify(cfg, null, 2) + '\n').split('\n').join(eol), 'utf8');
}

/** Where new project documents go: <memory>/docs/project/ (Memory › Dokumentation › Projekt) unless the config says otherwise. */
function dir(root) {
  const set = (readJson(cfgFile(root)).folders || {}).projectDocs;
  return typeof set === 'string' && set.trim() ? path.resolve(root, set.trim()) : path.join(paths(root).memoryDir, 'docs', 'project');
}

/**
 * A path inside the project, with a type Trinity shows; null when it is not. The project is the
 * start folder: with Trinity in its own folder the README above is "../README.md".
 */
function safeRel(root, want) {
  const w = slash(String(want || '').trim()).replace(/^\.\//, '');
  if (!w) return null;
  const abs = path.resolve(root, w);
  const inHost = path.relative(paths(root).host, abs);
  if (!inHost || inHost.startsWith('..') || path.isAbsolute(inHost)) return null;
  return slash(path.relative(root, abs));
}

/** The architecture doc is system-design.md; projects from before keep their architecture.md. */
const ARCH = 'system-design.md', LEGACY_ARCH = 'architecture.md';
function archFile(folder) {
  const legacy = path.join(folder, LEGACY_ARCH);
  return !fs.existsSync(path.join(folder, ARCH)) && fs.existsSync(legacy) ? legacy : path.join(folder, ARCH);
}

/** The documents of the Projekt tab, in order. Without an entry in the config: the defaults. */
function entries(root) {
  const cfg = readJson(cfgFile(root));
  if (Array.isArray(cfg.docs) && cfg.docs.some(d => d && d.id === 'description')) {
    const seen = new Set();
    const out = cfg.docs.filter(d => d && ID.test(String(d.id)) && typeof d.path === 'string' && !seen.has(d.id) && seen.add(d.id))
      .map(d => ({ id: d.id, name: line(d.name) || d.id, path: slash(d.path), ai: d.ai !== false }));
    return [...out.filter(d => d.id === 'description'), ...out.filter(d => d.id !== 'description')];
  }
  // the defaults: the description, the architecture (where it already lies), the README if there is one
  const old = cfg.files || {};
  const p = paths(root);
  const legacyArch = typeof old.architecture === 'string' && old.architecture.trim() ? old.architecture.trim() : rel(root, path.join(p.projectDir, LEGACY_ARCH));
  const arch = fs.existsSync(path.resolve(root, legacyArch)) ? legacyArch : rel(root, archFile(dir(root)));
  const legacyDesc = typeof old.description === 'string' && old.description.trim() && path.resolve(root, old.description) !== path.resolve(cfgFile(root)) ? old.description.trim() : '';
  const out = [
    { id: 'description', name: 'Projektbeschreibung', path: legacyDesc || rel(root, path.join(dir(root), 'PROJECT.md')), ai: true },
    { id: 'architecture', name: 'Architektur', path: arch, ai: true },
  ];
  const readme = path.join(p.host, 'README.md');
  if (fs.existsSync(readme)) out.push({ id: 'readme', name: 'README', path: rel(root, readme), ai: true });
  return out;
}

function saveEntries(root, list) {
  const cfg = readJson(cfgFile(root));
  cfg.docs = list.map(d => ({ id: d.id, name: d.name, path: d.path, ai: !!d.ai }));
  delete cfg.files;   // the older "files" pointers live on in "docs"
  writeConfig(root, cfg);
}

/** The old product.md: where it lies, and its text without the placeholder lines. */
function product(root) {
  const set = (readJson(cfgFile(root)).files || {}).product;
  const f = path.resolve(root, typeof set === 'string' && set.trim() ? set.trim() : path.join(paths(root).projectDir, 'product.md'));
  const raw = read(f);
  if (raw === null) return null;
  const text = raw.split(/\r?\n/).filter(l => !/^#\s/.test(l) && !/^>/.test(l) && !/^##\s+(Overview|Modules|Überblick|Module)\s*$/i.test(l) && !/^[-*]\s*$/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { file: f, text };
}

/** The description before PROJECT.md exists: the setup's sentence and the old product text. */
function draftDescription(root) {
  const cfg = readJson(cfgFile(root));
  const t = templates.get(root, '');
  const fields = templates.fieldsOf(t);
  const first = fields.find(x => x.kind === 'text' || x.kind === 'section');
  const long = fields.find(x => x.id === 'about') || fields.find(x => x.kind === 'section' && x !== first);
  const values = {};
  if (first && line(cfg.projectDescription)) values[first.id] = line(cfg.projectDescription);
  const pr = product(root);
  if (long && pr && pr.text) values[long.id] = pr.text;
  return { name: line(cfg.projectName) || path.basename(root), description: '', template: t.id, local: [], rules: [], values, extra: '' };
}

/** Does this text carry fields (a template in its head)? */
const isDoc = raw => /^---\r?\n[\s\S]*?^template:/m.test(String(raw || ''));

/**
 * What a reader really gets from a plain document: its lines without front matter, comments, headings, quotes, empty
 * list stubs ("- Frontend:"), table lines without text and placeholders ({{name}}, TODO, …). A template — Trinity's
 * (setup/project-docs/<lang>/) or the older placeholder of init-project.js — is only headings and comments: '' here,
 * so it counts as empty, however long it is; one real sentence anywhere counts as filled.
 */
function realText(raw) {
  const lines = String(raw || '').replace(/^---\r?\n[\s\S]*?\r?\n---/, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\{\{[^}\n]*\}\}/g, '')
    .split(/\r?\n/).map(l => l.trim());
  // a table counts with its rows only when one of them holds text; its head alone is a template's ("| Begriff | Bedeutung |")
  const isRow = l => /^\|.*\|$/.test(l), isSep = l => /^\|[\s:|-]*\|$/.test(l), blank = l => !l.replace(/[|\s]/g, '');
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i])) continue;
    let j = i; while (j < lines.length && isRow(lines[j])) j++;
    const rows = lines.slice(i, j), sep = rows.findIndex(isSep);
    if (rows.slice(sep >= 0 ? sep + 1 : 0).every(blank)) for (let k = i; k < j; k++) lines[k] = '';
    i = j;
  }
  return lines
    .filter(l => l && !/^#/.test(l) && !/^>/.test(l) && !/^[-*]\s*([^:]+:)?\s*$/.test(l) && !/^(---|```.*|~~~.*)$/.test(l)
      && !/^\|[\s:|-]*\|?$/.test(l) && !/^[-*]?\s*(todo|tbd|tbc|n\/a|\.\.\.|…)\.?$/i.test(l))
    .join(' ').replace(/\s+/g, ' ').trim();
}

/** One sentence for the list: the first line with content (comments do not count, also over several lines). */
function sentence(raw) {
  const first = String(raw || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).map(l => l.trim())
    .filter(l => l && !/^#/.test(l) && !/^>/.test(l) && !/^[-*]\s*([^:]+:)?\s*$/.test(l) && !/^---$/.test(l) && !/^<!--/.test(l))[0] || '';
  const s = first.replace(/^[-*]\s+/, '').replace(/\*\*/g, '').replace(/`/g, '');
  return s.length > 160 ? s.slice(0, 150).replace(/\s+\S*$/, '') + ' …' : s;
}

/** The start of a text for a card: lines with content, without headings and markup; the card cuts it to a few lines. */
function excerpt(raw, max = 600) {
  const t = String(raw || '').replace(/^---\r?\n[\s\S]*?\r?\n---/, '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).map(l => l.trim())
    .filter(l => l && !/^#/.test(l) && !/^>/.test(l) && !/^[-*]\s*([^:]+:)?\s*$/.test(l) && !/^(---|\|[-:| ]+\|)$/.test(l) && !/^```/.test(l))
    .map(l => l.replace(/^[-*]\s+/, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')).join(' ');
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + ' …' : t;
}

/** The first filled field after the first group: what a card shows below the glance. */
function longOf(root, data) {
  const { template } = fieldsFor(root, data);
  const f = template.groups.slice(1).flatMap(g => g.fields).find(x => ['section', 'text'].includes(x.kind) && has(data.values[x.id]));
  return f ? { name: f.name, text: excerpt(data.values[f.id]) } : null;
}

/** "Auf einen Blick": the first group of a document's template, with what is filled in. */
function glance(root, data) {
  const { template, fields } = fieldsFor(root, data);
  const g = template.groups[0];
  if (!g) return [];
  return g.fields.map(x => ({ id: x.id, name: x.name, kind: x.kind, value: has(data.values[x.id]) ? String(data.values[x.id]) : '' }));
}

function entry(root, e) {
  const abs = path.resolve(root, e.path);
  const raw = read(abs);
  const exists = raw !== null;
  const linked = !(abs + path.sep).startsWith(dir(root) + path.sep);
  const base = { ...e, abs: slash(abs), exists, linked };
  if (e.id === 'description' && !exists) {
    const data = draftDescription(root);
    const g = glance(root, data);
    return { ...base, kind: 'doc', template: data.template, draft: true, fromProduct: !!(product(root) || {}).text, title: data.name, text: (g[0] && g[0].value) || '', empty: !g.some(x => x.value), glance: g, long: longOf(root, data) };
  }
  if (isDoc(raw)) {
    const data = parse(root, raw);
    const g = glance(root, data);
    const text = (g[0] && g[0].value) || line(data.description) || sentence(raw.replace(/^---[\s\S]*?\n---/, ''));
    return { ...base, kind: 'doc', template: fieldsFor(root, data).template.id, title: data.name, text, empty: !text, glance: g, long: longOf(root, data) };
  }
  // empty = nothing a reader gets (a template, headings only), measured over the whole text, not its first line
  const empty = !realText(raw);
  return { ...base, kind: 'file', text: empty ? '' : sentence(raw), excerpt: empty ? '' : excerpt(raw), empty };
}

function list(root) {
  return entries(root).map(e => entry(root, e));
}

/**
 * How a file is named for a person (design projekt-dokumente.html B): its title (first heading, else the file name)
 * and the folder as one sees it in the repository — from the start folder, so never „../“; '' is the project's top.
 */
function describe(root, r) {
  const abs = path.resolve(root, r);
  const raw = read(abs) || '';
  const title = ((/^#\s+(.+)$/m.exec(raw) || [])[1] || '').replace(/[*_`]/g, '').trim();
  const where = slash(path.relative(paths(root).host, path.dirname(abs)));
  return { title: title || path.basename(r).replace(ALLOWED, ''), where: where === '.' ? '' : where, name: path.basename(r) };
}
const describeAll = (root, list) => Object.fromEntries(list.map(r => [r, describe(root, r)]));
/** Trinity's own index files of the Dokumentation (DOCS.md of a type, AREA.md of a folder) are not documents to put on the tab. */
const ownIndex = (root, f) => /^(DOCS|AREA)\.md$/i.test(path.basename(f)) && !path.relative(paths(root).memoryDir, f).startsWith('..');

/** Files one could put on the tab: text files at the top of the project and in docs/, not on it yet. */
function candidates(root) {
  const on = new Set(entries(root).map(d => path.resolve(root, d.path)));
  const out = [];
  const walk = (d, depth) => {
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (it.name.startsWith('.') || it.name === 'node_modules') continue;
      const f = path.join(d, it.name);
      if (it.isFile() && ALLOWED.test(it.name) && !on.has(f) && !ownIndex(root, f)) out.push(rel(root, f));
      else if (it.isDirectory() && depth > 0) walk(f, depth - 1);
    }
  };
  const host = paths(root).host;
  walk(host, 0);
  walk(path.join(host, 'docs'), 2);
  walk(path.join(paths(root).memoryDir, 'docs'), 2);
  return [...new Set(out)].sort((a, b) => (a.includes('/') - b.includes('/')) || a.localeCompare(b)).slice(0, 30);
}

/**
 * „+ Dokument hinzufügen“ › Suche (design projekt-dokumente.html B): every text file of the project whose path holds
 * all words of q, not on the tab yet. Hidden folders, node_modules and Trinity's own program are left out; the walk
 * stops after SCAN files so a big repository answers quickly.
 */
const SCAN = 20000;
function findFiles(root, q, limit = 60) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { files: [], info: {}, more: false };
  const on = new Set(entries(root).map(d => path.resolve(root, d.path)));
  const app = paths(root).appDir ? path.resolve(paths(root).appDir) : null;
  const out = [];
  let seen = 0, more = false;
  const walk = (d, depth) => {
    if (seen > SCAN || depth > 8) { more = true; return; }
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (it.name.startsWith('.') || it.name === 'node_modules') continue;
      const f = path.join(d, it.name);
      if (it.isDirectory()) { if (f !== app) walk(f, depth + 1); continue; }
      if (++seen > SCAN) { more = true; return; }
      if (!it.isFile() || !ALLOWED.test(it.name) || on.has(f) || ownIndex(root, f)) continue;
      const r = rel(root, f);
      if (words.every(w => r.toLowerCase().includes(w))) out.push(r);
      else if (words.every(w => (r + ' ' + describe(root, r).title).toLowerCase().includes(w))) out.push(r);
    }
  };
  walk(paths(root).host, 0);
  out.sort((a, b) => (a.split('/').length - b.split('/').length) || a.localeCompare(b));
  const files = out.slice(0, limit);
  return { files, info: describeAll(root, files), more: more || out.length > limit };
}

/** What the page „Neues Dokument“ shows for a path as it is typed: is it there, its text, its title. */
function peek(root, want) {
  const r = safeRel(root, want);
  if (r === null) return { ok: false, error: 'outside' };
  if (!ALLOWED.test(r)) return { ok: true, path: r, exists: false, type: false };
  const abs = path.resolve(root, r);
  const on = entries(root).find(d => path.resolve(root, d.path) === abs);
  const text = read(abs);
  return { ok: true, path: r, exists: text !== null, type: true, text: text || '', title: text ? describe(root, r).title : '', onTab: on ? on.id : '' };
}

function history(root, r) {
  try {
    const out = execFileSync('git', ['log', '-n', '12', '--date=short', '--format=%ad\t%an\t%s', '--', r],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).filter(Boolean).map(l => { const [date, who, what] = l.split('\t'); return { date, who, what }; });
  } catch { return []; }
}

/** One document in full: its text, and — when it has fields — what it holds. */
function one(root, id) {
  const e = entries(root).find(x => x.id === id);
  if (!e) return { ok: false, error: 'missing' };
  const en = entry(root, e);
  let raw = read(path.resolve(root, e.path));
  let data = null;
  if (en.kind === 'doc') {
    data = raw === null ? draftDescription(root) : parse(root, raw);
    if (raw === null) raw = render(root, data);
    const { local } = fieldsFor(root, data);
    data = { ...data, local };
  }
  return { ok: true, ...en, raw: raw || '', data, history: history(root, e.path) };
}

/** Untracked or tracked: take a file away (staged, so the commit carries it). */
function remove(root, f) {
  try { execFileSync('git', ['rm', '-q', '--', rel(root, f)], { cwd: root, stdio: 'ignore' }); } catch { /* not in git */ }
  try { fs.unlinkSync(f); } catch { /* gone */ }
}

/**
 * Off the Projekt tab, or with its file (file: true). The Projektbeschreibung stays: the page, setup and the AI's
 * instructions start from it, so there is no deleting it (error: 'required').
 */
function removeEntry(root, id, { file = false, commit = false } = {}) {
  const e = entries(root).find(x => x.id === id);
  if (!e) return { ok: false, error: 'missing' };
  if (id === 'description') return { ok: false, error: 'required' };
  saveEntries(root, entries(root).filter(x => x.id !== id));
  const touched = [cfgFile(root)];
  const abs = path.resolve(root, e.path);
  if (file && fs.existsSync(abs)) { remove(root, abs); touched.push(abs); }
  touched.push(...syncInstructions(root));
  const key = file ? 'projectdoc.deleted' : 'projectdoc.removed';
  const r = flows.saved(root, commit, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, key, { name: e.name }), false);
  return { ok: true, committed: !!r.committed, error: r.error || null };
}

/** An older project's sentence in the config goes once PROJECT.md holds it. */
function dropConfigSentence(root) {
  const cfg = readJson(cfgFile(root));
  if (!('projectDescription' in cfg)) return false;
  delete cfg.projectDescription;
  writeConfig(root, cfg);
  return true;
}

/** The project's sentence and title, from the description (the setup, the platform and the overview read them here). */
function projectSentence(root) {
  const d = list(root).find(x => x.id === 'description');
  return d ? d.text : '';
}

/** Save a document's text. The description: written as PROJECT.md; the old product.md goes. also: more files for the commit. */
function save(root, id, raw, { commit = false, also = [] } = {}) {
  const e = entries(root).find(x => x.id === id);
  if (!e) return { ok: false, error: 'missing' };
  const file = path.resolve(root, e.path);
  const text = String(raw ?? '').replace(/\r\n/g, '\n');
  const touched = [file, ...also];
  let out = text, tooLong = null;
  if (isDoc(text)) {
    const data = parse(root, text);
    tooLong = data.tooLong || null;
    out = render(root, data);
    if (id === 'description') {
      if (dropConfigSentence(root)) touched.push(cfgFile(root));
      const pr = product(root);
      if (pr && path.resolve(pr.file) !== path.resolve(file)) { remove(root, pr.file); touched.push(pr.file); }
    }
  }
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, out, 'utf8');
  // the first save of the defaults: the list goes into the config, so it can be arranged
  if (!Array.isArray(readJson(cfgFile(root)).docs)) {
    const list = entries(root);
    // the architecture of an older project moves into the project-docs folder with it
    const arch = list.find(d => d.id === 'architecture');
    const from = arch && path.resolve(root, arch.path), to = path.join(dir(root), ARCH);
    if (from && path.resolve(from) === path.resolve(path.join(paths(root).projectDir, LEGACY_ARCH)) && fs.existsSync(from) && !fs.existsSync(to)) {
      fs.mkdirSync(path.join(to, '..'), { recursive: true });
      let moved = false;
      try { execFileSync('git', ['mv', rel(root, from), rel(root, to)], { cwd: root, stdio: 'ignore' }); moved = true; } catch { /* not in git */ }
      if (!moved) fs.renameSync(from, to);
      arch.path = rel(root, to);
      touched.push(from, to);
    }
    saveEntries(root, list);
    touched.push(cfgFile(root));
  }
  touched.push(...syncInstructions(root));
  const r = commit ? flows.commitChangedFiles(root, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, 'pd.changed', { name: e.name }), false) : {};
  // a name or description longer than cards and lists show (field-doc NAME_MAX, DESC_MAX): kept whole, and said
  return { ok: true, doc: one(root, id), committed: !!r.committed, error: r.error || null, ...(tooLong ? { tooLong } : {}) };
}

/**
 * The head of the project as trinity-internal shows it (Projekt › Übersicht › Bearbeiten): its name, its sentence and
 * „Worum es geht“ — the description's title, its first text field and the next one, which platform.report reads. A
 * name kept in the config (projectName, which report reads first) changes with it. The sentence stands in the head of
 * PROJECT.md too when it stood there before or the head was empty (as takeSentence: never over another a person wrote).
 * Only the keys given change; saved the way Memory › Projekt saves (save). A plain PROJECT.md without fields: 'plain'.
 */
function setHead(root, input = {}, { commit = false } = {}) {
  const e = entries(root).find(x => x.id === 'description');
  const file = path.resolve(root, e.path);
  const raw = read(file);
  if (raw !== null && !isDoc(raw)) return { ok: false, error: 'plain' };
  const data = raw === null ? draftDescription(root) : parse(root, raw);
  const [first, second] = glance(root, data).filter(x => x.kind === 'text' || x.kind === 'section');
  const also = [];
  if (typeof input.name === 'string' && line(input.name)) {
    data.name = line(input.name);
    const cfg = readJson(cfgFile(root));
    if (line(cfg.projectName) && cfg.projectName !== data.name) { cfg.projectName = data.name; writeConfig(root, cfg); also.push(cfgFile(root)); }
  }
  if (typeof input.sentence === 'string' && first) {
    const was = line(data.values[first.id]), now = line(input.sentence);
    data.values[first.id] = now;
    if (!line(data.description) || line(data.description) === was) data.description = now;
  }
  if (typeof input.about === 'string' && second) data.values[second.id] = String(input.about).replace(/\r\n/g, '\n').trim().slice(0, 20000);
  return save(root, 'description', render(root, data), { commit, also });
}

/** Fields → text, for the editor (nothing is written). */
function renderData(root, data) { return render(root, data); }
function parseText(root, raw) { const d = parse(root, raw); return { ...d, local: fieldsFor(root, d).local }; }

/**
 * Put a document on the tab: a file that is there already (kind "link"), or a new one with a
 * template (kind "new"; template "" = plain text).
 */
/**
 * A document on the tab. kind 'link': the file is there and stays where it is; kind 'new': it is written here.
 * text (optional): what the page block holds — a new file gets it, a linked one is written when it changed.
 */
function add(root, { kind, path: want, name, ai = true, template = '', text } = {}, { commit = false } = {}) {
  const nm = line(name).slice(0, 80);
  if (!nm) return { ok: false, error: 'name' };
  const r0 = safeRel(root, want);
  if (!r0) return { ok: false, error: 'outside' };
  if (!ALLOWED.test(r0)) return { ok: false, error: 'type' };
  const list = entries(root);
  if (list.some(d => path.resolve(root, d.path) === path.resolve(root, r0))) return { ok: false, error: 'exists' };
  const file = path.resolve(root, r0);
  const touched = [cfgFile(root)];
  if (kind === 'link') {
    if (!fs.existsSync(file)) return { ok: false, error: 'missing' };
    if (typeof text === 'string' && text !== read(file)) { fs.writeFileSync(file, text, 'utf-8'); touched.push(file); }
  } else {
    if (fs.existsSync(file)) return { ok: false, error: 'taken' };
    const body = typeof text === 'string' && text.trim() ? text : template ? render(root, { name: nm, description: '', template: templates.get(root, template).id, local: [], rules: [], values: {}, extra: '' }) : `# ${nm}\n`;
    fs.mkdirSync(path.join(file, '..'), { recursive: true });
    fs.writeFileSync(file, body, 'utf-8');
    touched.push(file);
  }
  let id = flows.toTaskSlug(nm).slice(0, 40) || 'doc', n = 2;
  while (list.some(d => d.id === id)) id = `${flows.toTaskSlug(nm).slice(0, 36) || 'doc'}-${n++}`;
  saveEntries(root, [...list, { id, name: nm, path: r0, ai: !!ai }]);
  touched.push(...syncInstructions(root));
  const r = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'pd.doc', { name: nm }), false) : {};
  return { ok: true, id, doc: one(root, id), committed: !!r.committed, error: r.error || null };
}

/**
 * The tab as arranged: order, "KI liest", which ones stay (no file is deleted). The description
 * always stays, on top.
 */
function arrange(root, items, { commit = false } = {}) {
  const now = entries(root);
  const want = (Array.isArray(items) ? items : []).map(x => ({ id: String(x?.id || ''), ai: x?.ai !== false, name: line(x?.name) }));
  const next = [];
  for (const w of want) {
    const e = now.find(d => d.id === w.id);
    if (e && !next.some(d => d.id === e.id)) next.push({ ...e, ai: w.ai, name: w.name || e.name });
  }
  if (!next.some(d => d.id === 'description')) next.unshift(now.find(d => d.id === 'description'));
  const out = [...next.filter(d => d.id === 'description'), ...next.filter(d => d.id !== 'description')];
  saveEntries(root, out);
  const touched = [cfgFile(root), ...syncInstructions(root)];
  const r = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'pd.tab'), false) : {};
  return { ok: true, docs: list(root), committed: !!r.committed, error: r.error || null };
}

/** Point a document at another file inside the project. */
function setPath(root, id, want, { commit = false } = {}) {
  const now = entries(root);
  const e = now.find(d => d.id === id);
  if (!e) return { ok: false, error: 'missing' };
  const r0 = safeRel(root, want);
  if (!r0) return { ok: false, error: 'outside' };
  if (!ALLOWED.test(r0)) return { ok: false, error: 'type' };
  if (now.some(d => d.id !== id && path.resolve(root, d.path) === path.resolve(root, r0))) return { ok: false, error: 'exists' };
  saveEntries(root, now.map(d => (d.id === id ? { ...d, path: r0 } : d)));
  const touched = [cfgFile(root), ...syncInstructions(root)];
  const r = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'pd.path', { name: e.name }), false) : {};
  return { ok: true, doc: one(root, id), committed: !!r.committed, error: r.error || null };
}

/** A plain file becomes a document with fields: its sections move into the template's fields. */
function convert(root, id, template, { commit = false } = {}) {
  const e = entries(root).find(x => x.id === id);
  if (!e) return { ok: false, error: 'missing' };
  const file = path.resolve(root, e.path);
  const raw = read(file);
  if (raw === null) return { ok: false, error: 'missing' };
  if (isDoc(raw)) return { ok: false, error: 'already' };
  const t = templates.get(root, template);
  const body = raw.replace(/\r\n/g, '\n');
  const title = (body.match(/^# (.+)$/m) || [])[1];
  const data = parse(root, `---\ntemplate: ${JSON.stringify(t.id)}\n---\n` + body);
  data.name = line(title) || e.name;
  const out = render(root, { ...data, template: t.id });
  fs.writeFileSync(file, out, 'utf8');
  const r = commit ? flows.commitChangedFiles(root, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'pd.tpl', { name: e.name, tpl: t.name }), false) : {};
  return { ok: true, doc: one(root, id), committed: !!r.committed, error: r.error || null };
}

/**
 * The setup's name and sentence go into the project description: its title and its first field.
 * Without PROJECT.md it is created (with the old product text, if there is one).
 */
function takeSentence(root, text, { name = '', long = '', commit = false } = {}) {
  const e = entries(root).find(x => x.id === 'description');
  const file = path.resolve(root, e.path);
  const raw = read(file);
  if (raw !== null && !isDoc(raw)) return { ok: true, changed: false };   // a plain file the team keeps itself
  const data = raw === null ? draftDescription(root) : parse(root, raw);
  const g = glance(root, data);
  const first = g.find(x => x.kind === 'text' || x.kind === 'section');
  const before = raw === null ? '' : render(root, data);
  const was = first ? line(data.values[first.id]) : '';
  if (first && line(text)) data.values[first.id] = line(text);
  // the sentence is the description in the head too (cards, lists, the platform read it there; P4 2026-11-24):
  // set when it is empty or still the sentence the setup wrote before, never over one a person wrote
  if (line(text) && (!line(data.description) || line(data.description) === was)) data.description = line(text);
  // the long description (Setup v3, optional): the next text field after the sentence, as written
  const second = g.filter(x => x.kind === 'text' || x.kind === 'section')[1];
  if (second && String(long || '').trim()) data.values[second.id] = String(long).trim().slice(0, 20000);
  if (line(name)) data.name = line(name);
  const out = render(root, data);
  if (out === before) return { ok: true, changed: false };
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, out, 'utf8');
  const touched = [file];
  if (dropConfigSentence(root)) touched.push(cfgFile(root));
  const pr = product(root);
  if (pr && path.resolve(pr.file) !== path.resolve(file)) { remove(root, pr.file); touched.push(pr.file); }
  touched.push(...syncInstructions(root));
  const r = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'pd.setup'), false) : {};
  return { ok: true, changed: true, committed: !!r.committed };
}

// ── what the AI is told: a part in every instruction file ──

/**
 * The documents the AI is told to read: "KI liest" on, the file there and not empty. An unfilled template (the
 * architecture right after the setup) is no required reading; once it holds text, the next sync of the instruction
 * files (agent-files.syncAll, Übersicht › Baseline › „Trinitys Teile schreiben“) puts it in.
 */
function instructions(root) {
  const ai = entries(root).filter(d => d.ai && fs.existsSync(path.resolve(root, d.path)) && !entry(root, d).empty);
  if (!ai.length) return '';
  const t = require('./i18n').forProject(root);   // in the work language (lib/languages.js)
  return [t('pdai.title'), '', t('pdai.intro'), '',
    ...ai.map(d => `- ${d.name}: \`${d.path}\``)].join('\n');
}

function instructionFiles(projectRoot) {
  // Cursor gets its own rule file next to the workflow one; every other file is used as it is
  return flows.listAgentInstructionFiles(projectRoot).map(f => (f.endsWith('trinity-workflow.mdc') ? path.join(path.dirname(f), 'trinity-project.mdc') : f));
}

/** Line ending the file already uses, so a CRLF file stays CRLF. */
const lineEndOf = s => (/\r\n/.test(s) ? '\r\n' : '\n');

/**
 * Keeps one marked part (between `begin` and `end`) in every instruction file that exists: added, swapped for the
 * new text, or removed when the text is empty. linked-projects.js uses it as well. Returns the files it changed.
 */
function writePart(root, begin, end, text) {
  const touched = [];
  for (const target of instructionFiles(root)) {
    let before = null;
    try { before = fs.readFileSync(target, 'utf8'); } catch { /* not there yet */ }
    if (before === null && !text) continue;      // nothing to add, nothing to clean
    const old = before || '';
    const nl = lineEndOf(old);
    const part = text ? [begin, ...text.split('\n'), end].join(nl) : '';
    const from = old.indexOf(begin);
    const to = from < 0 ? -1 : old.indexOf(end, from);
    if (!text && (from < 0 || to < 0)) continue;   // nothing of ours in there to take out
    let after;
    if (from > -1 && to > -1) after = old.slice(0, from) + part + old.slice(to + end.length);
    else if (!old && target.endsWith('.mdc')) after = ['---', 'description: Dokumente, die das Projekt erklären', 'alwaysApply: true', '---', '', part, ''].join(nl);
    else {
      const kept = old.trimEnd();
      after = (kept ? kept + nl + nl : '') + part + nl;
    }
    if (!text) after = after.replace(/(?:\r?\n){3,}/g, nl + nl).trimEnd() + nl;   // no gap where the part was
    if (after === old) continue;
    fs.mkdirSync(path.join(target, '..'), { recursive: true });
    fs.writeFileSync(target, after, 'utf8');
    touched.push(target);
  }
  return touched;
}

/** Put the part into every instruction file that is there, or take it out. Returns the files changed. */
function syncInstructions(root) {
  // the llms.txt lists the same documents: its Trinity part follows (lib/llms.js; untouched when changed by hand)
  let llms = [];
  try { llms = require('./llms').refresh(root); } catch { /* the instructions count anyway */ }
  return [...writePart(root, BEGIN, END, instructions(root)), ...llms];
}

module.exports = { archFile, ARCH, realText, removeEntry, cfgFile, instructionFiles, projectSentence, excerpt, sentence, saveEntries, safeRel, dir, list, candidates, describeAll, findFiles, peek, one, save, setHead, add, arrange, setPath, convert, takeSentence, renderData, parseText, syncInstructions, writePart, writeConfig, instructions, entries, glance, templates };
