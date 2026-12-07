'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { paths } = require('./paths.js');
const flows = require('./flows.js');
const templates = require('./doc-templates');
const { doc } = require('./field-doc');

/**
 * Memory › Dokumentation: the project's documentation, as Doku-Typen (kinds of documentation:
 * developer docs, user docs, …) with folders and documents inside. Trinity sets no structure:
 * the team makes its own Doku-Typen and folders; a few offers (Doku-Typ-Vorlagen) can be taken.
 *
 *   trinity-memory/docs/       ← the documentation folder: in Memory (config "documentation.root" moves it)
 *   ├── dev/                   ← a Doku-Typ: a folder with DOCS.md
 *   │   ├── DOCS.md            ← name, what it is for, links, templates, what the AI does, contents
 *   │   ├── style/
 *   │   │   ├── AREA.md        ← every folder has one: name, what it is for, own templates, contents
 *   │   │   └── colors.md      ← a document (with a template: fields, as in MODULE.md)
 *   └── wiki/DOCS.md           ← a reference: "source" points elsewhere; read only
 *
 * A Doku-Typ can also lie outside the documentation folder (config "documentation.extra", e.g. "wiki"). Templates of
 * a folder hold for everything below it unless a folder below sets its own.
 *
 *   DOCS.md / AREA.md head: name, description, templates [ids], default, ai, source, links
 *   ai: "all" (the AI reads it), "need" (it knows it from DOCS.md and reads when needed), "no";
 *   in AREA.md "" = as above.
 *
 * Every change is one commit. The AI is told about the Doku-Typen in the instruction files.
 */

const { parse: parseDoc, render: renderDoc, fieldsFor } = doc(templates);
const TEXT = /\.(md|markdown|txt)$/i;
const SPECIAL = new Set(['DOCS.md', 'AREA.md']);
const AI = ['all', 'need', 'no'];
const BEGIN = '<!-- trinity:contents -->';
const END = '<!-- /trinity:contents -->';
const IBEGIN = '<!-- trinity:documentation (verwaltet von Trinity, nicht von Hand ändern) -->';
const IEND = '<!-- /trinity:documentation -->';

const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const rel = (root, f) => slash(path.relative(root, f));
const cfgFile = root => paths(root).projectConfigFile;
const isUrl = s => /^[a-z][a-z0-9+.-]*:\/\//i.test(String(s || ''));
const title = s => { const t = String(s || '').replace(/[-_]+/g, ' ').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; };

const defaultRoot = root => rel(root, path.join(paths(root).memoryDir, 'docs'));
function config(root) {
  const c = readJson(cfgFile(root)).documentation || {};
  return { root: typeof c.root === 'string' && c.root.trim() ? c.root.trim().replace(/\\/g, '/').replace(/\/+$/, '') : defaultRoot(root), extra: Array.isArray(c.extra) ? c.extra.filter(x => typeof x === 'string' && x.trim()) : [] };
}
function writeConfig(root, next) {
  const cfg = readJson(cfgFile(root));
  const doc0 = { root: next.root, extra: [...new Set(next.extra)] };
  if (doc0.root === defaultRoot(root)) delete doc0.root;
  if (!doc0.extra.length) delete doc0.extra;
  if (Object.keys(doc0).length) cfg.documentation = doc0; else delete cfg.documentation;
  mkdirp(path.dirname(cfgFile(root)));
  fs.writeFileSync(cfgFile(root), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}
const dir = root => path.resolve(root, config(root).root);

/**
 * A path inside the project (relative, with slashes), or null. The project is the start folder:
 * with Trinity in its own folder a Doku-Typ above it is "../docs/…".
 */
function inside(root, want) {
  const w = slash(String(want || '').trim()).replace(/^\.\//, '').replace(/\/+$/, '');
  if (!w) return null;
  const abs = path.resolve(root, w), inHost = path.relative(paths(root).host, abs);
  if (!inHost || inHost.startsWith('..') || path.isAbsolute(inHost)) return null;
  return slash(path.relative(root, abs));
}

// ── the head of DOCS.md / AREA.md, and their text ──

function parseHead(raw) {
  const src = String(raw || '').replace(/\r\n/g, '\n');
  const head = {};
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) for (const l of m[1].split('\n')) {
    const kv = l.match(/^([\w-]+):\s*(.*)$/);
    if (kv) { try { head[kv[1]] = JSON.parse(kv[2]); } catch { head[kv[1]] = kv[2]; } }
  }
  let body = m ? src.slice(m[0].length) : src;
  body = body.replace(/\n*<!-- trinity:contents -->[\s\S]*?<!-- \/trinity:contents -->\n*/g, '\n');
  body = body.replace(/^# .+\n?/m, '');
  body = body.replace(/^## Links\n[\s\S]*?(?=^## |\s*$)/m, '');
  const description = line(head.description);
  let notes = body.trim();
  if (description && notes.startsWith(description)) notes = notes.slice(description.length).trim();
  return { head, notes };
}

function cleanMeta(x, { isType }) {
  const ids = new Set(templates.list(x.root).map(t => t.id));
  const tpl = (Array.isArray(x.templates) ? x.templates : []).map(String).filter(id => ids.has(id));
  const out = {
    name: line(x.name).slice(0, 80), description: line(x.description).slice(0, 300),
    templates: [...new Set(tpl)], default: tpl.includes(x.default) ? x.default : (tpl[0] || ''),
    ai: AI.includes(x.ai) ? x.ai : (isType ? 'need' : ''), notes: String(x.notes || '').trim(),
  };
  if (isType) {
    // the language this doc type is written in ('' = the work language) and the ones it is also kept in (lib/languages.js)
    const lang = code => { const c = line(code).toLowerCase(); return require('./i18n').LANGS.includes(c) ? c : ''; };
    out.language = lang(x.language);
    out.also = [...new Set((Array.isArray(x.also) ? x.also : []).map(lang).filter(c => c && c !== out.language))];
    out.source = line(x.source);
    out.links = (Array.isArray(x.links) ? x.links : []).map(l => ({ label: line(l && l.label).slice(0, 60), url: line(l && l.url) })).filter(l => l.url);
  }
  return out;
}

function renderMeta(m, contents, { isType }) {
  const head = [`name: ${JSON.stringify(m.name)}`, `description: ${JSON.stringify(m.description)}`];
  if (m.templates.length) head.push(`templates: ${JSON.stringify(m.templates)}`, `default: ${JSON.stringify(m.default)}`);
  if (m.ai) head.push(`ai: ${JSON.stringify(m.ai)}`);
  if (isType && m.language) head.push(`language: ${JSON.stringify(m.language)}`);
  if (isType && m.also && m.also.length) head.push(`also: ${JSON.stringify(m.also)}`);
  if (isType && m.source) head.push(`source: ${JSON.stringify(m.source)}`);
  if (isType && m.links.length) head.push(`links: ${JSON.stringify(m.links)}`);
  let body = `\n# ${m.name}\n\n${m.description ? m.description + '\n' : ''}`;
  if (m.notes) body += `\n${m.notes}\n`;
  if (isType && m.source) body += `\nDiese Doku liegt woanders: ${m.source}\n`;
  if (isType && m.links.length) body += `\n## Links\n\n${m.links.map(l => `- [${l.label || l.url}](${l.url})`).join('\n')}\n`;
  if (contents) body += `\n${BEGIN}\n## Inhalt\n\n${contents}\n${END}\n`;
  return `---\n${head.join('\n')}\n---\n${body}`;
}

function readMeta(root, folder, { isType, fallback }) {
  const raw = read(path.join(folder, isType ? 'DOCS.md' : 'AREA.md'));
  const { head, notes } = parseHead(raw || '');
  return { ...cleanMeta({ ...head, notes, name: head.name || fallback, root }, { isType }), exists: raw !== null };
}

// ── a document ──

function docTitle(raw, file) {
  const src = String(raw || '');
  const h = src.match(/^---\r?\n[\s\S]*?^name:\s*(.+)$/m);
  if (h) { try { const n = JSON.parse(h[1]); if (line(n)) return line(n); } catch { /* plain */ } }
  const t = src.match(/^# (.+)$/m);
  return t ? line(t[1]) : title(path.basename(file).replace(TEXT, ''));
}
const templateOf = raw => { const m = String(raw || '').match(/^---\r?\n[\s\S]*?^template:\s*(.+)$/m); if (!m) return ''; try { return String(JSON.parse(m[1])); } catch { return line(m[1]); } };

// ── Doku-Typen ──

/** Where every Doku-Typ lies: the folders in docs/, and the extra ones. */
function typeFolders(root) {
  const c = config(root);
  const out = [];
  try {
    for (const e of fs.readdirSync(dir(root), { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.')) out.push(path.join(dir(root), e.name));
    }
  } catch { /* no docs yet */ }
  for (const x of c.extra) { const p = inside(root, x); if (p && fs.existsSync(path.resolve(root, p))) out.push(path.resolve(root, p)); }
  return [...new Set(out.map(p => path.resolve(p)))];
}

/** Where a reference's documents lie on this machine, if they do (else null: a web address). */
function sourceDir(root, typeDir, source) {
  if (!source || isUrl(source)) return null;
  const p = path.resolve(typeDir, source);
  try { return fs.statSync(p).isDirectory() ? p : null; } catch { return null; }
}

/** The folders and documents below a folder, sorted: folders first. */
function walk(root, folder, inherited, { base, readOnly }, depth = 0) {
  let items = [];
  try { items = fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; }
  const nodes = [];
  for (const e of items.filter(x => !x.name.startsWith('.') && x.name !== 'node_modules').sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name))) {
    const full = path.join(folder, e.name);
    const id = slash(path.relative(base, full));
    if (e.isDirectory() && depth < 12) {
      const m = readOnly ? { ...cleanMeta({ name: title(e.name), root }, { isType: false }), exists: false } : readMeta(root, full, { isType: false, fallback: title(e.name) });
      const eff = { templates: m.templates.length ? m.templates : inherited.templates, default: m.templates.length ? m.default : inherited.default, ai: m.ai || inherited.ai };
      const children = walk(root, full, eff, { base, readOnly }, depth + 1);
      nodes.push({ kind: 'folder', id, name: m.name, description: m.description, templates: m.templates, default: m.default, ai: m.ai, notes: m.notes, own: !!m.templates.length, effective: eff, hasFile: m.exists, children, count: count(children) });
    } else if (e.isFile() && TEXT.test(e.name) && !SPECIAL.has(e.name)) {
      const raw = read(full) || '';
      nodes.push({ kind: 'doc', id, name: docTitle(raw, full), template: templateOf(raw) });
    }
  }
  return nodes;
}
const count = items => items.reduce((n, x) => n + (x.kind === 'doc' ? 1 : count(x.children)), 0);

function typeOf(root, folder) {
  const m = readMeta(root, folder, { isType: true, fallback: projectName(root, folder) });
  const src = m.source ? sourceDir(root, folder, m.source) : null;
  const readOnly = !!m.source;
  const eff = { templates: m.templates, default: m.default, ai: m.ai };
  const children = m.source ? (src ? walk(root, src, eff, { base: src, readOnly: true }) : []) : walk(root, folder, eff, { base: folder, readOnly: false });
  return { id: rel(root, folder), path: rel(root, folder), ...m, ref: readOnly, refLocal: !!src, hasFile: m.exists, children, count: count(children), folders: children.filter(x => x.kind === 'folder').map(x => x.name) };
}
// <docs>/project is the Projekt tab's folder: without its own DOCS.md it is called "Projekt"
function projectName(root, folder) {
  try { if (path.resolve(require('./project-docs').dir(root)) === path.resolve(folder)) return 'Projekt'; } catch { /* none */ }
  return title(path.basename(folder));
}

function types(root) {
  return typeFolders(root).map(f => { const t = typeOf(root, f); delete t.children; return t; })
    .sort((a, b) => (b.path === rel(root, require('./project-docs').dir(root))) - (a.path === rel(root, require('./project-docs').dir(root))) || a.name.localeCompare(b.name));
}

/** One Doku-Typ with its tree. */
function typeOne(root, id) {
  const p = inside(root, id);
  if (!p || !typeFolders(root).some(f => path.resolve(f) === path.resolve(root, p))) return { ok: false, error: 'missing' };
  return { ok: true, ...typeOf(root, path.resolve(root, p)), project: isProjectType(root, { path: p }) };
}

/** Where a document of a Doku-Typ lies (its id is relative to the type, or to the reference's folder). */
function docFile(root, typeId, docId) {
  const t = typeOne(root, typeId);
  if (!t.ok) return null;
  const base = t.ref ? sourceDir(root, path.resolve(root, t.path), t.source) : path.resolve(root, t.path);
  if (!base) return null;
  const f = path.resolve(base, String(docId || ''));
  const back = path.relative(base, f);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) return null;
  return { type: t, base, file: f };
}

function history(root, file) {
  try {
    const out = execFileSync('git', ['log', '-n', '10', '--date=short', '--format=%ad\t%an\t%s', '--', rel(root, file)], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).filter(Boolean).map(l => { const [date, who, what] = l.split('\t'); return { date, who, what }; });
  } catch { return []; }
}

/** One document: its text, what it holds (with a template), its headings, its history. */
function docOne(root, typeId, docId) {
  const d = docFile(root, typeId, docId);
  if (!d) return { ok: false, error: 'missing' };
  const raw = read(d.file);
  if (raw === null || !TEXT.test(d.file)) return { ok: false, error: 'missing' };
  const tpl = templateOf(raw);
  let data = null;
  if (tpl) { const p = parseDoc(root, raw); data = { ...p, local: fieldsFor(root, p).local }; }
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  const headings = [...body.matchAll(/^##+ (.+)$/gm)].map(m => line(m[1]));
  return { ok: true, id: slash(path.relative(d.base, d.file)), name: docTitle(raw, d.file), template: tpl, raw, data, headings,
    path: d.type.ref ? slash(d.file) : rel(root, d.file), readOnly: d.type.ref, history: d.type.ref ? [] : history(root, d.file) };
}

/** Folder settings that hold for a document: the templates on offer where it lies. */
function folderOf(t, folderId) {
  if (!folderId) return { templates: t.templates, default: t.default, ai: t.ai };
  const find = list => { for (const x of list) { if (x.kind !== 'folder') continue; if (x.id === folderId) return x; const y = find(x.children); if (y) return y; } return null; };
  const f = find(t.children);
  return f ? f.effective : null;
}

// ── the contents parts and the instruction files ──

function contentsOf(items) {
  return items.map(x => (x.kind === 'folder' ? `- **${x.id.split('/').pop()}/** – ${x.name}${x.description ? ': ' + x.description : ''}` : `- ${x.id.split('/').pop()} – ${x.name}`)).join('\n');
}

/** Renew the "Inhalt" part of the DOCS.md and every AREA.md of a Doku-Typ. Returns the files changed. */
function refresh(root, typeDir) {
  const changed = [];
  const t = typeOf(root, typeDir);
  if (t.ref) return changed;
  const write = (file, meta, items, isType) => {
    const next = renderMeta(meta, contentsOf(items), { isType });
    if (read(file) !== next) { fs.writeFileSync(file, next, 'utf8'); changed.push(file); }
  };
  write(path.join(typeDir, 'DOCS.md'), t, t.children, true);
  const each = list => { for (const x of list) if (x.kind === 'folder') { write(path.join(typeDir, x.id, 'AREA.md'), { ...x, notes: x.notes }, x.children, false); each(x.children); } };
  each(t.children);
  return changed;
}

function instructions(root) {
  const list = types(root).filter(t => t.ai !== 'no');
  if (!list.length) return '';
  // in the work language (lib/languages.js)
  const tr = require('./i18n').forProject(root);
  const how = { all: tr('docai.all'), need: tr('docai.need') };
  return [tr('docai.title'), '', tr('docai.intro'), '',
    ...list.map(t => `- ${t.name}: \`${t.path}/DOCS.md\` · ${t.ref ? tr('docai.ref', { where: t.source || tr('docai.elsewhere') }) : how[t.ai] || how.need}`)].join('\n');
}

const instructionFiles = root =>
  flows.listAgentInstructionFiles(root).map(f => (f.endsWith('trinity-workflow.mdc') ? path.join(path.dirname(f), 'trinity-docs.mdc') : f));

function syncInstructions(root) {
  const text = instructions(root);
  const changed = [];
  for (const target of instructionFiles(root)) {
    let cur = '';
    try { cur = fs.readFileSync(target, 'utf-8'); } catch { if (!text) continue; }
    const eol = /\r\n/.test(cur) ? '\r\n' : '\n';
    const block = text ? [IBEGIN, text, IEND].join('\n').split('\n').join(eol) : '';
    const b = cur.indexOf(IBEGIN), e = b >= 0 ? cur.indexOf(IEND, b) : -1;
    let next;
    if (b >= 0 && e >= 0) next = cur.slice(0, b) + block + cur.slice(e + IEND.length);
    else if (!text) continue; // nothing there, nothing wanted
    else if (!cur && target.endsWith('.mdc')) next = ['---', 'description: Die Dokumentation dieses Projekts', 'alwaysApply: true', '---', '', block, ''].join(eol);
    else { const kept = cur.trimEnd(); next = (kept ? kept + eol + eol : '') + block + eol; }
    if (!text) next = next.replace(/(\r?\n){3,}/g, eol + eol).trimEnd() + eol;
    if (next !== cur) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, next, 'utf8'); changed.push(target); }
  }
  // a doc type's own language is told in the language part (lib/languages.js)
  try { for (const f of require('./languages').syncIfUsed(root)) if (!changed.includes(f)) changed.push(f); } catch { /* no language part */ }
  return changed;
}

function commit(root, touched, message, { commit: on = true } = {}) {
  const r = flows.saved(root, on, [...new Set(touched)], message, false);
  return { committed: !!r.committed, error: r.error || null };
}
const slugOf = s => flows.toTaskSlug(s).slice(0, 40) || 'neu';

/** Move a file or folder with git when it is tracked, so the history follows. */
function move(root, from, to) {
  mkdirp(path.dirname(to));
  try { execFileSync('git', ['mv', rel(root, from), rel(root, to)], { cwd: root, stdio: 'ignore' }); return; } catch { /* not tracked */ }
  fs.renameSync(from, to);
}

// ── Doku-Typ-Vorlagen: offers that lay out a whole Doku-Typ ──

const PRESETS = [
  { id: 'empty', name: 'Empty', description: 'only the doc type, you add folders yourself', templates: [], folders: [] },
  { id: 'dev', name: 'Developer docs', description: 'How the project is built and why.', templates: ['guide', 'decision'], default: 'guide', folders: [
    { path: 'decisions', name: 'Decisions', description: 'why something is built this way', templates: ['decision'] },
    { path: 'guides', name: 'Guides', description: 'how to do something', templates: ['guide'] }] },
  { id: 'user', name: 'User docs', description: 'Guides for everyone who uses the product.', templates: ['guide'], default: 'guide', folders: [
    { path: 'start', name: 'Getting started', description: 'for the beginning' }, { path: 'guides', name: 'Guides', description: 'step by step' }] },
  { id: 'ops', name: 'Operations', description: 'What to do when … and how the project runs.', templates: ['runbook', 'guide'], default: 'runbook', folders: [
    { path: 'runbooks', name: 'Runbooks', description: 'What to do when …', templates: ['runbook'] }] },
];
const builtinPresets = root => { const B = require('./builtins'), lang = B.langOf(root); return PRESETS.map(p => B.preset(p, lang)); };   // in the work language
const presetDir = root => path.join(paths(root).templatesDir, 'doc-types');
function presets(root) {
  let files = [];
  try { files = fs.readdirSync(presetDir(root)).filter(f => /^[a-z0-9-]+\.json$/.test(f)); } catch { /* none */ }
  const own = files.map(f => ({ ...readJson(path.join(presetDir(root), f)), id: f.slice(0, -5), own: true })).filter(p => p.name);
  return [...builtinPresets(root).filter(p => !own.some(o => o.id === p.id)), ...own];
}

/** Save a Doku-Typ's layout (folders, templates; no documents) as a Doku-Typ-Vorlage. */
function saveAsPreset(root, typeId, name) {
  const t = typeOne(root, typeId);
  if (!t.ok || t.ref) return { ok: false, error: 'missing' };
  const folders = [];
  const each = list => { for (const x of list) if (x.kind === 'folder') { folders.push({ path: x.id, name: x.name, description: x.description, templates: x.templates, default: x.default, ai: x.ai }); each(x.children); } };
  each(t.children);
  const id = slugOf(name || t.name);
  const file = path.join(presetDir(root), id + '.json');
  mkdirp(presetDir(root));
  fs.writeFileSync(file, JSON.stringify({ name: line(name) || t.name, description: t.description, templates: t.templates, default: t.default, ai: t.ai, folders }, null, 2) + '\n', 'utf8');
  return { ok: true, id, ...commit(root, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'doc.preset', { name: line(name) || t.name })) };
}

// ── changes ──

/** A new Doku-Typ: a folder with DOCS.md, laid out by a Doku-Typ-Vorlage; or a reference. */
/** Where a new Doku-Typ would go: { ok, name, want, folder } or { ok: false, error }. createType() asks the same. */
function planType(root, input) {
  const name = line(input && input.name).slice(0, 80);
  if (!name) return { ok: false, error: 'name' };
  const want = inside(root, input.path || `${config(root).root}/${slugOf(name)}`);
  if (!want) return { ok: false, error: 'outside' };
  const folder = path.resolve(root, want);
  if (fs.existsSync(path.join(folder, 'DOCS.md'))) return { ok: false, error: 'exists' };
  return { ok: true, name, want, folder };
}

function createType(root, input, opts = {}) {
  const p = planType(root, input);
  if (!p.ok) return p;
  const { name, want, folder } = p;
  const preset = presets(root).find(p => p.id === input.preset) || builtinPresets(root)[0];
  const source = line(input.source);
  const touched = [];
  mkdirp(folder);
  if (!source) for (const f of preset.folders || []) {
    const fd = path.join(folder, f.path);
    mkdirp(fd);
    const m = cleanMeta({ ...f, root }, { isType: false });
    fs.writeFileSync(path.join(fd, 'AREA.md'), renderMeta(m, '', { isType: false }), 'utf8');
    touched.push(path.join(fd, 'AREA.md'));
  }
  const meta = cleanMeta({ name, description: input.description || (preset.id !== 'empty' && !source ? preset.description : '') || '', templates: source ? [] : preset.templates, default: preset.default, ai: input.ai || preset.ai || 'need', source, links: input.links, root }, { isType: true });
  fs.writeFileSync(path.join(folder, 'DOCS.md'), renderMeta(meta, '', { isType: true }), 'utf8');
  touched.push(path.join(folder, 'DOCS.md'));
  // outside docs/: remembered as an extra place
  const c = config(root);
  if (path.resolve(path.dirname(folder)) !== path.resolve(dir(root))) { writeConfig(root, { ...c, extra: [...c.extra, want] }); touched.push(cfgFile(root)); }
  touched.push(...refresh(root, folder), ...syncInstructions(root));
  return { ok: true, id: want, ...commit(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'doc.type', { name }), opts) };
}

/** A new folder in a Doku-Typ (with its AREA.md). */
/** Where a new folder would go: { ok, t, base, nm, fd } or { ok: false, error }. addFolder() asks the same. */
function planFolder(root, typeId, parentId, name) {
  const t = typeOne(root, typeId);
  if (!t.ok || t.ref) return { ok: false, error: 'missing' };
  const nm = line(name).slice(0, 80);
  if (!nm) return { ok: false, error: 'name' };
  const base = path.resolve(root, t.path);
  const parent = parentId ? path.resolve(base, parentId) : base;
  if (path.relative(base, parent).startsWith('..')) return { ok: false, error: 'outside' };
  const fd = path.join(parent, slugOf(nm));
  if (fs.existsSync(fd)) return { ok: false, error: 'exists' };
  return { ok: true, t, base, nm, fd };
}

function addFolder(root, typeId, parentId, name, opts = {}) {
  const p = planFolder(root, typeId, parentId, name);
  if (!p.ok) return p;
  const { t, base, nm, fd } = p;
  mkdirp(fd);
  fs.writeFileSync(path.join(fd, 'AREA.md'), renderMeta(cleanMeta({ name: nm, root }, { isType: false }), '', { isType: false }), 'utf8');
  const touched = [path.join(fd, 'AREA.md'), ...refresh(root, base)];
  return { ok: true, id: slash(path.relative(base, fd)), ...commit(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'doc.folder', { name: nm, type: t.name }), opts) };
}

/** A new document: with a template its fields, without one a heading. Numbered templates count up. */
/** Where a new document would go and its first text: { ok, t, base, nm, file, text } or { ok: false, error }. addDoc() asks the same. */
function planDoc(root, typeId, folderId, input) {
  const t = typeOne(root, typeId);
  if (!t.ok || t.ref) return { ok: false, error: 'missing' };
  const nm = line(input && input.title).slice(0, 120);
  if (!nm) return { ok: false, error: 'name' };
  const base = path.resolve(root, t.path);
  const fd = folderId ? path.resolve(base, folderId) : base;
  if (path.relative(base, fd).startsWith('..') || !fs.existsSync(fd)) return { ok: false, error: 'outside' };
  const tpl = input.template ? templates.list(root).find(x => x.id === input.template) : null;
  let file;
  if (input.path) {
    const p = inside(root, input.path);
    if (!p || !TEXT.test(p) || path.relative(base, path.resolve(root, p)).startsWith('..')) return { ok: false, error: 'outside' };
    file = path.resolve(root, p);
  } else {
    let name = slugOf(nm) + '.md';
    if (tpl && tpl.numbered) {
      let n = 0;
      try { for (const f of fs.readdirSync(fd)) { const m = f.match(/^(\d{4})-/); if (m) n = Math.max(n, +m[1]); } } catch { /* empty */ }
      name = String(n + 1).padStart(4, '0') + '-' + name;
    }
    file = path.join(fd, name);
  }
  if (fs.existsSync(file)) return { ok: false, error: 'exists' };
  const text = tpl ? renderDoc(root, { name: nm, description: '', template: tpl.id, local: [], rules: [], values: {}, extra: '' }) : `# ${nm}\n`;
  return { ok: true, t, base, nm, file, text };
}

function addDoc(root, typeId, folderId, input, opts = {}) {
  const p = planDoc(root, typeId, folderId, input);
  if (!p.ok) return p;
  const { t, base, nm, file, text } = p;
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, text, 'utf-8');
  const touched = [file, ...refresh(root, base)];
  return { ok: true, id: slash(path.relative(base, file)), ...commit(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'doc.doc', { name: nm, type: t.name }), opts) };
}

/** Move a document or folder into another folder of the same Doku-Typ. */
function moveItem(root, typeId, fromId, toFolderId, opts = {}) {
  const t = typeOne(root, typeId);
  if (!t.ok || t.ref) return { ok: false, error: 'missing' };
  const base = path.resolve(root, t.path);
  const from = path.resolve(base, String(fromId || ''));
  const toDir = toFolderId ? path.resolve(base, toFolderId) : base;
  for (const p of [from, toDir]) if (path.relative(base, p).startsWith('..')) return { ok: false, error: 'outside' };
  if (!fs.existsSync(from) || path.resolve(from) === path.resolve(base)) return { ok: false, error: 'missing' };
  if ((toDir + path.sep).startsWith(from + path.sep)) return { ok: false, error: 'inside' };
  const to = path.join(toDir, path.basename(from));
  if (path.resolve(to) === path.resolve(from)) return { ok: true, id: fromId, committed: false };
  if (fs.existsSync(to)) return { ok: false, error: 'exists' };
  move(root, from, to);
  const touched = [from, to, ...refresh(root, base)];
  return { ok: true, id: slash(path.relative(base, to)), ...commit(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'doc.moved', { name: path.basename(from), type: t.name }), opts) };
}

/**
 * Save what the editor changed, in one commit: the Doku-Typ (DOCS.md, maybe its path), folders
 * (AREA.md, maybe their path), documents (their text) and templates.
 */
function save(root, typeId, input, opts = {}) {
  let t = typeOne(root, typeId);
  if (!t.ok) return t;
  const touched = [];
  let base = path.resolve(root, t.path);
  for (const x of (input && input.templates) || []) {
    const r = templates.save(root, x.template, { was: x.was || null });
    if (!r.ok) return { ok: false, error: 'template' };
    touched.push(path.join(templates.dir(root), r.template.id + '.json'));
  }
  if (input && input.type) {
    const m = cleanMeta({ ...input.type, root }, { isType: true });
    if (!m.name) return { ok: false, error: 'name' };
    const want = input.type.path ? inside(root, input.type.path) : t.path;
    if (!want) return { ok: false, error: 'outside' };
    if (want !== t.path) {
      const to = path.resolve(root, want);
      if (fs.existsSync(to)) return { ok: false, error: 'exists' };
      move(root, base, to);
      touched.push(base, to);
      const c = config(root);
      const extra = c.extra.filter(x => inside(root, x) !== t.path);
      if (path.resolve(path.dirname(to)) !== path.resolve(dir(root))) extra.push(want);
      writeConfig(root, { ...c, extra }); touched.push(cfgFile(root));
      base = to;
    }
    const file = path.join(base, 'DOCS.md');
    fs.writeFileSync(file, renderMeta(m, '', { isType: true }), 'utf8');
    touched.push(file);
  }
  if (!t.ref) {
    // what was added in the tree (+ Ordner, + Dokument), in the order it was confirmed: written only now, with the rest
    const added = [];
    for (const x of (input && input.adds) || []) {
      const typeId = rel(root, base);
      if (x && x.kind === 'folder') {
        const p = planFolder(root, typeId, String(x.parent || ''), x.name);
        if (!p.ok) return p;
        mkdirp(p.fd);
        fs.writeFileSync(path.join(p.fd, 'AREA.md'), renderMeta(cleanMeta({ name: p.nm, root }, { isType: false }), '', { isType: false }), 'utf8');
        touched.push(path.join(p.fd, 'AREA.md'));
        added.push(slash(path.relative(base, p.fd)));
      } else if (x && x.kind === 'doc') {
        const p = planDoc(root, typeId, String(x.parent || ''), { title: x.name, template: x.template || '' });
        if (!p.ok) return p;
        mkdirp(path.dirname(p.file));
        fs.writeFileSync(p.file, p.text, 'utf8');
        touched.push(p.file);
        added.push(slash(path.relative(base, p.file)));
      }
    }
    for (const [id, data] of Object.entries((input && input.folders) || {})) {
      let fd = path.resolve(base, id);
      if (path.relative(base, fd).startsWith('..') || !fs.existsSync(fd)) return { ok: false, error: 'outside' };
      const m = cleanMeta({ ...data, root }, { isType: false });
      if (!m.name) return { ok: false, error: 'name' };
      if (data.path && slash(data.path) !== id) {
        const to = path.resolve(base, slash(data.path));
        if (path.relative(base, to).startsWith('..')) return { ok: false, error: 'outside' };
        if (fs.existsSync(to)) return { ok: false, error: 'exists' };
        move(root, fd, to); touched.push(fd, to); fd = to;
      }
      fs.writeFileSync(path.join(fd, 'AREA.md'), renderMeta(m, '', { isType: false }), 'utf8');
      touched.push(path.join(fd, 'AREA.md'));
    }
    for (const [id, raw] of Object.entries((input && input.docs) || {})) {
      const d = planDocText(root, base, id, raw);
      if (!d.ok) return d;
      fs.writeFileSync(d.file, d.text, 'utf8');
      touched.push(d.file);
    }
    // what was dragged onto another folder in the tree
    const moved = [];
    for (const m of (input && input.moves) || []) {
      const from = path.resolve(base, String((m && m.from) || ''));
      const toDir = m && m.to ? path.resolve(base, String(m.to)) : base;
      for (const p of [from, toDir]) if (path.relative(base, p).startsWith('..')) return { ok: false, error: 'outside' };
      if (!fs.existsSync(from) || path.resolve(from) === path.resolve(base)) return { ok: false, error: 'missing' };
      if ((toDir + path.sep).startsWith(from + path.sep)) return { ok: false, error: 'inside' };
      const to = path.join(toDir, path.basename(from));
      if (path.resolve(to) === path.resolve(from)) continue;
      if (fs.existsSync(to)) return { ok: false, error: 'exists' };
      move(root, from, to); touched.push(from, to);
      moved.push(slash(path.relative(base, to)));
    }
    touched.push(...refresh(root, base));
    input = { ...input, added, moved };
  }
  touched.push(...syncInstructions(root));
  t = typeOne(root, rel(root, base));
  return { ok: true, type: t, added: (input && input.added) || [], moved: (input && input.moved) || [], ...commit(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'doc.type.changed', { name: t.name }), opts) };
}

/** A document's new text as it is written: { ok, file, text } or { ok: false, error }. save() asks the same. */
function planDocText(root, base, id, raw) {
  const f = path.resolve(base, id);
  if (path.relative(base, f).startsWith('..') || !TEXT.test(f)) return { ok: false, error: 'outside' };
  let text = String(raw || '').replace(/\r\n/g, '\n');
  if (templateOf(text)) text = renderDoc(root, parseDoc(root, text));
  return { ok: true, file: f, text };
}

/** Text → fields and back, for the editor (nothing is written). */
const parseText = (root, raw) => { const d = parseDoc(root, raw); return { ...d, local: fieldsFor(root, d).local }; };
const renderData = (root, data) => renderDoc(root, data);
/** What a DOCS.md / AREA.md will look like (the editor's preview). */
function preview(root, typeId, kind, data) {
  const t = typeOne(root, typeId);
  if (!t.ok) return '';
  const isType = kind === 'type';
  return renderMeta(cleanMeta({ ...data, root }, { isType }), '…', { isType });
}

// ── finding things ──

function search(root, q, limit = 30) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const f of typeFolders(root)) {
    const t = typeOf(root, f);
    const base = t.ref ? sourceDir(root, f, t.source) : f;
    if (!base) continue;
    const each = list => { for (const x of list) {
      if (out.length >= limit) return;
      if (x.kind === 'folder') { each(x.children); continue; }
      const raw = read(path.join(base, x.id)) || '';
      const hay = (x.name + '\n' + raw).toLowerCase();
      if (!words.every(w => hay.includes(w))) continue;
      const i = raw.toLowerCase().indexOf(words[0]);
      const snippet = line(raw.slice(Math.max(0, i - 60), i + 120).replace(/^---[\s\S]*?---/, ''));
      out.push({ type: t.path, typeName: t.name, id: x.id, name: x.name, snippet });
    } };
    each(t.children);
  }
  return out;
}

/** The documents changed last (from git), with their Doku-Typ. */
function recent(root, limit = 6) {
  const places = typeFolders(root).map(f => rel(root, f));
  if (!places.length) return [];
  let log = '';
  try { log = execFileSync('git', ['log', '-n', '40', '--date=short', '--format=@@%ad\t%an\t%s', '--name-only', '--', ...places], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return []; }
  const seen = new Set(), out = [];
  let cur = null;
  let prefix = '';
  try { prefix = execFileSync('git', ['rev-parse', '--show-prefix'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* top */ }
  for (const l of log.split(/\r?\n/)) {
    if (l.startsWith('@@')) { const [date, who, what] = l.slice(2).split('\t'); cur = { date, who, what }; continue; }
    if (!l.trim() || !cur || !TEXT.test(l) || SPECIAL.has(path.basename(l))) continue;
    const r = l.startsWith(prefix) ? l.slice(prefix.length) : l;
    if (seen.has(r) || !fs.existsSync(path.join(root, r))) continue;
    const type = places.find(p => r.startsWith(p + '/'));
    if (!type) continue;
    seen.add(r);
    out.push({ ...cur, type, id: r.slice(type.length + 1), name: docTitle(read(path.join(root, r)), r), path: r });
    if (out.length >= limit) break;
  }
  return out;
}

/** The documentation folder (and, kept in the config, the extra places). */
function setRoot(root, want) {
  const p = inside(root, want);
  if (!p) return { ok: false, error: 'outside' };
  const c = config(root);
  writeConfig(root, { ...c, root: p });
  const touched = [cfgFile(root), ...syncInstructions(root)];
  return { ok: true, root: p, ...commit(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'doc.root', { dir: p })) };
}
function setExtra(root, list) {
  const c = config(root);
  const extra = (Array.isArray(list) ? list : []).map(x => inside(root, x)).filter(Boolean);
  writeConfig(root, { ...c, extra });
  const touched = [cfgFile(root), ...syncInstructions(root)];
  return { ok: true, extra, ...commit(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'doc.extra')) };
}

// ── references: Skills, Agents, Regelwerke and Module can point at documentation ──

/** A reference is a path relative to the project: a Doku-Typ's folder, a folder in it, or a document. */
const REF = /^[^\s,[\]][^,[\]]*$/;
const cleanRefs = list => [...new Set((Array.isArray(list) ? list : []).map(x => slash(String(x || '').trim()).replace(/\/+$/, '')).filter(x => x && REF.test(x) && !x.replace(/^(\.\.\/)+/, '').split('/').includes('..')))];   // leading ../ = above Trinity's own folder

/** Everything one can point at, flat with its way ("Entwickler-Doku › Style"), for the pickers. */
function options(root) {
  const out = [];
  for (const f of typeFolders(root)) {
    const t = typeOf(root, f);
    out.push({ path: t.path, kind: 'type', name: t.name, way: t.name, depth: 0, count: t.count, ref: t.ref });
    if (t.ref) continue;
    const each = (list, way, depth) => { for (const x of list) {
      const w = way + ' › ' + x.name;
      out.push({ path: t.path + '/' + x.id, kind: x.kind, name: x.name, way: w, depth, count: x.kind === 'folder' ? x.count : 0 });
      if (x.kind === 'folder') each(x.children, w, depth + 1);
    } };
    each(t.children, t.name, 1);
  }
  return out;
}

/** What a reference points at: the file the AI opens (DOCS.md, AREA.md or the document), and its name. Null when gone. */
function refOf(root, ref) {
  const p = inside(root, ref);
  if (!p) return null;
  const abs = path.resolve(root, p);
  let st; try { st = fs.statSync(abs); } catch { return null; }
  if (st.isDirectory()) {
    if (fs.existsSync(path.join(abs, 'DOCS.md'))) { const m = readMeta(root, abs, { isType: true, fallback: projectName(root, abs) }); return { path: p, kind: 'type', name: m.name, file: p + '/DOCS.md', source: m.source }; }
    if (fs.existsSync(path.join(abs, 'AREA.md'))) {
      const m = readMeta(root, abs, { isType: false, fallback: title(path.basename(abs)) });
      const typeDir = typeFolders(root).find(f => (abs + path.sep).startsWith(path.resolve(f) + path.sep));
      const tn = typeDir ? readMeta(root, typeDir, { isType: true, fallback: projectName(root, typeDir) }).name : '';
      return { path: p, kind: 'folder', name: (tn ? tn + ' › ' : '') + m.name, file: p + '/AREA.md' };
    }
    return null;
  }
  if (!TEXT.test(abs)) return null;
  return { path: p, kind: 'doc', name: docTitle(read(abs), abs), file: p };
}

// ── deleting ──

const delMsg = (root, key, vars) => 'trinity: ' + require('./i18n').commitMsg(root, key, vars);
const countDeep = items => items.reduce((a, x) => (x.kind === 'folder' ? { docs: a.docs + countDeep(x.children).docs, folders: a.folders + 1 + countDeep(x.children).folders } : { docs: a.docs + 1, folders: a.folders }), { docs: 0, folders: 0 });

/** How much goes with a Doku-Typ (for the question). */
function typeFacts(root, id) { const t = typeOne(root, id); return t.ok ? { ...countDeep(t.children), ref: !!t.ref, project: isProjectType(root, t) } : { docs: 0, folders: 0 }; }
const isProjectType = (root, t) => path.resolve(root, t.path) === path.resolve(require('./project-docs').dir(root));

/** A whole Doku-Typ. The Projekt tab's folder stays (Memory › Projekt reads it); a referenced type only loses its entry here. */
function removeType(root, id, opts = {}) {
  const t = typeOne(root, id);
  if (!t.ok) return { ok: false, error: 'missing' };
  if (isProjectType(root, t)) return { ok: false, error: 'project' };
  const refs = require('./references');
  const users = refs.users(root, 'doc', t.path);
  const abs = path.resolve(root, t.path);
  const c = config(root);
  fs.rmSync(abs, { recursive: true, force: true });
  const touched = [abs];
  if (c.extra.some(x => inside(root, x) === t.path)) { writeConfig(root, { root: c.root, extra: c.extra.filter(x => inside(root, x) !== t.path) }); touched.push(cfgFile(root)); }
  touched.push(...refs.unlink(root, 'doc', t.path), ...syncInstructions(root));
  return { ok: true, usedBy: users, ...commit(root, touched, delMsg(root, 'doctype.deleted', { name: t.name }), opts) };
}

/** A folder: with what lies in it, or only the folder (its content moves one level up, references follow). */
function removeFolder(root, typeId, folderId, { contents = true, ...opts } = {}) {
  const t = typeOne(root, typeId);
  if (!t.ok || t.ref) return { ok: false, error: 'missing' };
  const base = path.resolve(root, t.path);
  const abs = path.resolve(base, String(folderId || ''));
  const back = path.relative(base, abs);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) return { ok: false, error: 'outside' };
  let st; try { st = fs.statSync(abs); } catch { return { ok: false, error: 'missing' }; }
  if (!st.isDirectory()) return { ok: false, error: 'missing' };
  const refs = require('./references');
  const p = t.path + '/' + slash(back);
  const users = refs.users(root, 'doc', p);
  const name = readMeta(root, abs, { isType: false, fallback: title(path.basename(abs)) }).name;
  const touched = [abs];
  if (contents) {
    fs.rmSync(abs, { recursive: true, force: true });
    touched.push(...refs.unlink(root, 'doc', p));
  } else {
    const up = path.dirname(abs);
    const items = fs.readdirSync(abs).filter(n => !SPECIAL.has(n));
    if (items.some(n => fs.existsSync(path.join(up, n)))) return { ok: false, error: 'exists' };
    const parent = slash(path.relative(root, up));
    for (const n of items) { move(root, path.join(abs, n), path.join(up, n)); touched.push(path.join(up, n)); touched.push(...refs.rename(root, p + '/' + n, parent + '/' + n)); }
    fs.rmSync(abs, { recursive: true, force: true });
    touched.push(...refs.unlink(root, 'doc', p));
  }
  touched.push(...refresh(root, base), ...syncInstructions(root));
  return { ok: true, usedBy: users, ...commit(root, touched, delMsg(root, 'docfolder.deleted', { name, type: t.name }), opts) };
}

function removeDoc(root, typeId, docId, opts = {}) {
  const d = docFile(root, typeId, docId);
  if (!d || d.type.ref || SPECIAL.has(path.basename(d.file)) || !TEXT.test(d.file) || !fs.existsSync(d.file)) return { ok: false, error: 'missing' };
  const refs = require('./references');
  const p = rel(root, d.file);
  const users = refs.users(root, 'doc', p);
  const name = docTitle(read(d.file) || '', d.file);
  fs.rmSync(d.file, { force: true });
  const base = path.resolve(root, d.type.path);
  const touched = [d.file, ...refs.unlink(root, 'doc', p), ...refresh(root, base), ...syncInstructions(root)];
  return { ok: true, usedBy: users, ...commit(root, touched, delMsg(root, 'doc.deleted', { name, type: d.type.name }), opts) };
}

/** Who points at a Doku-Typ, folder or document: skills, agents, rule sets, modules (a reference to a folder above counts too). */
function usedBy(root, ref) {
  const p = inside(root, ref);
  if (!p) return [];
  const hits = list => cleanRefs(list).some(r => r === p || p.startsWith(r + '/'));
  const out = [];
  try { for (const [id, v] of Object.entries(require('./skills').readConfig(root).skills || {})) if (hits(v.docs)) out.push({ kind: 'skill', name: id }); } catch { /* none */ }
  try {
    const { loadAgentFile } = require('./agents');
    for (const a of require('./workflows').agents(root)) if (hits(loadAgentFile(path.join(root, a.file)).meta['uses-docs'])) out.push({ kind: 'agent', name: a.name });
  } catch { /* none */ }
  try { for (const r of require('./rules').list(root)) if (hits(r.docs)) out.push({ kind: 'rules', name: r.name }); } catch { /* none */ }
  try {
    const m = require('./modules');
    const flat = l => l.flatMap(x => [x, ...flat(x.subs)]);
    for (const x of flat(m.tree(root))) { const one = m.one(root, x.id); if (one.ok && hits(one.docs)) out.push({ kind: 'module', name: x.name }); }
  } catch { /* none */ }
  return out;
}

module.exports = { removeType, removeFolder, removeDoc, typeFacts, options, refOf, usedBy, cleanRefs, config, dir, types, typeOne, docOne, folderOf, planType, createType, planFolder, addFolder, planDoc, addDoc, moveItem, planDocText, save, saveAsPreset, presets, parseText, renderData, preview,
  search, recent, setRoot, setExtra, refresh, syncInstructions, instructions, PRESETS };
