'use strict';

const fs     = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path   = require('node:path');
const crypto = require('node:crypto');

const { paths } = require('./paths.js');
const { projectDir } = require('./setup-detect');

/**
 * Baseline: what every project should have so the AI works well – checked any time, not only in the setup.
 * One list, three places: the setup slide „Baseline“, the Übersicht (card + page) and the MCP tool trinity_baseline.
 * Concept: entwicklung/design/basis-ki.html (earlier basis-standards.html). Doc: trinity-app/docs/baseline.md.
 *
 *   setup/standards.json        Trinity's standards: always, or for some areas; level must/should/may; group know/rules/safe;
 *                               check = project paths that prove it; like = a name that means the same (found elsewhere → else);
 *                               probe = a check of its own (see PROBES); ai = the AI should be pointed to it;
 *                               make = a template and where it goes
 *   check(root, { lang })       every standard that counts for the project's areas, with its status:
 *                                 ok · thin (there, but still the template, placeholders or nearly empty) ·
 *                                 else (a file with that meaning lies somewhere else) · missing · no (chosen: not needed)
 *                               → { pct, counts, items, at }
 *   list(root, areas, lang)     the same items for the setup (areas chosen there); state there | missing stays for older callers
 *   apply(root, choices, vars)  per standard: make (write the template, never over an existing file) · suite · map (take the
 *                               file found elsewhere) · no · later; the choices land in trinity-memory/project/basis.json
 *   choose / mapTo / make       one standard at a time, for the Übersicht page and the MCP
 *
 * Templates: setup/standards/<lang>/<file> (text in the work language, every language of the app; a test checks it) or setup/standards/<file>
 * (no language). {{name}} and {{desc}} are filled in. A file made from a template is remembered by its hash: unchanged, it counts as thin.
 */

const LEVELS = ['must', 'should', 'may'];
const GROUPS = ['know', 'rules', 'safe'];
const WAYS = ['make', 'suite', 'map', 'no', 'later'];
const STATUS = ['ok', 'thin', 'else', 'missing', 'no'];
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const exists = f => { try { fs.accessSync(f); return true; } catch { return false; } };
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const nameIn = (n, lang) => (n && typeof n === 'object' ? n[lang] || n.en || n.de || '' : String(n || ''));
const slash = s => s.split(path.sep).join('/');
const hash = t => crypto.createHash('sha1').update(String(t).replace(/\r\n/g, '\n').trim()).digest('hex').slice(0, 16);

// the project's copy of Trinity, else the one this program carries (a project without trinity-app/ beside it)
function shipped(root) { return (readJson(path.join(paths(root).setupDir, 'standards.json')) || readJson(path.join(__dirname, '..', '..', 'setup', 'standards.json')) || { standards: [] }).standards; }
// per project a standard may have its own name, sentence, level, paths and „der KI nennen“ (Bereiche › Basis › a condition ›
// Bearbeiten, design bereiche-v5 part 3): trinity-memory/project/basis.json → edits; everything reads the standards here
function all(root) {
  let ed = {};
  try { ed = (readJson(fileOf(root)) || {}).edits || {}; } catch { /* no project */ }
  return shipped(root).map(s => {
    const e = ed[s.id];
    if (!e || typeof e !== 'object') return s;
    return { ...s, ...(e.name ? { name: e.name } : {}), ...(e.why ? { why: e.why } : {}), ...(LEVELS.includes(e.level) ? { level: e.level } : {}),
      ...(Array.isArray(e.check) && e.check.length ? { check: e.check } : {}), ...(typeof e.ai === 'boolean' ? { ai: e.ai } : {}), edited: true };
  });
}
const fileOf = root => path.join(paths(root).projectDir, 'basis.json');
const saved = root => readJson(fileOf(root)) || {};
function save(root, change) {
  fresh();
  const f = fileOf(root), prev = saved(root);
  const next = { ...prev, ...change(prev), at: new Date().toISOString() };
  mkdirp(path.dirname(f));
  fs.writeFileSync(f, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return slash(path.relative(root, f));
}
function areasOf(root) { const c = readJson(paths(root).projectConfigFile) || {}; return Array.isArray(c.areas) ? c.areas : []; }

const counts = (s, areas) => s.applies === 'always' || (Array.isArray(s.applies) && s.applies.some(a => areas.includes(a)));

function found(host, s, mapped) {
  return [...(mapped ? [mapped] : []), ...(s.check || [])].filter(rel => exists(path.join(host, rel)));
}

// ── thin: there, but not yet with content ───────────────────────────────────

const TEXT = /\.(md|markdown|mdx|txt|rst)$|(^|\/)README$/i;
const body = t => t.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
  .filter(l => l.trim() && !/^\s*(#|>)/.test(l) && !/^\s*\|?[\s:|-]+\|?\s*$/.test(l))
  .join(' ').replace(/\s+/g, ' ').trim();
/** A command the AI can run: a code block with a line that is not a comment, or `npm …`-like inline code. */
const CMD_INLINE = /`(npm|npx|yarn|pnpm|bun|node|deno|python3?|pip|poetry|uv|dotnet|go|cargo|make|docker|mvn|gradle|\.\/gradlew|powershell|pwsh|bash|sh|\.\/)\b[^`\n]*`/;
function hasCommand(text) {
  const blocks = String(text).match(/```[^\n]*\n([\s\S]*?)```/g) || [];
  if (blocks.some(b => b.split('\n').slice(1, -1).some(l => l.trim() && !/^\s*(#|\/\/|rem\b|::)/i.test(l)))) return true;
  return CMD_INLINE.test(String(text).replace(/```[\s\S]*?```/g, ''));
}
/** '' or why it is thin: template · placeholder · short · nocommand */
function thinOf(text, rel, s, madeHash) {
  if (text == null) return '';
  // an untouched template is thin only for a text the AI should read (a .gitignore template is already the real thing)
  if (madeHash && TEXT.test(rel) && hash(text) === madeHash) return 'template';
  if (/\{\{[^}\n]+\}\}/.test(text)) return 'placeholder';
  if (TEXT.test(rel) && body(text).length < (s.min || 120)) return 'short';
  return '';
}

// ── the setup section of a README ───────────────────────────────────────────

const SETUP_HEAD = /^(#{1,3})\s*(setup|install(ation|ing|ieren)?|getting started|quick ?start|loslegen|einrichten|befehle|commands|usage|development|entwicklung|build(ing)?|running|starten)\b[^\n]*$/im;
function setupSection(text) {
  const m = SETUP_HEAD.exec(text || '');
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = new RegExp('^#{1,' + m[1].length + '}\\s', 'm').exec(rest);
  return { head: m[0].replace(/^#+\s*/, '').trim(), text: end ? rest.slice(0, end.index) : rest };
}

// ── elsewhere: a file whose name means the same ─────────────────────────────

function candidates(host, root) {
  const out = [];
  const walk = (d, depth) => {
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (it.name === 'node_modules' || it.name === '.git' || it.name === '.cache') continue;
      const f = path.join(d, it.name);
      out.push({ rel: slash(path.relative(host, f)), base: it.name.replace(/\.[^.]+$/, '').toLowerCase(), dir: it.isDirectory() });
      if (it.isDirectory() && depth > 0 && !it.name.startsWith('.')) walk(f, depth - 1);
    }
  };
  walk(host, 0);
  for (const d of ['docs', 'doc', 'documentation', 'wiki', '.github']) walk(path.join(host, d), 2);
  try { walk(path.join(paths(root).memoryDir, 'docs'), 2); } catch { /* no memory */ }
  return out;
}

// ── probes: standards that are not one file ─────────────────────────────────

const fileInfo = (host, rel) => { try { const st = fs.statSync(path.join(host, rel)); return { size: st.size, changed: st.mtime.toISOString() }; } catch { return {}; } };

const PROBES = {
  setup(ctx, s) {
    const f = found(ctx.host, s, ctx.mapped);
    if (f.length) { const text = readText(path.join(ctx.host, f[0])) || ''; return { found: f, thin: thinOf(text, f[0], { ...s, min: 1 }, ctx.made) || (hasCommand(text) ? '' : 'nocommand') }; }
    const readme = (found(ctx.host, { check: ['README.md', 'readme.md', 'README'] }))[0];
    const sec = readme ? setupSection(readText(path.join(ctx.host, readme))) : null;
    if (sec) return { found: [readme], section: sec.head, thin: hasCommand(sec.text) ? '' : 'nocommand', peek: sec.text.trim().slice(0, 600) };
    return null;
  },
  doc(ctx, s, id) {
    let rel = '';
    try { const d = require('./project-docs').list(ctx.root).find(x => x.id === id); if (d && exists(path.resolve(ctx.root, d.path))) rel = slash(path.relative(ctx.host, path.resolve(ctx.root, d.path))); } catch { /* no project docs */ }
    const f = rel ? [rel] : found(ctx.host, s, ctx.mapped);
    if (!f.length) return null;
    return { found: f, thin: thinOf(readText(path.join(ctx.host, f[0])), f[0], { ...s, min: s.min || 300 }, ctx.made) };
  },
  product(ctx) {
    try {
      const p = require('./overview').project(ctx.root);
      const rel = slash(path.relative(ctx.host, p.files.description.abs));
      if (!exists(p.files.description.abs)) return null;
      return { found: [rel], thin: p.filled.product ? '' : 'short' };
    } catch { return null; }
  },
  registry(ctx) {
    const reg = require('./registry');
    let f = path.join(paths(ctx.root).memoryDir, 'REGISTRY.md');
    try { f = reg.settings(ctx.root).file || f; } catch { /* default place */ }
    if (!exists(f)) return null;
    // thin when Brain or Memory changed since it was written (the pointers in the instruction files belong to „Anweisungsdatei je KI“)
    // building the plan costs up to ~1.5 s in a big project: kept 30 s, every action here throws it away (fresh)
    let old = staleMemo.root === ctx.root && Date.now() - staleMemo.at < 30000 ? staleMemo.files : null;
    if (!old) {
      old = [];
      try {
        const pointers = new Set(reg.syncInstructions(ctx.root, { dry: true }).map(x => path.resolve(x)));
        old = reg.build(ctx.root, { check: true }).outdated.filter(x => !pointers.has(path.resolve(ctx.root, x)));
      } catch { /* not set up */ }
      staleMemo = { root: ctx.root, at: Date.now(), files: old };
    }
    return { found: [slash(path.relative(ctx.host, f))], thin: old.length ? 'stale' : '', stale: old };
  },
  ai(ctx) {
    let sys = [];
    try { sys = require('./ai-gets').aiGets(ctx.root); } catch { return null; }
    const files = sys.filter(x => x.file && x.file.exists).map(x => slash(path.relative(ctx.host, path.resolve(ctx.root, x.file.path))));
    if (!sys.length || files.length < sys.length) return files.length ? { found: files, thin: 'nofile', systems: sys.map(x => ({ name: x.name, ok: !!(x.file && x.file.exists) })) } : null;
    const old = sys.some(x => (x.parts || []).some(p => p.state === 'old' || p.state === 'missing'));
    return { found: files, thin: old ? 'old' : '', systems: sys.map(x => ({ name: x.name, ok: !(x.parts || []).some(p => p.state === 'old' || p.state === 'missing') })) };
  },
  // the project's own conventions (one folder each, lib/conventions.js) or rule sets; the rule sets trinity-core brings
  // (commit-format, small-steps …) are Trinity's, not the project's: with only those it is thin („kern“)
  conventions(ctx) {
    const p = paths(ctx.root);
    let n = 0;
    try { n = require('./conventions').list(ctx.root).length; } catch { /* none */ }
    let ids = [];
    try { ids = require('./rules').list(ctx.root).map(x => x.id); } catch { /* none */ }
    let kern = [];
    try { kern = require('./core').suite().parts.filter(x => x.kind === 'rules').map(x => x.name); } catch { /* none */ }
    const own = ids.filter(id => !kern.includes(id)).length;
    if (!n && !ids.length) return null;
    return { found: [slash(path.relative(ctx.host, n ? p.conventionsDir : p.rulesDir || p.conventionsDir))], thin: n || own ? '' : 'kern', meta: { conventions: n, rules: ids.length, own } };
  },
  // Puzzle-Regeln (lib/puzzle-rules.js): the project's own puzzles keep the rules; thin = some deviate
  puzzles(ctx) {
    let c = { puzzles: 0, deviations: [] };
    try { c = require('./puzzle-rules').check(ctx.root); } catch { /* no rules */ }
    const files = [...new Set(c.deviations.map(d => d.path))];
    return { found: [slash(path.relative(ctx.host, paths(ctx.root).projectConfigFile))], thin: files.length ? 'deviate' : '', stale: files.length ? files.slice(0, 8) : null, meta: { puzzles: c.puzzles, deviating: files.length } };
  },
};

// ── the check ────────────────────────────────────────────────────────────────

function template(root, s, lang) {
  if (!s.make) return null;
  const dir = path.join(paths(root).setupDir, 'standards');
  const f = s.make.plain ? path.join(dir, s.make.template) : [path.join(dir, lang, s.make.template), path.join(dir, 'en', s.make.template)].find(exists);
  return f && exists(f) ? fs.readFileSync(f, 'utf8') : null;
}

function instructionText(root) {
  try { return require('./agent-files').instructionFiles(root).map(f => readText(f) || '').join('\n'); } catch { return ''; }
}

/** One standard: what Trinity finds. */
function one(ctx, s, lang) {
  const choice = (ctx.saved.choices || {})[s.id] || '';
  const mapped = (ctx.saved.paths || {})[s.id] || '';
  const made = (ctx.saved.made || {})[s.id] || '';
  const c = { ...ctx, mapped, made };
  let r = null;
  if (s.probe) {
    const [kind, arg] = s.probe.split(':');
    r = PROBES[kind] ? PROBES[kind](c, s, arg) : null;
  } else {
    const f = found(ctx.host, s, mapped);
    if (f.length) {
      const file = path.join(ctx.host, f[0]);
      r = { found: f, thin: isDir(file) ? '' : thinOf(readText(file), f[0], s, made) };
    }
  }
  let status = r ? (r.thin ? 'thin' : 'ok') : 'missing', at = '';
  if (!r && s.like) {
    const re = new RegExp(s.like, 'i'), own = new Set(s.check || []);
    // a folder only stands for a standard that is a folder itself (docs/adr …)
    const dirs = (s.check || []).some(c => !/\.[a-z0-9]+$/i.test(c.split('/').pop()) && !/^readme$/i.test(c));
    const hit = ctx.cands().find(x => re.test(x.base) && (dirs || !x.dir) && !own.has(x.rel) && (!s.make || s.make.to !== x.rel));
    if (hit) { status = 'else'; at = hit.rel; }
  }
  if (choice === 'no' && status !== 'ok' && status !== 'thin') status = 'no';
  const rel = r ? r.found[0] : '';
  const linked = s.ai && rel ? r.found.some(f => ctx.instr().includes(f) || ctx.instr().includes(path.basename(f))) : null;
  const peekFrom = r && !r.peek && rel && !isDir(path.join(ctx.host, rel)) ? readText(path.join(ctx.host, rel)) : null;
  const tpl = !r ? template(ctx.root, s, lang) : null;
  return {
    id: s.id, name: nameIn(s.name, lang), why: nameIn(s.why, lang), edited: !!s.edited, level: LEVELS.includes(s.level) ? s.level : 'should',
    group: GROUPS.includes(s.group) ? s.group : 'know', applies: s.applies, status, state: r ? 'there' : 'missing',
    found: r ? r.found : [], abs: rel ? slash(path.join(ctx.host, rel)) : '', at, atAbs: at ? slash(path.join(ctx.host, at)) : '', reason: r ? r.thin || '' : '', section: r && r.section || '', systems: r && r.systems || null, stale: r && r.stale || null, meta: r && r.meta || null,
    linked, ai: !!s.ai, choice, suite: choice === 'suite' ? (ctx.saved.suites || {})[s.id] || '' : '', canMake: !!s.make || s.probe === 'registry', to: s.make ? s.make.to : '',
    // what „Anlegen“ leaves: ok for a file that is its template (.gitignore), thin for a text to fill
    makes: s.probe === 'registry' || (s.make && !TEXT.test(s.make.to || '')) ? 'ok' : 'thin', check: s.check || [],
    peek: (r && r.peek) || (peekFrom != null ? peekFrom.slice(0, 600) : tpl ? tpl.slice(0, 600) : ''), peekIs: r ? 'file' : tpl ? 'template' : '',
    ...(rel ? fileInfo(ctx.host, rel) : {}),
  };
}

function context(root) {
  const host = projectDir(root).dir;
  let cands = null, instr = null;
  return { root, host, saved: saved(root), cands: () => (cands = cands || candidates(host, root)), instr: () => (instr = instr == null ? instructionText(root) : instr) };
}
const ORDER = { missing: 0, else: 1, thin: 2, ok: 3, no: 4 };
function sum(items) {
  const c = Object.fromEntries(STATUS.map(k => [k, 0]));
  for (const i of items) c[i.status]++;
  const n = items.length - c.no;
  return { counts: c, pct: n ? Math.round(100 * c.ok / n) : 100 };
}

/** The Baseline of the project: { pct, counts, groups: { know: { pct, counts } … }, items, at } */
// the card, the page, the hints and the MCP ask within moments of each other: a check counts for a few seconds
let memo = { key: '', at: 0, value: null };
let staleMemo = { root: '', at: 0, files: null };
const fresh = () => { memo = { key: '', at: 0, value: null }; staleMemo = { root: '', at: 0, files: null }; };
function check(root, { lang = 'en', areas = areasOf(root) } = {}) {
  const key = root + '|' + lang + '|' + areas.join(',');
  if (memo.key === key && Date.now() - memo.at < 4000) return memo.value;
  memo = { key, at: Date.now(), value: checkNow(root, lang, areas) };
  return memo.value;
}
/**
 * For hints only (the Übersicht's „Was ansteht“): the last check when it is younger than five minutes. When it is older
 * than half a minute, a new one runs right after the answer is out, so the next call has it. The first call checks at once.
 */
let soon = null;
function checkLater(root, { lang = 'en' } = {}) {
  const areas = areasOf(root), key = root + '|' + lang + '|' + areas.join(',');
  if (memo.key !== key || !memo.value || Date.now() - memo.at > 300000) return check(root, { lang, areas });
  if (Date.now() - memo.at >= 30000 && !soon) soon = setImmediate(() => { soon = null; try { check(root, { lang, areas }); } catch { /* next time */ } });
  return memo.value;
}

function checkNow(root, lang, areas) {
  const ctx = context(root);
  const items = all(root).filter(s => counts(s, areas)).map(s => one(ctx, s, lang))
    .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  const groups = Object.fromEntries(GROUPS.map(g => [g, sum(items.filter(i => i.group === g))]));
  return { ...sum(items), groups, items, at: new Date().toISOString() };
}

/** For the setup: [{ id, name, why, level, applies, state, status, found, canMake, choice, … }] — must first. */
function list(root, areas = [], lang = 'en') { return check(root, { lang, areas }).items; }

/** Write the choices; create what is to be made. → { made: ['llms.txt'], kept: ['README.md'], mapped: [], file } */
function apply(root, choices = {}, { name = '', desc = '', lang = 'en' } = {}) {
  const host = projectDir(root).dir, made = [], kept = [], mapped = [], hashes = {}, maps = {};
  const byId = Object.fromEntries(all(root).map(s => [s.id, s]));
  const clean = {};
  let ctx = null;
  const picks = {};
  for (const [id, raw] of Object.entries(choices || {})) {
    // „Aus Suite“ in the setup names the suite: suite:<suites/name> → noted, taken over by hand later (Übersicht › Baseline)
    let way = raw;
    const m = /^suite:(suites\/[a-z0-9][a-z0-9-]*)$/.exec(String(raw || ''));
    if (m) { way = 'suite'; picks[id] = m[1]; }
    if (!byId[id] || !WAYS.includes(way)) continue;
    clean[id] = way;
    const s = byId[id];
    if (way === 'map') {
      ctx = ctx || context(root);
      const it = one(ctx, s, lang);
      if (it.status === 'else' && it.at) { maps[id] = it.at; mapped.push(it.at); }
      continue;
    }
    if (way !== 'make') continue;
    if (s.probe === 'registry') { fresh(); try { require('./registry').build(root); made.push('REGISTRY.md'); } catch { /* not set up */ } continue; }
    if (!s.make) continue;
    const to = path.resolve(host, s.make.to);
    if (path.relative(host, to).startsWith('..')) continue;
    if (exists(to) || found(host, s).length) { kept.push(s.make.to); continue; }
    const text = template(root, s, lang);
    if (text == null) continue;
    const filled = text.replace(/\{\{name\}\}/g, name).replace(/\{\{desc\}\}/g, desc);
    mkdirp(path.dirname(to));
    fs.writeFileSync(to, filled, 'utf8');
    hashes[id] = hash(filled);
    made.push(s.make.to);
  }
  const file = save(root, prev => ({
    choices: { ...(prev.choices || {}), ...clean },
    ...(Object.keys(hashes).length ? { made: { ...(prev.made || {}), ...hashes } } : {}),
    ...(Object.keys(maps).length ? { paths: { ...(prev.paths || {}), ...maps } } : {}),
    ...(Object.keys(picks).length ? { suites: { ...(prev.suites || {}), ...picks } } : {}),
  }));
  return { made, kept, mapped, file };
}

/** One choice from the Übersicht or the MCP: no · later · '' (take it back). */
function choose(root, id, way) {
  if (!all(root).some(s => s.id === id)) throw new Error(`Den Standard „${id}“ gibt es nicht.`);
  if (!['no', 'later', ''].includes(way)) throw new Error(`„${way}“ geht hier nicht: no, later oder leer.`);
  return save(root, prev => { const c = { ...(prev.choices || {}) }; if (way) c[id] = way; else delete c[id]; return { choices: c }; });
}

/** „Pfad zuordnen“: this file stands for the standard (a path inside the project). */
function mapTo(root, id, rel) {
  if (!all(root).some(s => s.id === id)) throw new Error(`Den Standard „${id}“ gibt es nicht.`);
  const host = projectDir(root).dir, abs = path.resolve(host, String(rel || ''));
  if (!rel || path.relative(host, abs).startsWith('..') || !exists(abs)) throw new Error(`„${rel}“ liegt nicht im Projekt.`);
  return save(root, prev => ({ paths: { ...(prev.paths || {}), [id]: slash(path.relative(host, abs)) }, choices: { ...(prev.choices || {}), [id]: 'map' } }));
}

/**
 * „Bearbeiten“ of one standard for this project: { name, why, level, check: [paths], ai } — what is left out keeps
 * Trinity's; null takes the project's own back. Paths lie inside the project. → the file written
 */
function edit(root, id, e) {
  if (!shipped(root).some(s => s.id === id)) throw new Error(`Den Standard „${id}“ gibt es nicht.`);
  if (e === null || e === undefined) return save(root, prev => { const x = { ...(prev.edits || {}) }; delete x[id]; return { edits: x }; });
  if (typeof e !== 'object') throw new Error('edit: { name, why, level, check, ai }');
  const line = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  const host = projectDir(root).dir, clean = {};
  if (line(e.name, 80)) clean.name = line(e.name, 80);
  if (line(e.why, 300)) clean.why = line(e.why, 300);
  if (LEVELS.includes(e.level)) clean.level = e.level;
  if (Array.isArray(e.check)) {
    const inside = p => p && !path.isAbsolute(p) && !path.relative(host, path.resolve(host, p)).startsWith('..');
    const c = [...new Set(e.check.map(p => slash(String(p || '').trim()).replace(/^\.\//, '')).filter(inside))].slice(0, 12);
    if (c.length) clean.check = c;
  }
  if (typeof e.ai === 'boolean') clean.ai = e.ai;
  return save(root, prev => ({ edits: { ...(prev.edits || {}), [id]: clean } }));
}

/** „Anlegen“ for one standard; the name and sentence come from the project. */
function make(root, id, lang = 'en') {
  let name = '', desc = '';
  try { const p = require('./overview').project(root); name = p.name; desc = p.description || ''; } catch { /* plain project */ }
  return apply(root, { [id]: 'make' }, { name, desc, lang });
}

// ── Aus Suite: which suites of trinity-internal fill a standard (entwicklung/design/baseline-suite.html) ──
//
// A suite fills a standard by its content (a convention or rule set fills „Konventionen“), by the name of a doc or
// asset (the standard's `like`, or the name of its file: docs/glossar → Glossar), or because whoever shared it marked
// it (manifest.baseline, contract 1.16; when set it is the whole list, so an untick also counts). Nothing is taken:
// the person looks at the suite in trinity-internal and takes it over there.

const RULE_KINDS = ['conventions', 'rules', 'rule-templates'];
const NAME_KINDS = ['docs', 'assets'];
const bare = p => path.basename(String(p || '')).replace(/^\./, '').replace(/\.[a-z0-9]+$/i, '').toLowerCase();

/** One part ({ kind, name, title?, path? }) → [{ id, how: 'content' | 'name' }]. */
function fillsOf(part, stds) {
  const out = [];
  if (!part || !part.kind) return out;
  const names = [part.name, part.title, bare(part.path)].filter(Boolean).map(x => String(x).toLowerCase());
  for (const s of stds) {
    if (s.probe === 'conventions' && RULE_KINDS.includes(part.kind)) { out.push({ id: s.id, how: 'content' }); continue; }
    if (!NAME_KINDS.includes(part.kind)) continue;
    const re = s.like ? new RegExp(s.like, 'i') : null;
    const files = (s.check || []).map(bare);
    if (names.some(n => (re && re.test(n)) || files.includes(n))) out.push({ id: s.id, how: 'name' });
  }
  return out;
}

/** A suite (item with parts, maybe baseline) → [{ id, how: 'content' | 'name' | 'marked', part }]. */
function suiteFills(suite, stds) {
  const auto = new Map();
  for (const p of (suite && suite.parts) || []) for (const f of fillsOf(p, stds)) if (!auto.has(f.id)) auto.set(f.id, { ...f, part: `${p.kind}/${p.name}` });
  const known = new Set(stds.map(s => s.id));
  if (!Array.isArray(suite && suite.baseline)) return [...auto.values()];
  return suite.baseline.filter(id => known.has(id)).map(id => auto.get(id) || { id, how: 'marked', part: '' });
}

/** For „Teilen › Suite“: what each part fills and every standard to mark by hand. */
function forShare(root, lang = 'en') {
  const stds = all(root);
  return { stds, standards: stds.map(s => ({ id: s.id, name: nameIn(s.name, lang), group: s.group || 'know' })) };
}
/** After a suite was shared: ask trinity-internal again. */
const freshSuites = () => { suiteMemo = { root: '', at: 0, value: null }; };

let suiteMemo = { root: '', at: 0, value: null };
/**
 * Every standard → the suites that fill it: { [id]: [{ id, name, topic, latest, description, how, part, mine }] }, the
 * suites of the project's areas first. Empty without a connected trinity-internal (the examples would mislead here).
 */
async function suites(root) {
  const platform = require('./platform');
  if (!platform.connection(root).url) return {};
  if (suiteMemo.root === root && Date.now() - suiteMemo.at < 60000) return suiteMemo.value;
  let list = [];
  try { const r = await platform.items(root, { kind: 'suites' }); list = r.error ? [] : r.items || []; } catch { list = []; }
  const stds = all(root), areas = areasOf(root), out = {};
  for (const x of list) {
    const mine = String(x.topic || '').split('/').some(seg => areas.includes(seg));
    for (const f of suiteFills(x, stds)) (out[f.id] = out[f.id] || []).push({ id: x.id, name: x.name, topic: x.topic || '', latest: x.latest, description: x.description || '', how: f.how, part: f.part, mine });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
  suiteMemo = { root, at: Date.now(), value: out };
  return out;
}

/** One action from the Übersicht or the MCP (trinity_baseline do): make · map · no · later · undo · sync. */
const ACTS = ['make', 'map', 'no', 'later', 'undo', 'sync', 'edit'];
function act(root, id, what, { path: rel = '', lang = 'en', edit: e } = {}) {
  if (what === 'edit') return { file: edit(root, id, e) };
  if (what === 'make') return make(root, id, lang);
  if (what === 'map') return { file: mapTo(root, id, rel) };
  if (['no', 'later', 'undo'].includes(what)) return { file: choose(root, id, what === 'undo' ? '' : what) };
  if (what === 'sync') { const changed = require('./agent-files').syncAll(root); fresh(); return { changed }; }
  throw new Error(`act: ${ACTS.join(', ')}`);
}

module.exports = { check, checkLater, list, apply, choose, mapTo, make, edit, act, ACTS, fillsOf, suiteFills, forShare, suites, freshSuites, all, hasCommand, setupSection, WAYS, LEVELS, GROUPS, STATUS };
