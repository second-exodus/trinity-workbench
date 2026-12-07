'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const { projectDir } = require('./setup-detect');

/**
 * Setup v3, step 3: which of the project's files belong to which puzzle (entwicklung/design/setup-v3.html,
 * „Vorhandene Dateien verknüpfen“). Nothing is copied or moved: Trinity links what is there.
 *
 *   trinity-memory/project/map.json
 *   { "version": 1,
 *     "puzzles": { "rules":  { "write": "trinity:trinity-brain/rules",
 *                              "read":  ["projekt:.github/instructions/*.instructions.md"],
 *                              "part":  [{ "file": "projekt:CLAUDE.md", "mode": "block" }] } },
 *     "ignore": ["projekt:notes-alt.md"] }
 *
 *   write  where Trinity puts new files of this kind (one)
 *   read   the project's own files of this kind, read where they are (many; patterns with * and **)
 *   part   a file of the project in which Trinity keeps only a marked block (block) or a JSON part (merge)
 *   base   "trinity:" = Trinity's own folder, "projekt:" = the project folder
 *
 * The kinds that already honour config.json → folders.<kind> (rules, conventions, modules) follow a changed
 * write at once (applyFolders). The other kinds read map.json once their modules learn it (Bauplan: later).
 */

// area: brain = reusable, can be shared · memory = this project only · own = Trinity's own state
const KINDS = [
  { id: 'rules', area: 'brain', dir: p => path.join(p.brainDir, 'rules'), folder: 'rules' },
  { id: 'rule-templates', area: 'brain', dir: p => path.join(p.templatesDir, 'rules') },
  { id: 'conventions', area: 'brain', dir: p => path.join(p.brainDir, 'conventions'), folder: 'conventions' },
  { id: 'skills', area: 'brain', dir: p => path.join(p.brainDir, 'skills'), folder: 'skills' },
  { id: 'prompts', area: 'brain', dir: p => path.join(p.brainDir, 'prompts') },
  { id: 'agents', area: 'brain', dir: p => path.join(p.brainDir, 'agents'), folder: 'agents' },
  { id: 'agent-roles', area: 'brain', dir: p => path.join(p.templatesDir, 'agent-roles') },
  { id: 'workflows', area: 'brain', dir: p => path.join(p.brainDir, 'agents', 'workflows') },
  { id: 'hooks', area: 'brain', dir: p => path.join(p.brainDir, 'hooks'), folder: 'hooks' },
  { id: 'mcp', area: 'brain', dir: p => path.join(p.brainDir, 'mcp') },
  { id: 'task-types', area: 'brain', dir: p => path.join(p.templatesDir, 'task-types') },
  { id: 'docs', area: 'memory', dir: p => path.join(p.memoryDir, 'docs') },
  { id: 'tasks', area: 'memory', dir: p => path.join(p.memoryDir, 'project', 'tasks'), folder: 'tasks' },
  { id: 'modules', area: 'memory', dir: p => path.join(p.memoryDir, 'modules'), folder: 'modules' },
  { id: 'assets', area: 'memory', dir: p => path.join(p.memoryDir, 'assets') },
  { id: 'look', area: 'own', dir: p => p.themesDir },
  { id: 'tools', area: 'own', dir: p => path.join(p.brainDir, 'tools') },
  { id: 'pages', area: 'own', dir: p => path.join(p.memoryDir, 'overview') },
  { id: 'fokus', area: 'own', dir: p => path.join(p.memoryDir, 'fokus') },
  { id: 'face', area: 'own', dir: p => path.join(p.brainDir, 'face') },
];

// how the manual analysis finds a kind: patterns below the project folder; part = Trinity keeps a block there
const RULES = {
  rules: { read: ['AGENTS.md', 'GEMINI.md', '.github/copilot-instructions.md', '.github/instructions/*.instructions.md', '.claude/rules/*.md', '.cursorrules', '.cursor/rules/*', '.windsurfrules', 'SOUL.md'], part: [['CLAUDE.md', 'block']] },
  skills: { read: ['.claude/skills/*/SKILL.md', '.agents/skills/*/SKILL.md'] },
  // what is called with / and only carries a text is a prompt (Brain › Prompts, lib/prompts.js), not a skill
  prompts: { read: ['.claude/commands/*.md', '.github/prompts/*.prompt.md'] },
  // an agent in a folder of its own (.claude/agents/<name>/agent.md) too, as the import finds it (lib/puzzle-import.js)
  agents: { read: ['.claude/agents/*.md', '.claude/agents/*/*.md', '.github/agents/*.md', '.github/chatmodes/*.md'] },
  hooks: { part: [['.claude/settings.json', 'merge', text => /"hooks"\s*:/.test(text)]] },
  mcp: { part: [['.mcp.json', 'merge'], ['.vscode/mcp.json', 'merge']] },
  'task-types': { read: ['.github/ISSUE_TEMPLATE/*.md', '.github/ISSUE_TEMPLATE/*.yml'] },
  docs: { read: ['docs/**/*.md', 'README.md', 'CONTRIBUTING.md', 'ARCHITECTURE.md'] },
};
// Markdown files that no rule took, looked for here (the setup offers to link or ignore them)
const LOOSE_IN = ['', '.github', '.claude'];
const LOOSE_SKIP = new Set(['readme.md', 'changelog.md', 'license.md', 'code_of_conduct.md', 'security.md']);

const slash = s => s.split(path.sep).join('/');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const entries = d => { try { return fs.readdirSync(d); } catch { return []; } };

const fileOf = root => paths(root).projectDir && path.join(paths(root).projectDir, 'map.json');

/** "trinity:x" / "projekt:x" → absolute; a bare path counts as projekt:. */
function resolve(root, ref) {
  const m = /^(trinity|projekt):(.*)$/.exec(String(ref || ''));
  const base = m && m[1] === 'trinity' ? root : projectDir(root).dir;
  return path.resolve(base, m ? m[2] : String(ref || ''));
}
const ref = (base, rel) => `${base}:${slash(rel)}`;

/** The write folder of every kind as Trinity has it today (config.folders included), as trinity: refs. */
function defaults(root) {
  const p = paths(root), folders = (readJson(p.projectConfigFile) || {}).folders || {};
  return Object.fromEntries(KINDS.map(k => {
    const set = k.folder && typeof folders[k.folder] === 'string' && folders[k.folder].trim();
    const abs = set ? path.resolve(root, set) : k.dir(p);
    return [k.id, ref('trinity', path.relative(root, abs))];
  }));
}

// ── patterns: * = one name, ** = any depth; only files ──
function rx(seg) { return new RegExp('^' + seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'); }
function expand(base, pattern) {
  const segs = pattern.split('/'), out = [];
  const walk = (dir, i, rel) => {
    if (i === segs.length) return;
    const s = segs[i], last = i === segs.length - 1;
    if (s === '**') {
      walk(dir, i + 1, rel);
      for (const n of entries(dir)) if (!n.startsWith('.') && n !== 'node_modules' && isDir(path.join(dir, n))) walk(path.join(dir, n), i, rel ? `${rel}/${n}` : n);
      return;
    }
    const names = s.includes('*') ? entries(dir).filter(n => rx(s).test(n)) : entries(dir).filter(n => n.toLowerCase() === s.toLowerCase());
    for (const n of names) {
      const f = path.join(dir, n), r = rel ? `${rel}/${n}` : n;
      if (last) { if (!isDir(f)) out.push(r); } else if (isDir(f)) walk(f, i + 1, r);
    }
  };
  walk(base, 0, '');
  return out;
}

function ownPointer(file) {
  try { return /<!-- trinity:(zeiger\b|rules )/.test(fs.readFileSync(file, 'utf8').slice(0, 8000)); } catch { return false; }
}

/**
 * The manual analysis: what the file rules find in the project folder.
 * → { kinds: { rules: { read: [{ ref, files }], part: [{ ref, mode }] } … }, loose: ['notes.md' …], linked: n }
 */
function scan(root) {
  const host = projectDir(root).dir, kinds = {}, taken = new Set();
  for (const [id, r] of Object.entries(RULES)) {
    const read = [], part = [];
    for (const pat of r.read || []) {
      // Trinity's own pointer files (install-into.js writes .claude/skills/trinity-*/SKILL.md) and its rule copies are not the project's puzzles
      const files = expand(host, pat).filter(f => !ownPointer(path.join(host, f)));
      if (files.length) { read.push({ ref: ref('projekt', pat), files: files.length }); files.forEach(f => taken.add(f.toLowerCase())); }
    }
    for (const [file, mode, test] of r.part || []) {
      const f = path.join(host, file);
      if (!fs.existsSync(f) || isDir(f)) continue;
      if (test && !test(fs.readFileSync(f, 'utf8'))) continue;
      part.push({ ref: ref('projekt', file), mode });
      taken.add(file.toLowerCase());
    }
    if (read.length || part.length) kinds[id] = { read, part };
  }
  const loose = [];
  for (const d of LOOSE_IN) {
    for (const n of entries(path.join(host, d))) {
      const rel = d ? `${d}/${n}` : n;
      if (!/\.md$/i.test(n) || LOOSE_SKIP.has(n.toLowerCase()) || taken.has(rel.toLowerCase()) || isDir(path.join(host, rel))) continue;
      loose.push(rel);
    }
  }
  return { kinds, loose, linked: Object.keys(kinds).length };
}

/** The saved map, or null. */
function read(root) {
  const m = readJson(fileOf(root));
  return m && typeof m === 'object' ? { version: 1, puzzles: {}, ignore: [], ...m } : null;
}

/** A map from the scan (or an AI proposal in the same shape) with every kind's default write folder. */
function fromScan(root, found = scan(root)) {
  const def = defaults(root), puzzles = {};
  for (const k of KINDS) {
    const f = found.kinds[k.id] || {};
    puzzles[k.id] = { write: def[k.id], read: (f.read || []).map(r => r.ref || r), part: (f.part || []).map(p => ({ file: p.ref || p.file, mode: p.mode })) };
  }
  return { version: 1, puzzles, ignore: [] };
}

const OK_REF = /^(trinity|projekt):[^\0]{1,300}$/;
/** Keep only well-formed entries: known kinds, refs with a base, no way out of the project with "..". */
function clean(map) {
  const out = { version: 1, puzzles: {}, ignore: [] };
  const good = r => typeof r === 'string' && OK_REF.test(r) && !r.split(':').slice(1).join(':').split('/').includes('..');
  for (const k of KINDS) {
    const e = map && map.puzzles && map.puzzles[k.id];
    if (!e) continue;
    out.puzzles[k.id] = {
      write: good(e.write) ? e.write : undefined,
      read: (Array.isArray(e.read) ? e.read : []).filter(good).slice(0, 50),
      part: (Array.isArray(e.part) ? e.part : []).filter(p => p && good(p.file) && ['block', 'merge'].includes(p.mode)).slice(0, 20),
    };
    if (!out.puzzles[k.id].write) delete out.puzzles[k.id].write;
  }
  out.ignore = (Array.isArray(map && map.ignore) ? map.ignore : []).filter(good).slice(0, 200);
  return out;
}

/** Save the map; a changed write folder of rules / conventions / modules goes into config.folders too. */
function save(root, map) {
  const m = clean(map), f = fileOf(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(m, null, 2) + '\n', 'utf8');
  applyFolders(root, m);
  return m;
}

function applyFolders(root, map) {
  const p = paths(root), cfg = readJson(p.projectConfigFile) || {}, def = defaultsWithout(root);
  const folders = { ...(cfg.folders || {}) };
  let changed = false;
  for (const k of KINDS.filter(x => x.folder)) {
    const w = map.puzzles[k.id] && map.puzzles[k.id].write;
    if (!w) continue;
    const rel = slash(path.relative(root, resolve(root, w)));
    if (w === def[k.id]) { if (folders[k.folder]) { delete folders[k.folder]; changed = true; } }
    else if (folders[k.folder] !== rel) { folders[k.folder] = rel; changed = true; }
  }
  if (!changed) return;
  cfg.folders = folders;
  if (!Object.keys(folders).length) delete cfg.folders;
  fs.mkdirSync(path.dirname(p.projectConfigFile), { recursive: true });
  fs.writeFileSync(p.projectConfigFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}
// the program's own folders, without config.folders
function defaultsWithout(root) {
  const p = paths(root);
  return Object.fromEntries(KINDS.map(k => [k.id, ref('trinity', path.relative(root, k.dir(p)))]));
}

// ── Einstellungen › <Puzzle> › Ordner: one kind's folders, changed after the setup ──
// Paths in and out are relative to the project folder (what the person sees); in map.json they keep their base.

const SHOWN = ['rules', 'conventions', 'skills', 'agents', 'hooks', 'mcp', 'modules', 'tasks', 'docs'];
const hostOf = root => projectDir(root).dir;
const shown = (root, abs) => slash(path.relative(hostOf(root), abs)) || '.';
/** An absolute folder as a ref: trinity: when it lies in Trinity's folder, projekt: otherwise. */
function refOf(root, abs) {
  const inRoot = path.relative(root, abs);
  return !inRoot.startsWith('..') && !path.isAbsolute(inRoot) ? ref('trinity', inRoot) : ref('projekt', path.relative(hostOf(root), abs));
}
const tidy = rel => String(rel || '').trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
/** A path the person typed (relative to the project folder) → absolute, or null when it leaves the project. */
function typed(root, rel) {
  const v = tidy(rel);
  if (!v || path.isAbsolute(v) || /^[a-z]:/i.test(v) || v.split('/').includes('..')) return null;
  return path.resolve(hostOf(root), v);
}
const countIn = d => entries(d).filter(n => !n.startsWith('.') && n !== 'REGISTRY.md').length;

/** The write folder Trinity uses today for a kind (mcp and docs keep their own setting). */
function writeDir(root, kind) {
  if (kind === 'mcp') return require('./mcp').dir(root);
  if (kind === 'docs') return path.resolve(root, require('./documentation').dir(root));
  return resolve(root, defaults(root)[kind]);
}

/** One kind: { kind, write: { path, count }, read: [{ path, count, folder }], part: [{ path, mode }], canMove } */
function entry(root, kind) {
  if (!SHOWN.includes(kind)) return null;
  const e = ((read(root) || {}).puzzles || {})[kind] || {};
  const w = writeDir(root, kind);
  const one = r => {
    const abs = resolve(root, r), base = r.startsWith('trinity:') ? root : hostOf(root);
    const folder = isDir(abs);
    const count = folder ? countIn(abs) : r.includes('*') ? expand(base, slash(path.relative(base, abs))).length : fs.existsSync(abs) ? 1 : 0;
    return { path: shown(root, abs), count, folder };
  };
  return {
    kind, write: { path: shown(root, w), count: countIn(w) }, canMove: kind !== 'docs',
    read: (e.read || []).map(one), part: (e.part || []).map(x => ({ path: shown(root, resolve(root, x.file)), mode: x.mode })),
  };
}

/** The map as it is, or one built from what Trinity has today (no setup v3 yet). */
const current = root => read(root) || { version: 1, puzzles: Object.fromEntries(KINDS.map(k => [k.id, { write: defaults(root)[k.id], read: [], part: [] }])), ignore: [] };

function store(root, map, commit, message, more = []) {
  save(root, map);
  const r = require('./flows').saved(root, commit, [...more, fileOf(root), paths(root).projectConfigFile], 'trinity: ' + message, false);
  return { committed: !!r.committed, error: r.error || null };
}

/** „Gelesen aus“: the list of paths (relative to the project), patterns with * allowed. */
function setRead(root, kind, list, { commit = false } = {}) {
  if (!SHOWN.includes(kind)) return { ok: false, error: 'kind' };
  const refs = [];
  for (const x of (Array.isArray(list) ? list : []).map(String).slice(0, 50)) {
    const v = tidy(x);
    if (!v) continue;
    if (!typed(root, v.replace(/\*/g, '_'))) return { ok: false, error: 'outside', path: x };
    refs.push(v.includes('*') ? ref('projekt', v) : refOf(root, path.resolve(hostOf(root), v)));
  }
  const map = current(root);
  map.puzzles[kind] = { write: defaults(root)[kind], part: [], ...(map.puzzles[kind] || {}), read: [...new Set(refs)] };
  const r = store(root, map, commit, require('./i18n').commitMsg(root, 'map.read', { kind }));
  return { ok: true, committed: r.committed, error: r.error, entry: entry(root, kind) };
}

/** What a change of „Neues in“ would touch: the names in the old folder, those already in the new one. */
function planWrite(root, kind, to) {
  if (!SHOWN.includes(kind) || kind === 'docs') return { error: 'kind' };
  const dest = typed(root, to);
  if (!dest) return { error: 'outside' };
  const from = writeDir(root, kind);
  if (path.resolve(from) === path.resolve(dest)) return { error: 'same' };
  const inside = (a, b) => { const r = path.relative(b, a); return !r.startsWith('..') && !path.isAbsolute(r); };
  // two kinds never write into the same folder or one inside the other
  for (const k of SHOWN.filter(x => x !== kind && x !== 'docs')) {
    const o = writeDir(root, k);
    if (inside(dest, o) || inside(o, dest)) return { error: 'taken', other: k, path: shown(root, o) };
  }
  // what Trinity delivered into the brain (.delivered.json) stays where the next update puts it again
  const brain = paths(root).brainDir;
  const ours = new Set(Object.keys(require('./library').delivered(root)).map(k => path.join(brain, k))
    .filter(f => inside(f, from) && path.resolve(f) !== path.resolve(from)).map(f => path.relative(from, f).split(path.sep)[0]));
  const names = entries(from).filter(n => !n.startsWith('.') && n !== 'REGISTRY.md' && !ours.has(n));
  return { error: '', from, to: dest, names, delivered: ours.size, clash: names.filter(n => fs.existsSync(path.join(dest, n))) };
}

/**
 * Change „Neues in“. take = move what lies in the old folder along (the kind's own move where it has one, else git mv);
 * otherwise everything stays where it is and the old folder becomes a read source (rules keep their files by path).
 */
function setWrite(root, kind, to, { take = false, commit = false } = {}) {
  const p = planWrite(root, kind, to);
  if (p.error) return { ok: false, error: p.error, other: p.other, path: p.path };
  if (take && p.clash.length) return { ok: false, error: 'exists', names: p.clash };
  if (kind === 'mcp' && !take && p.names.length) return { ok: false, error: 'mcp-take' };   // MCP keeps one folder
  const msg = require('./i18n').commitMsg(root, 'map.write', { kind, dir: shown(root, p.to) });
  const map = current(root);
  const e = map.puzzles[kind] = { write: defaults(root)[kind], read: [], part: [], ...(map.puzzles[kind] || {}) };
  const rootRel = slash(path.relative(root, p.to));
  const own = { rules: () => require('./rules').setDir(root, rootRel), conventions: () => require('./conventions').setDir(root, rootRel), mcp: () => require('./mcp').setDir(root, rootRel) };
  const touched = [];
  if (own[kind] && (take || kind === 'mcp')) {
    const r = own[kind]();
    if (!r.ok) return r;
    touched.push(p.from, p.to);
  } else if (take) {
    fs.mkdirSync(p.to, { recursive: true });
    for (const n of p.names) {
      const a = path.join(p.from, n), b = path.join(p.to, n);
      try { require('node:child_process').execFileSync('git', ['mv', slash(path.relative(root, a)), slash(path.relative(root, b))], { cwd: root, stdio: 'ignore' }); } catch { fs.renameSync(a, b); }
      touched.push(a, b);
    }
    try { if (p.names.length && !entries(p.from).length) fs.rmdirSync(p.from); } catch { /* keep */ }
  } else if (p.names.length) {
    if (kind === 'rules') {
      // each rule keeps its file by path; set after the folder changed, else the path would count as the standard one
      const rl = require('./rules');
      const keep = rl.list(root).map(r => [r.id, rl.fileOf(root, r.id)]).filter(([, f]) => path.resolve(path.dirname(path.dirname(f))) === path.resolve(p.from));
      e.write = refOf(root, p.to);
      save(root, map);
      for (const [id, f] of keep) touched.push(rl.setCustomPath(root, id, slash(path.relative(root, f))));
    }
  }
  // the old folder is read from now on when something stays in it (liegen lassen, or what Trinity delivered)
  if (kind !== 'mcp' && countIn(p.from) > 0) e.read = [...new Set([...(e.read || []), refOf(root, p.from)])];
  if (kind !== 'mcp') e.write = refOf(root, p.to);
  const s = store(root, map, commit, msg, touched.filter(Boolean));
  return { ok: true, moved: take ? p.names.length : 0, kept: take ? 0 : p.names.length, committed: s.committed, error: s.error, entry: entry(root, kind) };
}

/** The project's files under „Gelesen aus“ per kind, patterns expanded (for Trinity's knowledge, ai-know.js). */
function linked(root, max = 20) {
  const m = read(root), out = [];
  for (const kind of SHOWN) {
    const files = [];
    for (const r of ((m && m.puzzles[kind]) || {}).read || []) {
      const abs = resolve(root, r), base = r.startsWith('trinity:') ? root : hostOf(root);
      if (isDir(abs)) continue;   // a folder of Trinity's own kind: the kind lists it itself
      const found = r.includes('*') ? expand(base, slash(path.relative(base, abs))).map(x => path.join(base, x)) : fs.existsSync(abs) ? [abs] : [];
      files.push(...found.map(x => shown(root, x)));
    }
    if (files.length) out.push({ kind, files: [...new Set(files)].slice(0, max) });
  }
  return out;
}

/** Folders a kind reads besides its write folder („Gelesen aus“ entries that are folders), absolute. */
function readDirs(root, kind) {
  const e = ((read(root) || {}).puzzles || {})[kind] || {};
  return (e.read || []).map(r => resolve(root, r)).filter(isDir);
}


module.exports = { KINDS, RULES, SHOWN, defaults, scan, expand, read, save, fromScan, clean, resolve, fileOf, entry, setRead, planWrite, setWrite, readDirs, linked };
