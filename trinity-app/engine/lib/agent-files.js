'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * Agent-Dateien: the files each AI reads first (CLAUDE.md, .github/copilot-instructions.md,
 * .cursor/rules/trinity-*.mdc, .windsurfrules, OpenClaw's AGENTS.md) and further files the team adds (AGENTS.md …).
 * Trinity keeps its parts in them between markers; everything outside is the project's own.
 *
 * Settings, for the whole team: <project>/agent-files.json
 *   { "paths": { "claude": "CLAUDE.md", "copilot": ".github/copilot-instructions.md",
 *                "cursor": ".cursor/rules", "windsurf": ".windsurfrules", "openclaw": "AGENTS.md" },   (cursor: a folder)
 *     "extra": [{ "id": "agents-md", "name": "AGENTS.md", "path": "AGENTS.md", "on": true }],
 *     "rules": ["projekt"] }       which rule sets are copied in; missing = all
 * Which AI systems are on stays in skills.json (skills-place); this page switches them.
 *
 * Rule sets reach Claude, Copilot and Cursor as files of their own (.claude/rules …, see rules.js).
 * Windsurf, OpenClaw, the extra files and the generic file have no such folder: they get the rule sets
 * copied in, as the part `trinity:own-rules`.
 */

const SYSTEMS = ['claude', 'copilot', 'cursor', 'windsurf', 'openclaw'];
const DEFAULTS = { claude: 'CLAUDE.md', copilot: '.github/copilot-instructions.md', cursor: '.cursor/rules', windsurf: '.windsurfrules', openclaw: 'AGENTS.md' };
const NAMES = { claude: 'Claude Code', copilot: 'GitHub Copilot', cursor: 'Cursor', windsurf: 'Windsurf', openclaw: 'OpenClaw' };
// characters a system reads of its file; the rest is cut off (OpenClaw: agents.defaults.bootstrapMaxChars)
const LIMITS = { openclaw: 20000 };
const CURSOR_FILE = 'trinity-workflow.mdc';   // the file in Cursor's folder the other parts are named after
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const BEGIN = '<!-- trinity:own-rules (verwaltet von Trinity, nicht von Hand ändern) -->';
const END = '<!-- /trinity:own-rules -->';
const ANY_PART = /<!-- trinity:([\w-]+)[^>]*-->[\s\S]*?<!-- \/trinity:\1 -->/g;

const slash = s => s.split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, f));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const configFile = root => path.join(paths(root).projectDir, 'agent-files.json');
/** A path inside the project, with forward slashes, or null. */
function safeRel(root, p) {
  const s = slash(line(p).replace(/\\/g, '/')).replace(/^\.\//, '').replace(/\/+$/, '');
  if (!s || path.isAbsolute(s) || /^[a-z]:/i.test(s) || s.split('/').includes('..')) return null;
  return path.resolve(root, s).startsWith(path.resolve(root)) ? s : null;
}
const slug = s => line(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'datei';

// ── settings ──

function read(root) {
  require('./ai-systems').apply(root);   // T-C3RC: AIs added as entries (trinity-brain/ai/<id>/KI.md) get their instruction file too
  const c = readJson(configFile(root), {});
  const out = { paths: { ...DEFAULTS }, extra: [], rules: Array.isArray(c.rules) ? c.rules.filter(x => ID.test(x)) : null };
  for (const k of SYSTEMS) { const p = c.paths && safeRel(root, c.paths[k] || ''); if (p) out.paths[k] = p; }
  const seen = new Set();
  for (const x of Array.isArray(c.extra) ? c.extra : []) {
    const p = safeRel(root, x && x.path);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.extra.push({ id: ID.test(x.id) ? x.id : slug(x.name || p), name: line(x.name).slice(0, 80) || path.basename(p), path: p, on: x.on !== false });
  }
  return out;
}

function assistant(root) {
  try { return JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).aiAssistant || 'claude-code'; } catch { return 'claude-code'; }
}
function systemsOn(root) {
  try { return require('./skills-place').readSettings(root).systems; } catch { return { claude: true }; }
}

/** The file of one built-in system (Cursor: the workflow file in its folder). */
function systemFile(root, k, cfg = read(root)) {
  return k === 'cursor' ? path.join(root, cfg.paths.cursor, CURSOR_FILE) : path.join(root, cfg.paths[k]);
}

/**
 * Every file Trinity keeps its parts in, with who reads it: the systems switched on, CLAUDE.md
 * whenever it exists, the generic file for the generic assistant, and the extra files switched on.
 * → [{ key, kind: 'system' | 'extra' | 'generic', system?, name, file }]
 */
function entries(root, cfg = read(root)) {
  const on = systemsOn(root);
  const out = SYSTEMS.filter(k => on[k]).map(k => ({ key: k, kind: 'system', system: k, name: NAMES[k], file: systemFile(root, k, cfg) }));
  const claude = systemFile(root, 'claude', cfg);
  if (fs.existsSync(claude) && !out.some(e => e.file === claude)) out.unshift({ key: 'claude', kind: 'system', system: 'claude', name: NAMES.claude, file: claude });
  if (assistant(root) === 'generic') out.push({ key: 'generic', kind: 'generic', name: 'ai-assistant', file: path.join(root, 'ai-assistant', 'instructions.md') });
  for (const x of cfg.extra) if (x.on && !out.some(e => e.file === path.join(root, x.path))) out.push({ key: 'x:' + x.id, kind: 'extra', name: x.name, file: path.join(root, x.path) });
  return out;
}

/** The files the parts go into (flows.listAgentInstructionFiles and every section module use this). */
const instructionFiles = root => entries(root).map(e => e.file);

// ── a part between markers ──

/** Put a block into a file (replace in place, else append), or take it out when text is ''. → changed? */
function writeBlock(file, begin, end, text, { dry = false, mdcHead = '' } = {}) {
  const cur = readOr(file) || '';
  const eol = /\r\n/.test(cur) ? '\r\n' : '\n';
  const block = text ? [begin, text, end].join('\n').split('\n').join(eol) : '';
  const b = cur.indexOf(begin), e = b >= 0 ? cur.indexOf(end, b) : -1;
  let next;
  if (b >= 0 && e >= 0) next = cur.slice(0, b) + block + cur.slice(e + end.length);
  else if (!text) return false;
  else if (file.endsWith('.mdc') && !cur) next = ['---', `description: ${mdcHead}`, 'alwaysApply: true', '---', '', block, ''].join(eol);
  else { const kept = cur.trimEnd(); next = (kept ? kept + eol + eol : '') + block + eol; }
  if (!text) next = next.replace(/(\r?\n){3,}/g, eol + eol).replace(/\s+$/, '') + (next.trim() ? eol : '');
  if (next === cur) return false;
  if (!dry) {
    if (!next.trim()) { try { fs.unlinkSync(file); } catch { /* gone */ } }
    else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, next, 'utf8'); }
  }
  return true;
}

/** What a file holds outside Trinity's parts (the project's own text). */
function ownText(text) {
  return String(text || '').replace(ANY_PART, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ── the part „Eigene Regeln“: rule sets copied into files without a rules folder ──

/**
 * The rule sets in the part: never a draft (lib/rules.js live). The ones chosen in Einstellungen › Agent-Dateien; without
 * a choice every rule set that goes to an AI — one sent to none of Claude, Copilot and Cursor while one of them is on
 * stays out (the project keeps it from the AIs), with none of them on its send cannot say anything, so it goes in.
 */
function chosenRules(root, cfg = read(root)) {
  const R = require('./rules');
  const all = R.list(root).filter(r => R.live(root, r));
  if (cfg.rules) return all.filter(r => cfg.rules.includes(r.id));
  const folders = R.enabled(root).length > 0;
  return all.filter(r => !folders || R.SYSTEMS.some(k => r.send[k].on));
}

function rulesText(root, cfg = read(root)) {
  const rules = require('./rules');
  const list = chosenRules(root, cfg);
  if (!list.length) return '';
  const t = require('./i18n').forProject(root);
  const L = [`## ${t('af.ai.title')}`, '', t('af.ai.text'), ''];
  for (const rs of list) {
    L.push(`### ${rs.name}`, '');
    // the patterns as every path in Trinity's files: from Trinity's folder (lib/rules.js copyGlobs)
    if (rs.applies.length) L.push(t('af.ai.applies', { globs: rules.copyGlobs(root, rs).join(', ') }), '');
    if (rs.description) L.push(rs.description, '');
    // the rule set's own sections, one heading level down (a kern rule set with what its need says about this project)
    L.push(rules.body(root, rules.forAi(root, rs)).replace(/^## /gm, '#### ').trim(), '');
  }
  return L.join('\n').replace(/\s+$/, '');
}

/** The files that get the copy: those without a rules folder of their own. */
function rulesTargets(root, cfg = read(root)) {
  return entries(root, cfg).filter(e => e.kind !== 'system' || !require('./rules').SYSTEMS.includes(e.system)).map(e => e.file);
}

/** Write the copy where it belongs, take it out of every other file. → files changed */
function syncRules(root, { dry = false } = {}) {
  const cfg = read(root);
  const text = rulesText(root, cfg);
  const want = new Set(rulesTargets(root, cfg));
  const changed = [];
  for (const file of new Set([...want, ...instructionFiles(root)])) {
    if (writeBlock(file, BEGIN, END, want.has(file) ? text : '', { dry })) changed.push(file);
  }
  return changed;
}

// ── the parts, and how far each file has them ──

const mdc = name => f => (f.endsWith(CURSOR_FILE) ? path.join(path.dirname(f), name) : f);
/** Trinity's parts: inside = the text stands in the file; ref = the file points to it. */
// mark: the name in the markers (<!-- trinity:<mark> … --> … <!-- /trinity:<mark> -->)
const PARTS = [
  { id: 'rules', mark: 'own-rules' },
  { id: 'workflow', mark: 'workflow', lib: './flows', file: f => f },
  { id: 'skills', mark: 'skills', lib: './skills', file: mdc('trinity-skills.mdc') },
  { id: 'language', mark: 'language', lib: './languages', file: mdc('trinity-language.mdc') },
  { id: 'workspaces', mark: 'workspaces', file: mdc('trinity-workspaces.mdc') },
  { id: 'assets', mark: 'assets', lib: './assets-ai', file: mdc('trinity-assets.mdc') },
  { id: 'docs', ref: true, mark: 'documentation', lib: './documentation', file: mdc('trinity-docs.mdc') },
  { id: 'conventions', ref: true, mark: 'conventions', lib: './conventions', file: mdc('trinity-conventions.mdc') },
  { id: 'project', ref: true, mark: 'project-docs', lib: './project-docs', file: mdc('trinity-project.mdc') },
  { id: 'registry', ref: true, mark: 'registry-pointer', lib: './registry', file: f => (f.endsWith('.mdc') ? path.join(path.dirname(f), 'trinity-registry.mdc') : f) },
];

const norm = s => String(s || '').replace(/\r\n/g, '\n').trim();
/** The text between a part's markers, or null when the part is not in the file. */
function inner(text, mark) {
  const m = String(text || '').match(new RegExp(`<!-- trinity:${mark}(?: [^>]*)? -->([\\s\\S]*?)<!-- /trinity:${mark} -->`));
  return m ? m[1] : null;
}

/** One part in one file: 'ok' (there and current), 'old', 'missing', or 'none' (nothing to write). */
function cell(root, part, entry, ctx) {
  if (part.id === 'workspaces') {
    // written by apply-workspaces; missing here while another file has it (Cursor as main AI: .cursorrules)
    if (inner(readOr(part.file(entry.file)), part.mark) !== null) return 'ok';
    if (entry.file.endsWith('.mdc') && inner(readOr(path.join(root, '.cursorrules')), part.mark) !== null) return 'ok';
    if (ctx.wsAny === undefined) ctx.wsAny = instructionFiles(root).some(f => inner(readOr(f), part.mark) !== null);
    return ctx.wsAny ? 'missing' : 'none';
  }
  if (part.id === 'rules') {
    if (!ctx.rules.length) return 'none';
    if (entry.kind === 'system' && ctx.ruleSystems.includes(entry.system)) {
      // Claude, Copilot, Cursor: a file of their own per rule set
      const all = ctx.rules.every(rs => { const t = ctx.ruleTargets(rs).find(x => x.system === entry.system); return t && t.on && fs.existsSync(path.join(root, t.path)); });
      return all ? 'ok' : 'missing';
    }
    const have = inner(readOr(entry.file), part.mark);
    return have === null ? 'missing' : norm(have) === norm(ctx.rulesText) ? 'ok' : 'old';
  }
  const lib = ctx.lib(part.lib);
  if (!lib) return 'none';
  const file = part.file(entry.file);
  if (part.id === 'registry') {
    if (!ctx.registryOld) ctx.registryOld = new Set((lib.syncInstructions(root, { dry: true }) || []).map(f => path.resolve(f)));
    const there = inner(readOr(file), part.mark) !== null;
    return !there ? 'missing' : ctx.registryOld.has(path.resolve(file)) ? 'old' : 'ok';
  }
  const want = ctx.text(part);
  const have = inner(readOr(file), part.mark);
  if (!want) return have === null ? 'none' : 'old';
  return have === null ? 'missing' : norm(have) === norm(want) ? 'ok' : 'old';
}

/** Where an AI keeps agents, skills, hooks and MCP servers, and how many there are. */
function extras(root, k) {
  const count = (dir, test) => { try { return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).filter(test).length; } catch { return 0; } };
  const out = {};
  const agentDirs = { claude: ['.claude/agents', e => e.isFile() && e.name.endsWith('.md')], copilot: ['.github/agents', e => e.isFile() && e.name.endsWith('.agent.md')],
    cursor: [read(root).paths.cursor, e => e.isFile() && /^agent-.+\.mdc$/.test(e.name)] };
  if (agentDirs[k]) out.agents = { path: agentDirs[k][0], n: count(...agentDirs[k]) };
  try {
    const sk = require('./skills-place').SYSTEMS[k];
    if (sk) out.skills = { path: sk.project, n: count(sk.project, e => !e.name.startsWith('.')) };
  } catch { /* none */ }
  try {
    const hs = require('./hook-sources').BUILT_IN.find(x => x.id === k);
    if (hs && hs.file) out.hooks = { path: hs.file.path, there: fs.existsSync(path.join(root, hs.file.path)) };
  } catch { /* none */ }
  try {
    const mt = require('./mcp').targets(root).find(x => x.id === k);
    if (mt) {
      const key = require('./mcp').TARGETS[k].key;
      const j = readJson(path.join(root, mt.path), {});
      const servers = key.reduce((o, x) => (o && o[x]) || null, j) || {};
      out.mcp = { path: mt.path, n: Object.keys(servers).length };
    }
  } catch { /* none */ }
  return out;
}

/** The whole picture for Brain › Agent-Dateien. */
function status(root) {
  const cfg = read(root);
  const rules = require('./rules');
  const libs = {};
  const texts = {};
  const ctx = {
    rules: chosenRules(root, cfg),
    ruleSystems: rules.SYSTEMS,
    ruleTargets: rs => rules.targets(root, rs),
    rulesText: rulesText(root, cfg),
    lib: id => { if (!(id in libs)) { try { libs[id] = require(id); } catch { libs[id] = null; } } return libs[id]; },
    text: p => { if (!(p.id in texts)) { try { texts[p.id] = ctx.lib(p.lib).instructions(root) || ''; } catch { texts[p.id] = ''; } } return texts[p.id]; },
  };
  const rows = entries(root, cfg).map(e => {
    const text = readOr(e.file);
    const own = ownText(text);
    return {
      key: e.key, kind: e.kind, system: e.system || null, name: e.name, path: rel(root, e.file), exists: text !== null,
      own: own.length, ownLines: own ? own.split('\n').length : 0,
      chars: text ? text.length : 0, limit: LIMITS[e.system] || 0,
      cells: Object.fromEntries(PARTS.map(p => [p.id, cell(root, p, e, ctx)])),
      extras: e.system ? extras(root, e.system) : {},
    };
  });
  let registry = null;
  try { registry = rel(root, require('./registry').settings(root).file); } catch { /* none */ }
  return { rows, parts: PARTS.map(p => ({ id: p.id, ref: !!p.ref })), registry, rules: ctx.rules.map(r => ({ id: r.id, name: r.name })) };
}

/** One file's text with Trinity's parts marked: [{ part: id | null, text }]. */
/** A file's text in pieces: own text and Trinity's parts by turns, own text first and last (may be ''). */
function pieces(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(new RegExp(ANY_PART.source, 'g'))) {
    out.push({ part: null, text: text.slice(at, m.index) }, { part: m[1], text: m[0] });
    at = m.index + m[0].length;
  }
  out.push({ part: null, text: text.slice(at) });
  return out;
}

/** The file of an entry, when relPath is one of the files Trinity keeps its parts in. */
function entryFile(root, relPath) {
  const p = safeRel(root, relPath);
  return p && instructionFiles(root).some(f => path.resolve(f) === path.resolve(root, p)) ? p : null;
}

function view(root, relPath) {
  const p = entryFile(root, relPath);
  if (!p) return { ok: false, error: 'missing' };
  const text = readOr(path.join(root, p));
  // id: the part's name on the page (PARTS id), the marker itself for parts not in PARTS (e.g. zeiger)
  const ids = Object.fromEntries(PARTS.map(x => [x.mark, x.id]));
  const list = pieces((text || '').replace(/\r\n/g, '\n')).map(x => (x.part ? { ...x, id: ids[x.part] || null } : x));
  return { ok: true, path: p, exists: text !== null, pieces: list };
}

/**
 * Save the own text of a file: own[i] is the text before Trinity's i-th part (the last one after
 * all parts). Trinity's parts are taken from the file as it is now, never from the page.
 */
function saveOwn(root, relPath, own, { commit = false } = {}) {
  const p = entryFile(root, relPath);
  if (!p) return { ok: false, error: 'missing' };
  const file = path.join(root, p);
  const cur = readOr(file);
  const eol = cur && cur.includes('\r\n') ? '\r\n' : '\n';
  const parts = pieces((cur || '').replace(/\r\n/g, '\n')).filter(x => x.part);
  if (!Array.isArray(own) || own.length !== parts.length + 1 || own.some(x => typeof x !== 'string')) return { ok: false, error: 'changed' };
  let next = '';
  own.forEach((text, i) => { next += text.replace(/\r\n/g, '\n') + (parts[i] ? parts[i].text : ''); });
  next = next.split('\n').join(eol);
  if (next === (cur || '')) return { ok: true, changed: false };
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, next, 'utf-8');
  const r = commitList(root, commit, [file], 'af.edit', { file: p });
  return { ok: true, changed: true, committed: r.committed, error: r.error };
}

// ── actions ──

/** Every part into every file. → files changed */
function syncAll(root) {
  const changed = [];
  for (const id of ['./flows', './skills', './languages', './documentation', './conventions', './project-docs', './linked-projects', './registry', './assets-ai']) {
    try { const r = require(id).syncInstructions(root); if (Array.isArray(r)) changed.push(...r); } catch { /* that part is not set up */ }
  }
  changed.push(...syncRules(root));
  return [...new Set(changed.map(f => path.resolve(f)))];
}

function commitList(root, commit, list, key, vars) {
  const r = require('./flows').saved(root, commit, [...new Set(list)], 'trinity: ' + require('./i18n').commitMsg(root, key, vars), false);
  return { committed: !!r.committed, error: r.error || null };
}

function sync(root, { commit = false } = {}) {
  const changed = syncAll(root);
  const r = changed.length ? commitList(root, commit, changed, 'af.sync') : {};
  return { ok: true, changed: changed.map(f => rel(root, f)), committed: !!r.committed, error: r.error || null };
}

/** Take Trinity's parts out of a file; the file goes when nothing else was in it. → changed? */
function strip(file) {
  const cur = readOr(file);
  if (cur === null || !new RegExp(ANY_PART.source).test(cur)) return false;
  const next = cur.replace(new RegExp(ANY_PART.source, 'g'), '').replace(/(\r?\n){3,}/g, '\n\n').trim();
  if (!ownText(next)) fs.unlinkSync(file); else fs.writeFileSync(file, next + '\n', 'utf8');
  return true;
}

/** Move a file (or Cursor's trinity-*.mdc files) to a new place; git mv when tracked. → touched */
function move(root, from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) return [];
  mkdirp(path.dirname(to));
  try { require('node:child_process').execFileSync('git', ['mv', '--', rel(root, from), rel(root, to)], { cwd: root, stdio: 'ignore' }); } catch { fs.renameSync(from, to); }
  return [from, to];
}

/**
 * Save the page: systems on/off, paths, extra files, which rule sets are copied in.
 * A changed path moves the file; a dropped or switched-off extra file loses Trinity's parts.
 * draft: { systems: { claude: true … }, paths: { … }, extra: [{ id?, name, path, on }], rules: [ids] | null }
 */
function save(root, draft, { commit = false } = {}) {
  const before = read(root);
  const next = { paths: { ...before.paths }, extra: [], rules: before.rules };
  for (const k of SYSTEMS) {
    if (draft?.paths?.[k] === undefined) continue;
    const p = safeRel(root, draft.paths[k]);
    if (!p) return { ok: false, error: 'outside', field: k };
    // Cursor: a folder; Claude, Copilot and OpenClaw: Markdown; Windsurf: any file
    const bad = k === 'cursor' ? /\.mdc?$/i.test(p) : ['claude', 'copilot', 'openclaw'].includes(k) && !/\.md$/i.test(p);
    if (bad) return { ok: false, error: 'type', field: k };
    next.paths[k] = p;
  }
  if (Array.isArray(draft?.extra)) {
    const ids = new Set();
    for (const x of draft.extra) {
      const p = safeRel(root, x && x.path);
      if (!p) return { ok: false, error: 'outside', field: 'extra' };
      // only the files of systems switched on count: AGENTS.md is OpenClaw's, and an extra file while OpenClaw is off
      const on = draft.systems || systemsOn(root);
      if (SYSTEMS.some(k => on[k] && next.paths[k] === p) || next.extra.some(e => e.path === p)) return { ok: false, error: 'twice', field: 'extra' };
      let id = ID.test(x.id) ? x.id : slug(x.name || path.basename(p));
      while (ids.has(id)) id += '-2';
      ids.add(id);
      next.extra.push({ id, name: line(x.name).slice(0, 80) || path.basename(p), path: p, on: x.on !== false });
    }
  } else next.extra = before.extra;
  if (draft && 'rules' in draft) next.rules = Array.isArray(draft.rules) ? [...new Set(draft.rules.filter(x => ID.test(x)))] : null;

  const touched = [];
  // moved files go along
  for (const k of SYSTEMS) {
    if (next.paths[k] === before.paths[k]) continue;
    if (k === 'cursor') {
      const from = path.join(root, before.paths.cursor);
      let names = [];
      try { names = fs.readdirSync(from).filter(n => /^trinity-.+\.mdc$/.test(n)); } catch { /* none */ }
      for (const n of names) touched.push(...move(root, path.join(from, n), path.join(root, next.paths.cursor, n)));
    } else touched.push(...move(root, path.join(root, before.paths[k]), path.join(root, next.paths[k])));
  }
  for (const x of before.extra) {
    const now = next.extra.find(e => e.id === x.id);
    if (now && now.path !== x.path && x.on) touched.push(...move(root, path.join(root, x.path), path.join(root, now.path)));
  }
  // the systems switched on and off: through skills-place, which also places the skills
  if (draft?.systems) {
    const place = require('./skills-place');
    const d = place.readSettingsDraft(root);
    d.systems = { ...d.systems, ...Object.fromEntries(SYSTEMS.map(k => [k, !!draft.systems[k]])) };
    place.apply(root, d, { commit: false });
    touched.push(require('./skills').configFile(root));
  }
  const c = { ...readJson(configFile(root), {}), paths: Object.fromEntries(SYSTEMS.filter(k => next.paths[k] !== DEFAULTS[k]).map(k => [k, next.paths[k]])), extra: next.extra };
  if (next.rules) c.rules = next.rules; else delete c.rules;
  if (!Object.keys(c.paths).length) delete c.paths;
  if (!c.extra.length) delete c.extra;
  mkdirp(path.dirname(configFile(root)));
  fs.writeFileSync(configFile(root), JSON.stringify(c, null, 2) + '\n', 'utf8');
  touched.push(configFile(root));
  // files no longer written: Trinity's parts out
  const now = new Set(instructionFiles(root).map(f => path.resolve(f)));
  for (const x of before.extra) {
    const f = path.resolve(root, (next.extra.find(e => e.id === x.id) || x).path);
    if (!now.has(f) && strip(f)) touched.push(f);
  }
  touched.push(...syncAll(root));
  const r = commitList(root, commit, touched, 'af.save');
  return { ok: true, settings: page(root), committed: r.committed, error: r.error };
}

/**
 * Take what CLAUDE.md says outside Trinity's parts into a rule set's description (made when
 * missing), so every AI reads it. Lines with @-imports stay in CLAUDE.md: only Claude follows them.
 */
function importClaude(root, { id = 'projekt', name = 'Projekt', commit = false } = {}) {
  if (!ID.test(id)) return { ok: false, error: 'id' };
  const file = systemFile(root, 'claude');
  const cur = readOr(file);
  if (cur === null) return { ok: false, error: 'missing' };
  const own = ownText(cur);
  const take = own.split('\n').filter(l => !/^@\S/.test(l.trim())).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!take) return { ok: false, error: 'empty' };
  const rules = require('./rules');
  const was = rules.list(root).find(r => r.id === id) || null;
  const rs = was ? { ...was } : { id, name, applies: [] };
  rs.description = [was && was.description, take].filter(Boolean).join('\n\n');
  const saved = rules.save(root, rs, { was: was ? id : null, commit: false });
  if (!saved.ok) return saved;
  // CLAUDE.md keeps Trinity's parts and the @-imports
  const eol = /\r\n/.test(cur) ? '\r\n' : '\n';
  const parts = [...cur.replace(/\r\n/g, '\n').matchAll(new RegExp(ANY_PART.source, 'g'))].map(m => m[0]);
  const imports = own.split('\n').filter(l => /^@\S/.test(l.trim()));
  const next = [imports.join('\n'), ...parts].filter(Boolean).join('\n\n').split('\n').join(eol) + eol;
  fs.writeFileSync(file, next, 'utf-8');
  const touched = [file, rules.fileOf(root, id), ...rules.targets(root, saved.rules).filter(t => t.on).map(t => path.join(root, t.path)), ...syncAll(root)];
  const r = commitList(root, commit, touched, 'af.import', { name: rs.name || name });
  return { ok: true, id, moved: take.split('\n').length, committed: r.committed, error: r.error };
}

/** Einstellungen › Agent-Dateien: everything the page shows. */
function page(root) {
  const cfg = read(root);
  const on = systemsOn(root);
  let prim = null;
  try { prim = require('./skills-place').primary(root); } catch { /* none */ }
  const claude = readOr(systemFile(root, 'claude', cfg));
  return {
    file: rel(root, configFile(root)),
    systems: SYSTEMS.map(k => ({ id: k, name: NAMES[k], on: !!on[k], primary: k === prim, path: cfg.paths[k], standard: DEFAULTS[k], folder: k === 'cursor', ownRules: require('./rules').SYSTEMS.includes(k) })),
    extra: cfg.extra,
    rules: require('./rules').list(root).map(r => ({ id: r.id, name: r.name, on: !cfg.rules || cfg.rules.includes(r.id) })),
    claudeOwn: claude === null ? 0 : ownText(claude).split('\n').filter(l => l.trim() && !/^@\S/.test(l.trim())).length,
  };
}

module.exports = { SYSTEMS, DEFAULTS, NAMES, BEGIN, END, read, entries, instructionFiles, systemFile, status, view, saveOwn, sync, syncAll, syncRules, rulesText, save, importClaude, page, ownText, configFile, writeBlock };
