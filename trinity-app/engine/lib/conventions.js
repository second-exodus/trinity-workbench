'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { paths } = require('./paths.js');
const flows = require('./flows.js');

/**
 * Konventionen: the project's own agreements on how something is done here. A convention is
 * an item of the brain like a skill, an agent or a rule set — defined in parts (a heading and a
 * text each) — and applies only where it is referenced: "these conventions are to be kept".
 * Modules (and their sub-modules), agents, skills and rule sets reference them.
 *
 * One folder per convention: <conventions>/<id>/CONVENTION.md. <conventions> defaults to
 * <brain>/conventions and can be moved in the project config (… "folders": { "conventions": … }).
 *
 *   ---
 *   name: Test-IDs
 *   description: Wie Test-IDs aussehen.
 *   tags: [Tests]
 *   applies: ["tests/**"]       optional: the paths it is for, from the start folder (as a rule set's applies)
 *   everywhere: true            optional: it is for all work in the project
 *   status: draft               a draft, like every puzzle: no AI gets it until a person says yes (approve);
 *                               the older draft: true and the tag "draft" are read as it and written as it
 *   origin: "…"                 any other line of the head (origin, license …) is kept as written
 *   ---
 *   ## Regel
 *   Jeder Test hat eine ID im Format TC-<Modul>-<Nr>.
 *
 *   ## Beispiele
 *   gut: TC-LOGIN-004 · schlecht: login_test_4
 *
 * Where it is referenced:
 *   MODULE.md      conventions: [test-ids]          (a sub-module also keeps its parents' ones)
 *   agent          uses-conventions: [test-ids]
 *   skill          trinity-memory/project/skills.json → skills.<id>.conventions
 *   RULES.md       conventions: [test-ids]
 * Each of them lists the paths in Trinity's "Nutzt" part, so the AI opens and keeps them.
 * A convention with applies or everywhere also reaches the AI without anyone naming it: the part
 * `trinity:conventions` in every instruction file (CLAUDE.md, copilot-instructions.md …, see instructions()
 * below) lists it — always, or with its paths. A project without modules needs nothing else.
 *
 * A rule is one list line: "- <rule>. · level: must · <source>" (level and source optional, see splitRule below).
 * A draft convention (status: draft) goes to no AI — not in "Nutzt" (targets), not in the instruction files
 * (instructions), not as a suggestion at a module — until approve() says yes; no deletes it (git keeps it).
 * A draft (the conventions reader writes one, trinity-brain/agents/trinity-conventions-reader.md): rules that start
 * with "- [ ] " are open. decide() turns one into a rule ("- …", yes) or takes it out (no); with none open the
 * convention is done. Brain › Konventionen shows the open ones with ja / nein.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE = 'CONVENTION.md';
const GLOB = /^[\w.*?/{}[\],!@+-]{1,200}$/;   // as a rule set's applies (lib/rules.js)
const BEGIN = '<!-- trinity:conventions (verwaltet von Trinity, nicht von Hand ändern) -->';
const END = '<!-- /trinity:conventions -->';

const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const rel = (root, f) => slash(path.relative(root, f));

function dir(root) {
  const set = (readJson(paths(root).projectConfigFile).folders || {}).conventions;
  return typeof set === 'string' && set.trim() ? path.resolve(root, set.trim()) : paths(root).conventionsDir;
}
// the folder, then the folders under „Gelesen aus“ (Einstellungen › Konventionen › Ordner)
const dirs = root => [dir(root), ...require('./puzzle-map').readDirs(root, 'conventions')];
const fileOf = (root, id) => dirs(root).map(d => path.join(d, id, FILE)).find(f => fs.existsSync(f)) || path.join(dir(root), id, FILE);

// ── the file ──

// the fields Trinity reads; every other line of the head stays as written (extra)
const KNOWN = ['name', 'description', 'tags', 'applies', 'everywhere', 'status', 'draft'];

function clean(input) {
  const allTags = Array.isArray(input?.tags) ? [...new Set(input.tags.map(line).filter(Boolean))] : [];
  // a draft written the old way (draft: true, or the tag "draft") becomes status: draft — the tag goes
  const legacy = input?.draft === true || input?.draft === 'true' || allTags.some(g => g.toLowerCase() === 'draft');
  const tags = allTags.filter(g => g.toLowerCase() !== 'draft').slice(0, 20);
  const extra = (Array.isArray(input?.extra) ? input.extra : [])
    .filter(e => Array.isArray(e) && /^[\w-]+$/.test(String(e[0])) && !KNOWN.includes(String(e[0])))
    .map(([k, v]) => [String(k), String(v ?? '')]);
  const parts = (Array.isArray(input?.parts) ? input.parts : [])
    .map(p => ({ title: line(p?.title).slice(0, 120), text: String(p?.text ?? '').replace(/\r\n/g, '\n').trim() }))
    .filter(p => p.title || p.text);
  // one path or glob per line (a brace glob keeps its commas)
  const applies = (Array.isArray(input?.applies) ? input.applies : String(input?.applies || '').split('\n'))
    .map(g => line(g).replace(/\\/g, '/')).filter(g => g && GLOB.test(g));
  const everywhere = input?.everywhere === true || input?.everywhere === 'true';
  return { name: line(input?.name).slice(0, 80), description: line(input?.description).slice(0, 300), tags, parts, applies: [...new Set(applies)].slice(0, 50), everywhere,
    status: legacy ? 'draft' : line(input?.status).slice(0, 40), extra };
}

/** A draft: status draft (clean() turns draft: true and the tag "draft" into it). */
const isDraft = c => !!c && c.status === 'draft';

function parse(src) {
  const text = String(src || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const head = {}, extra = [];
  let last = null;
  if (m) for (const l of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(l);
    if (!kv) {
      // a line of the key above (a YAML list "  - a", a folded value): a known list takes its items, any other key keeps it
      if (last && l.trim()) {
        const item = /^\s*-\s+(.*)$/.exec(l);
        if (KNOWN.includes(last) && item) head[last] = [...(Array.isArray(head[last]) ? head[last] : []), item[1].trim().replace(/^["']|["']$/g, '')];
        else if (!KNOWN.includes(last)) extra[extra.length - 1][1] += '\n' + l;
      }
      continue;
    }
    last = kv[1];
    if (!KNOWN.includes(kv[1])) { extra.push([kv[1], kv[2]]); continue; }
    // JSON as Trinity writes it; a list typed by hand ([a, b]) or a plain value also counts
    try { head[kv[1]] = JSON.parse(kv[2]); }
    catch { head[kv[1]] = /^\[.*\]$/.test(kv[2]) ? kv[2].slice(1, -1).split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : kv[2]; }
  }
  const body = m ? text.slice(m[0].length) : text;
  const chunks = body.split(/^(?=## )/m);
  const parts = [];
  // text before the first heading (an older free-text convention) becomes a part without heading
  const lead = chunks[0].replace(/^#\s+.*\n?/m, '').trim();
  if (lead) parts.push({ title: '', text: lead });
  for (const c of chunks.slice(1)) {
    const h = /^## (.+)\n?/.exec(c);
    parts.push({ title: line(h[1]), text: c.slice(h[0].length).trim() });
  }
  const title = /^#\s+(.+)$/m.exec(chunks[0]);
  return clean({ name: head.name || (title ? title[1] : ''), description: head.description, tags: Array.isArray(head.tags) ? head.tags : head.tags ? [head.tags] : [], parts,
    applies: Array.isArray(head.applies) ? head.applies : head.applies ? [head.applies] : [], everywhere: head.everywhere,
    status: head.status, draft: head.draft, extra });
}

function render(c) {
  const x = clean(c);
  const head = ['---', `name: ${JSON.stringify(x.name)}`, `description: ${JSON.stringify(x.description)}`];
  if (x.tags.length) head.push(`tags: ${JSON.stringify(x.tags)}`);
  if (x.applies.length) head.push(`applies: ${JSON.stringify(x.applies)}`);
  if (x.everywhere) head.push('everywhere: true');
  if (x.status) head.push(`status: ${x.status}`);
  // as written: an empty value or one that continues on the next lines (a YAML list) has no space after the colon
  for (const [k, v] of x.extra) head.push(`${k}:${v && !v.startsWith('\n') ? ' ' : ''}${v}`);
  head.push('---');
  // a part of a template has only its heading
  const body = x.parts.map(p => (p.title ? `## ${p.title}` : '') + (p.title && p.text ? '\n\n' : '') + p.text).join('\n\n');
  return head.join('\n') + '\n\n' + body.trim() + '\n';
}

// ── the list ──

/** A convention's applies as seen from the start folder (one written from Trinity's folder is moved over). */
function hostApplies(root, c) {
  const H = require('./host-paths');
  return { ...c, applies: [...new Set(c.applies.map(g => H.hostGlob(root, g)).filter(Boolean))] };
}

/** Every convention: { id, name, description, tags, parts, applies, everywhere, file }. */
function list(root) {
  const found = [];
  for (const d of dirs(root)) {
    try { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && ID.test(e.name) && fs.existsSync(path.join(d, e.name, FILE)) && !found.some(x => x.id === e.name)) found.push({ id: e.name, f: path.join(d, e.name, FILE) }); } catch { /* not there */ }
  }
  return found
    .map(e => { const src = fs.readFileSync(e.f, 'utf8'); return { id: e.id, ...hostApplies(root, parse(src)), file: rel(root, e.f), open: openRules(src) }; })
    .map(c => ({ ...c, name: c.name || c.id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Who keeps a convention: modules, agents, skills and rule sets that reference it. */
function usedBy(root, id) {
  const out = [];
  try {
    const modules = require('./modules');
    const walk = l => {
      for (const m of l) {
        let own = [];
        try { own = modules.parse(root, fs.readFileSync(path.join(root, m.folder, modules.FILE), 'utf8')).conventions || []; } catch { /* no MODULE.md */ }
        if (own.includes(id)) out.push({ kind: 'module', name: m.name, id: m.id });
        walk(m.subs);
      }
    };
    walk(modules.tree(root));
  } catch { /* none */ }
  try {
    const { loadAgentFile } = require('./agents');
    for (const a of require('./workflows').agents(root)) {
      const meta = loadAgentFile(path.join(root, a.file)).meta;
      if ((Array.isArray(meta['uses-conventions']) ? meta['uses-conventions'] : []).includes(id)) out.push({ kind: 'agent', name: a.name });
    }
  } catch { /* none */ }
  try {
    for (const [sid, v] of Object.entries(require('./skills').readConfig(root).skills || {})) if ((v.conventions || []).includes(id)) out.push({ kind: 'skill', name: sid });
  } catch { /* none */ }
  try {
    for (const r of require('./rules').list(root)) if ((r.conventions || []).includes(id)) out.push({ kind: 'rules', name: r.name });
  } catch { /* none */ }
  try { out.push(...require('./references').extra(root, 'convention', id)); } catch { /* none */ }
  return out;
}

/**
 * One convention with who keeps it and, for its applies, the files they match (as module paths, registry.codeFiles:
 * { found: [{ rel, sentence, missing }], more }, paths from Trinity's folder). all: every file, not only the first ones.
 */
function one(root, id, { all = false } = {}) {
  const c = list(root).find(x => x.id === id);
  if (!c) return { ok: false, error: 'missing' };
  let code = null;
  if (c.applies.length) {
    try {
      const reg = require('./registry'), H = require('./host-paths');
      code = reg.codeFiles(root, c.applies.map(g => H.rootGlob(root, g)), all ? 5000 : reg.settings(root).files);
    } catch { /* shown as text */ }
  }
  return { ok: true, ...c, usedBy: usedBy(root, id), code };
}

// ── a rule line: "- [ ] <rule> · level: <level> · <source>" ──
//
// The rule is one sentence and ends with its mark (. ! ? …); the first " · " after that mark starts what follows:
// an optional "level: <word>" (how binding the rule is: must, should, A, B … — the project's own words) and the
// source. A middle dot inside the rule ("Mnemorya · Second Exodus") stays in the rule, and a line that ends with
// its sentence mark is the rule alone. Only a rule without any sentence mark ends at the last " · ".
// "- [ ] " = open (a draft rule), "- " = decided.

const SEP = ' · ';
const END_SEP = /[.!?…]["'”»)\]]?( · )/g;
const LEVEL = /^level:\s*(\S.{0,39})$/i;
const ENDS = /[.!?…]["'”»)\]]?$/;

/** "<rule> · level: must · src" → { text, level, source }. */
function splitRule(s) {
  const str = String(s || '').trim();
  let at = -1;
  for (const m of str.matchAll(END_SEP)) { at = m.index + m[0].length - SEP.length; break; }
  // a line that ends with its sentence mark and has nothing after it is the rule alone
  if (at < 0 && !ENDS.test(str)) at = str.lastIndexOf(SEP);
  if (at < 0) return { text: str, level: '', source: '' };
  const rest = str.slice(at + SEP.length).split(SEP).map(x => x.trim());
  const i = rest.findIndex(x => LEVEL.test(x));
  const level = i >= 0 ? LEVEL.exec(rest[i])[1].trim() : '';
  if (i >= 0) rest.splice(i, 1);
  return { text: str.slice(0, at).trim(), level, source: rest.filter(Boolean).join(SEP) };
}

/**
 * One rule as its line, the way splitRule reads it back: a rule with a middle dot of its own gets its full stop,
 * so where the source starts stays clear.
 */
function ruleLine({ text, level = '', source = '', open = false, indent = '' }) {
  let t = line(text);
  if (t.includes(SEP) && !ENDS.test(t)) t += '.';
  return `${indent}- ${open ? '[ ] ' : ''}${t}${level ? SEP + 'level: ' + line(level) : ''}${source ? SEP + line(source) : ''}`;
}

const RULE = /^(\s*)- (\[ \] )?(.+)$/;
/** Every rule line of a part's text: [{ open, text, level, source }] (a list item is a rule). */
function rulesOf(text) {
  const out = [];
  for (const l of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = RULE.exec(l);
    if (m) out.push({ open: !!m[2], ...splitRule(m[3]) });
  }
  return out;
}

// ── a draft: the open rules and the decision per rule ──

const OPEN = /^(\s*)- \[ \] (.+)$/;
/** The open rules in file order: [{ n, text, level, source }] (splitRule). */
function openRules(src) {
  const out = [];
  for (const l of String(src || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = OPEN.exec(l);
    if (m) out.push({ n: out.length, ...splitRule(m[2]) });
  }
  return out;
}

/** One open rule decided: yes → it is a rule ("- …"), no → it goes. all: every open rule the same way. */
function decide(root, id, n, yes, { commit = false, all = false } = {}) {
  const file = fileOf(root, id);
  let src; try { src = fs.readFileSync(file, 'utf8'); } catch { return { ok: false, error: 'missing' }; }
  const crlf = src.includes('\r\n');
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let k = -1, hit = 0;
  const out = [];
  for (const l of lines) {
    const m = OPEN.exec(l);
    if (m) k++;
    if (m && (all || k === Number(n))) { hit++; if (yes) out.push(m[1] + '- ' + m[2]); continue; }
    out.push(l);
  }
  if (!hit) return { ok: false, error: 'open' };
  fs.writeFileSync(file, out.join(crlf ? '\r\n' : '\n'), 'utf8');
  const c = one(root, id);
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, c.open && c.open.length ? 'conv.decide' : 'conv.done', { name: c.name, n: c.open ? c.open.length : 0 }), false);
  return { ok: true, convention: c, committed: !!r.committed };
}

// ── save, rename, remove ──

function gitMove(root, from, to) {
  mkdirp(path.dirname(to));
  try { execFileSync('git', ['mv', rel(root, from), rel(root, to)], { cwd: root, stdio: 'ignore' }); return; } catch { /* not tracked */ }
  fs.renameSync(from, to);
}

/**
 * The id a convention gets: the one it has (a new name keeps it, so references stay valid), else the id asked for
 * (an import or a link that must keep its id), else from its name.
 */
const idFor = (c, was, want = '') => was || String(want || '').trim() || flows.toTaskSlug(c.name).slice(0, 60) || 'konvention';

/** Can this (cleaned) convention be saved? '' or why not (cv.err.<reason>). save() asks the same. want: the id asked for. */
function validate(root, c, was = null, want = '') {
  if (!c.name) return 'name';
  const id = idFor(c, was, want);
  if (!ID.test(id)) return !was && String(want || '').trim() ? 'id' : 'name';
  if (!was && dirs(root).some(d => fs.existsSync(path.join(d, id)))) return 'exists';
  if (was && !fs.existsSync(fileOf(root, was))) return 'missing';
  // a path it applies to lies in the project (the start folder)
  if ((c.applies || []).some(g => require('./host-paths').hostGlob(root, g) === null)) return 'outside';
  return '';
}

/**
 * Save a convention. input.id: the id a new one gets (else from its name); an existing one keeps its id.
 * An existing one keeps its status and the other lines of its head unless input names them (status '' = no draft).
 * hooks false: a quiet write (an import of many) — no "saved" hook fires. message: the commit message's key.
 */
function save(root, input, { commit = false, was = null, hooks = true, message = 'conv' } = {}) {
  const before = was ? list(root).find(x => x.id === was) : null;
  const c = clean({ ...input, status: input?.status !== undefined || input?.draft !== undefined ? input.status : before?.status,
    extra: input?.extra !== undefined ? input.extra : before?.extra });
  const want = was ? '' : input?.id;
  const bad = validate(root, c, was, want);
  if (bad) return { ok: false, error: bad };
  const id = idFor(c, was, want);
  const file = fileOf(root, id);
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, render(hostApplies(root, c)), 'utf8');
  // the part in the instruction files follows (its name, paths or scope may have changed)
  const touched = [file, ...refreshUsers(root, id), ...syncInstructions(root)];
  const r = flows.saved(root, commit, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, message, { name: c.name }), false);
  if (hooks) try { require('./hooks').fire(root, 'saved', { art: 'convention', element: id, datei: rel(root, file) }); } catch { /* hooks never break saving */ }
  return { ok: true, convention: one(root, id), committed: !!r.committed, error: r.error || null };
}

function remove(root, id, { commit = false, message = 'conv.removed' } = {}) {
  const c = list(root).find(x => x.id === id);
  if (!c) return { ok: false, error: 'missing' };
  const users = usedBy(root, id);
  fs.rmSync(path.join(dir(root), id), { recursive: true, force: true });
  // out of the pick lists of agents, skills, rule sets, roles and modules (their "Nutzt" part follows)
  let unlinked = [];
  try { unlinked = require('./references').unlink(root, 'convention', id); } catch { /* the deletion stands */ }
  const touched = [fileOf(root, id), ...unlinked, ...refreshUsers(root, id, users), ...syncInstructions(root)];
  const r = flows.saved(root, commit, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, message, { name: c.name }), false);
  return { ok: true, committed: !!r.committed, error: r.error || null };
}

/** A draft convention decided: yes → it applies and goes to the AIs (the line status: draft goes), no → it is deleted (git keeps it). */
function approve(root, id, yes, { commit = false } = {}) {
  const c = list(root).find(x => x.id === id);
  if (!c) return { ok: false, error: 'missing' };
  if (!isDraft(c)) return { ok: false, error: 'draft' };
  if (!yes) return { ...remove(root, id, { commit, message: 'conv.dropped' }), dropped: true };
  return save(root, { ...c, status: '' }, { was: id, commit, message: 'conv.approved' });
}

/** The modules that reference it get their "Nutzt" part renewed (its name or its existence changed). */
function refreshUsers(root, id, users = usedBy(root, id)) {
  const ids = users.filter(u => u.kind === 'module').map(u => u.id);
  if (!ids.length) return [];
  try { return require('./modules').refreshUses(root, ids); } catch { return []; }
}

// ── Vorlagen: which parts a new convention brings (a template is a convention with empty parts) ──

/** Offered until the project saves a template of the same id. */
const BUILT_IN = [{ id: 'regel', name: 'Rule with examples', description: 'What applies, why, and what it looks like.', tags: [],
  parts: [{ title: 'Rule', text: '' }, { title: 'Why', text: '' }, { title: 'Examples', text: '' }] }];
const templatesDir = root => path.join(paths(root).templatesDir, 'conventions');

function templates(root) {
  let files = [];
  try { files = fs.readdirSync(templatesDir(root)).filter(f => f.endsWith('.md') && ID.test(f.slice(0, -3))); } catch { /* none yet */ }
  const own = files.map(f => ({ id: f.slice(0, -3), ...parse(fs.readFileSync(path.join(templatesDir(root), f), 'utf8')), file: rel(root, path.join(templatesDir(root), f)) }));
  const builtIn = BUILT_IN.map(c => require('./builtins').convention(c, require('./builtins').langOf(root))).filter(b => !own.some(o => o.id === b.id)).map(b => ({ ...b, builtIn: true, file: '' }));
  return [...own, ...builtIn].map(x => ({ ...x, name: x.name || x.id })).sort((a, b) => a.name.localeCompare(b.name));
}

function saveTemplate(root, input, { commit = false, was = null } = {}) {
  const c = clean(input);
  if (!c.name) return { ok: false, error: 'name' };
  const id = was || flows.toTaskSlug(c.name).slice(0, 60);
  if (!ID.test(id)) return { ok: false, error: 'name' };
  const file = path.join(templatesDir(root), id + '.md');
  if (!was && fs.existsSync(file)) return { ok: false, error: 'exists' };
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, render(c), 'utf8');
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'conv.tpl', { name: c.name }), false);
  return { ok: true, template: templates(root).find(x => x.id === id), committed: !!r.committed, error: r.error || null };
}

function removeTemplate(root, id, { commit = false } = {}) {
  const file = path.join(templatesDir(root), id + '.md');
  if (!ID.test(id) || !fs.existsSync(file)) return { ok: false, error: 'missing' };
  fs.rmSync(file, { force: true });
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'conv.tpl.removed', { name: id }), false);
  return { ok: true, committed: !!r.committed, error: r.error || null };
}

// ── the folder: moved with its files, the project config remembers it ──

function setDir(root, want, { commit = false } = {}) {
  const relWant = String(want || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const to = relWant ? path.resolve(root, relWant) : path.join(paths(root).brainDir, 'conventions');
  const back = path.relative(root, to), inHost = path.relative(paths(root).host, to);
  if (!back || !inHost || inHost.startsWith('..') || path.isAbsolute(inHost)) return { ok: false, error: 'outside' };
  const from = dir(root);
  const touched = [];
  if (path.resolve(from) !== path.resolve(to)) {
    let ids = [];
    try { ids = fs.readdirSync(from, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { /* nothing yet */ }
    if (ids.some(id => fs.existsSync(path.join(to, id)))) return { ok: false, error: 'exists' };
    for (const id of ids) { gitMove(root, path.join(from, id), path.join(to, id)); touched.push(path.join(from, id), path.join(to, id)); }
    try { if (!fs.readdirSync(from).length) fs.rmdirSync(from); } catch { /* keep */ }
  }
  const cfgFile = paths(root).projectConfigFile;
  const cfg = readJson(cfgFile);
  const folders = { ...(cfg.folders || {}) };
  if (path.resolve(to) === path.resolve(paths(root).brainDir, 'conventions')) delete folders.conventions; else folders.conventions = slash(back);
  if (Object.keys(folders).length) cfg.folders = folders; else delete cfg.folders;
  mkdirp(path.dirname(cfgFile));
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  touched.push(cfgFile);
  // every "Nutzt" part names the paths: the modules that keep one follow, and the part in the instruction files
  try { touched.push(...require('./modules').refreshUses(root, require('./modules').tree(root).map(m => m.id))); } catch { /* no modules */ }
  touched.push(...syncInstructions(root));
  const r = flows.saved(root, commit, [...new Set(touched)], 'trinity: ' + require('./i18n').commitMsg(root, 'conv.dir', { dir: slash(back) }), false);
  return { ok: true, dir: slash(back), committed: !!r.committed, error: r.error || null };
}

// ── the part in the instruction files: conventions that apply everywhere or to paths, without anyone naming them ──

/** How a convention reaches the AI on its own: 'everywhere', 'files' (its applies) or '' (only where it is named). */
const scopeOf = c => (c.everywhere ? 'everywhere' : (c.applies || []).length ? 'files' : '');

/**
 * The part's text in the work language, '' when no convention applies by itself. Paths are written from Trinity's
 * folder, like every path in Trinity's files (the pointer in the start folder says so).
 */
function instructions(root) {
  const all = list(root).filter(c => !isDraft(c) && scopeOf(c));
  if (!all.length) return '';
  const t = require('./i18n').forProject(root), H = require('./host-paths');
  const always = all.filter(c => c.everywhere), files = all.filter(c => !c.everywhere);
  const out = [`## ${t('cvai.title')}`, '', t('cvai.intro')];
  if (always.length) out.push('', t('cvai.always'), ...always.map(c => `- ${c.name}: ${c.file}`));
  if (files.length) out.push('', t('cvai.files'), ...files.map(c => `- ${c.name} (${c.applies.map(g => H.rootGlob(root, g)).join(', ')}): ${c.file}`));
  return out.join('\n');
}

function instructionFiles(root) { // the Cursor rule file is swapped for its conventions sibling
  return flows.listAgentInstructionFiles(root).map(f => (f.endsWith('trinity-workflow.mdc') ? path.join(path.dirname(f), 'trinity-conventions.mdc') : f));
}

/** Put the part into every instruction file (or take it out when no convention applies by itself). → files changed */
function syncInstructions(root) {
  const text = instructions(root);
  const { writeBlock } = require('./agent-files');
  const changed = [];
  for (const target of instructionFiles(root)) {
    try { if (writeBlock(target, BEGIN, END, text, { mdcHead: 'Conventions of this project' })) changed.push(target); } catch { /* the next sync */ }
  }
  return changed;
}

/** Where each referenced convention lives (relative to the project), for a "Nutzt" part. Unknown ids and drafts are skipped. */
function targets(root, ids) {
  const all = list(root).filter(c => !isDraft(c));
  return (ids || []).map(id => all.find(c => c.id === id)).filter(Boolean).map(c => ({ id: c.id, name: c.name, file: c.file }));
}

module.exports = { dir, setDir, list, one, openRules, splitRule, ruleLine, rulesOf, decide, approve, isDraft, instructions, instructionFiles, syncInstructions, scopeOf, hostApplies, BEGIN, END, usedBy, parse, render, clean, validate, idFor, save, remove, targets, templates, saveTemplate, removeTemplate, fileOf, FILE, ID };
