'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { paths } = require('./paths.js');

/**
 * Module findings: what the module cards say together that no single card shows (Memory › Module › „Abdeckung
 * prüfen“, `node trinity.js modules check`, GET /api/modules/findings). Reads only.
 *
 *   coverage    code files of the project no module names; files only a parent module takes (none of its sub-modules)
 *   overlap     a file named by two modules that are not one inside the other, with the owner the rule below gives
 *   cycle       modules that depend on each other through their „modules“ fields (Abhängigkeiten): a → b → a
 *   link        a relative link in a card's text that leads nowhere (module-links.js)
 *   card        what one card's own check says (modules.check, as a sentence through modules.say; its "link" warnings
 *               are left out, the link list above has them with a fix)
 *
 * Who owns a file several modules name (the ownership rule, docs/module.md):
 *   1. A sub-module before its parent: the deepest module wins. The parent names the folder, the sub-module its part;
 *      that is no overlap.
 *   2. Between modules that are not one inside the other, the more exact path wins: a file named as it is before a
 *      folder or a pattern, a longer fixed folder before a shorter one.
 *   3. Still even: an overlap without an owner — a finding. A file that really belongs to several modules goes into
 *      the project's list of shared files (config.json → modules.shared, written like module paths, from Trinity's
 *      folder, patterns allowed): then it belongs to each of them and is no finding.
 *
 * „Abhängigkeiten“ (uses, kind "modules") means one thing (since 2026-11-24): the code of this module calls or imports
 * the code of the other (a function, a package, an endpoint, a table it reads). Being about the same topic is no
 * dependency; that goes into the text. So a cycle is worth a look: either the code really depends both ways, or a
 * card used the field for „belongs together“.
 *
 * The project's files: what Git tracks or would track in the start folder (git ls-files --cached --others
 * --exclude-standard), without Trinity's own folder; without Git a walk like the registry's. Overlaps look at every
 * file, coverage only at code (CODE below, or config.json → modules.coverage.include as start-folder globs;
 * modules.coverage.exclude leaves files out, e.g. generated code).
 *
 *   findings(root, { files }) → { files, covered, unowned: { n, folders }, parentOnly: [{ id, name, n, folders }],
 *                                 overlaps: [{ file, modules, owner, by }], shared: n, cycles: [{ ids, pairs, way }],
 *                                 links: [{ id, file, broken }], list: [{ code, level, … }] }
 *   membership(root, mods, files) → Map(file → [{ id, score }])       for tests and the draft
 */

const CODE = new Set(('js mjs cjs jsx ts tsx mts cts vue svelte astro py rb php java kt kts scala swift m mm h hpp c cc cpp '
  + 'cs fs go rs dart lua sh bash zsh ps1 psm1 sql css scss sass less html htm erb ex exs elm clj r jl pl').split(' '));
const FOLDERS_SHOWN = 40;   // folders listed per group; the rest is counted
const FILES_SHOWN = 20;     // files listed per folder
const DEPTH = 4;            // a folder group: at most this many segments below the start folder

const slash = p => p.split(path.sep).join(path.posix.sep);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const segs = p => p.split('/').filter(x => x && x !== '..' && x !== '.').length;

function settings(root) {
  const m = readJson(paths(root).projectConfigFile).modules || {};
  const list = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : []);
  const cov = m.coverage || {};
  return { shared: list(m.shared), include: list(cov.include), exclude: list(cov.exclude) };
}

/** Every file of the project as seen from Trinity's folder ("../apps/…" when it sits in its own folder). */
function projectFiles(root) {
  const p = paths(root), host = p.host;
  const back = slash(path.relative(root, host));
  const toRoot = f => (back ? back + '/' + f : f);
  // Trinity's own folders never count as the project's code
  const own = [path.resolve(root), p.brainDir, p.memoryDir, p.appDir].filter(Boolean).map(d => slash(path.relative(host, d))).filter(d => d && !d.startsWith('..'));
  const mine = f => own.some(d => f === d || f.startsWith(d + '/'));
  const R = require('./registry');
  let list = null;
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: host, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    list = out.split('\0').filter(Boolean);
  } catch { /* no git: walk */ }
  if (!list) { const all = []; R.walk(host, all, 50000); list = all.map(f => slash(path.relative(host, f))); }
  return [...new Set(list)].filter(f => !mine(f) && !f.split('/').some(x => R.IGNORE.has(x))).sort().map(toRoot);
}

/** A module's paths as matchers: [{ test(rel) → score | -1 }], plus its out(rel). Score: how exact the path is. */
function matchersOf(root, list) {
  const R = require('./registry');
  const rules = R.pathRules(root, list);
  const takes = rules.take.map(p => {
    const clean = p.replace(/\/+$/, '');
    if (/[*?]/.test(clean)) {
      const stem = R.stemOf(clean), re = R.globRe(clean), score = segs(stem);
      return rel => (rel.startsWith(stem) && re.test(rel) ? score : -1);
    }
    if (!clean || clean === '.') return () => 0;
    const score = segs(clean);
    return rel => (rel === clean ? 1000 : rel.startsWith(clean + '/') ? score : -1);
  });
  return { takes, out: rules.out };
}

/** The modules flat: [{ id, name, paths, uses, subs }] (uses: every "modules" field; paths: every "paths" field). */
function moduleList(root) {
  const M = require('./modules');
  const { has } = require('./field-doc');
  const out = [];
  const walk = list => { for (const m of list) {
    const data = M.read(root, m.id);
    const { fields } = M.fieldsFor(root, data);
    const v = data.values || {};
    const of = kind => fields.filter(x => x.kind === kind && has(v[x.id])).flatMap(x => (Array.isArray(v[x.id]) ? v[x.id] : String(v[x.id]).split('\n')));
    out.push({ id: m.id, name: m.name, paths: of('paths'), uses: of('modules').filter(x => typeof x === 'string' && x), subs: m.subs.length, status: String(v.status || '') });
    walk(m.subs);
  } };
  walk(M.tree(root));
  return out;
}

/** Which modules name each file: Map(rel → [{ id, score }]). */
function membership(root, mods, files) {
  const ms = mods.map(m => ({ id: m.id, ...matchersOf(root, m.paths) })).filter(m => m.takes.length);
  const hits = new Map();
  for (const rel of files) {
    const got = [];
    for (const m of ms) {
      let best = -1;
      for (const t of m.takes) { const s = t(rel); if (s > best) best = s; }
      if (best >= 0 && !m.out(rel)) got.push({ id: m.id, score: best });
    }
    if (got.length) hits.set(rel, got);
  }
  return hits;
}

const isUnder = (a, b) => a.startsWith(b + '/');   // a is inside b

/** The owner(s) of a file by the rule above. → { owners: [id], tie: bool, by: 'only'|'deepest'|'exact'|'shared'|'' , rest } */
function ownerOf(got, isShared) {
  // 1. the deepest: drop every module that has one of its sub-modules in the list
  const left = got.filter(g => !got.some(o => o !== g && isUnder(o.id, g.id)));
  const by1 = left.length < got.length ? 'deepest' : 'only';
  if (left.length === 1) return { owners: [left[0].id], tie: false, by: by1, rest: [] };
  if (isShared) return { owners: left.map(g => g.id), tie: false, by: 'shared', rest: [] };
  // 2. the more exact path
  const top = Math.max(...left.map(g => g.score));
  const best = left.filter(g => g.score === top);
  if (best.length === 1) return { owners: [best[0].id], tie: false, by: 'exact', rest: left.filter(g => g !== best[0]).map(g => g.id) };
  return { owners: [], tie: true, by: '', rest: left.map(g => g.id) };
}

/** Files in folders: [{ folder, n, files }] by count, at most FOLDERS_SHOWN (+ more). A folder: up to DEPTH segments. */
function inFolders(list, back) {
  const groups = new Map();
  for (const f of list) {
    const parts = f.split('/');
    const lead = back ? back.split('/').length : 0;
    // a file right in the start folder: its folder as "../" (or "." when Trinity is the start folder)
    const dir = parts.slice(0, Math.min(parts.length - 1, lead + DEPTH)).join('/') || '.';
    const shown = back && dir === back ? back + '/' : dir;
    if (!groups.has(shown)) groups.set(shown, []);
    groups.get(shown).push(f);
  }
  const all = [...groups.entries()].map(([folder, files]) => ({ folder, n: files.length, files: files.slice(0, FILES_SHOWN) }))
    .sort((a, b) => b.n - a.n || a.folder.localeCompare(b.folder));
  return { folders: all.slice(0, FOLDERS_SHOWN), more: Math.max(0, all.length - FOLDERS_SHOWN) };
}

/** Cycles through the "modules" fields: Tarjan's strongly connected parts, each with one way round. */
function cycles(mods) {
  const known = new Set(mods.map(m => m.id));
  const next = new Map(mods.map(m => [m.id, [...new Set(m.uses.filter(u => known.has(u)))]]));
  let n = 0;
  const idx = new Map(), low = new Map(), on = new Set(), stack = [], parts = [];
  const visit = v => {
    idx.set(v, n); low.set(v, n); n++; stack.push(v); on.add(v);
    for (const w of next.get(v)) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const part = [];
      let w;
      do { w = stack.pop(); on.delete(w); part.push(w); } while (w !== v);
      if (part.length > 1 || next.get(v).includes(v)) parts.push(part);
    }
  };
  for (const m of mods) if (!idx.has(m.id)) visit(m.id);
  // the shortest way round from one id within its part: a → b → a
  const round = (set, start) => {
    const prev = new Map([[start, null]]);
    const queue = [start];
    let end = null;
    while (queue.length && !end) {
      const v = queue.shift();
      for (const w of next.get(v)) {
        if (!set.has(w)) continue;
        if (w === start) { end = v; break; }
        if (!prev.has(w)) { prev.set(w, v); queue.push(w); }
      }
    }
    const way = [start];
    for (let v = end; v && v !== start; v = prev.get(v)) way.splice(1, 0, v);
    way.push(start);
    return way;
  };
  // each part: its ids, the pairs that name each other (the place to fix it), and one way round when there is no pair
  return parts.map(part => {
    const set = new Set(part), ids = [...part].sort();
    const pairs = [];
    for (const a of ids) for (const b of next.get(a)) if (a < b && set.has(b) && next.get(b).includes(a)) pairs.push([a, b]);
    if (next.get(ids[0]).includes(ids[0]) && ids.length === 1) pairs.push([ids[0], ids[0]]);
    return { ids, pairs, way: round(set, ids[0]) };
  }).sort((a, b) => a.ids[0].localeCompare(b.ids[0]));
}

/**
 * Everything at once. files: the project's files (tests pass their own). ids: only findings about these modules
 * (a module page), coverage is then left out.
 */
function findings(root, { files = null, ids = null } = {}) {
  const R = require('./registry');
  const H = require('./host-paths');
  const s = settings(root);
  const mods = moduleList(root);
  const byId = new Map(mods.map(m => [m.id, m]));
  const all = files || projectFiles(root);
  const back = slash(path.relative(root, paths(root).host));
  const hostRel = f => H.fromRoot(root, f) || f;
  // what counts as code: the extensions, or the project's own globs (from the start folder, like rule sets)
  const inc = s.include.map(g => R.globRe(H.hostGlob(root, g) || g)), exc = s.exclude.map(g => R.globRe(H.hostGlob(root, g) || g));
  const isCode = f => { const h = hostRel(f); if (exc.some(re => re.test(h))) return false; return inc.length ? inc.some(re => re.test(h)) : CODE.has(path.extname(f).slice(1).toLowerCase()); };
  const shared = s.shared.length ? matchersOf(root, s.shared) : null;
  const isShared = rel => !!shared && shared.takes.some(t => t(rel) >= 0) && !shared.out(rel);

  const hits = membership(root, mods, all);
  const unowned = [], parentOnly = new Map(), overlaps = [];
  let code = 0, covered = 0, sharedN = 0;
  for (const rel of all) {
    const c = isCode(rel);
    if (c) code++;
    const got = hits.get(rel);
    if (!got) { if (c) unowned.push(rel); continue; }
    if (c) covered++;
    const o = ownerOf(got, isShared(rel));
    if (o.by === 'shared') sharedN++;
    if (o.tie || o.by === 'exact') overlaps.push({ file: rel, modules: [...o.owners, ...o.rest], owner: o.tie ? null : o.owners[0], by: o.by });
    // a parent with sub-modules that keeps this file itself: no sub-module takes it
    if (c && o.owners.length === 1 && (byId.get(o.owners[0]) || {}).subs) {
      if (!parentOnly.has(o.owners[0])) parentOnly.set(o.owners[0], []);
      parentOnly.get(o.owners[0]).push(rel);
    }
  }
  const want = ids ? new Set(ids) : null;
  const mine = list => !want || list.some(id => want.has(id));
  const result = {
    files: code, covered, shared: sharedN,
    unowned: { n: unowned.length, ...inFolders(unowned, back) },
    parentOnly: [...parentOnly.entries()].filter(([id]) => mine([id])).map(([id, list]) => ({ id, name: byId.get(id).name, n: list.length, ...inFolders(list, back) }))
      .sort((a, b) => b.n - a.n),
    overlaps: overlaps.filter(o => mine(o.modules)),
    cycles: cycles(mods).filter(c => mine(c.ids)),
    links: [],
    cards: [],
  };
  try { result.links = require('./module-links').broken(root, { ids }); } catch { /* none */ }
  // what each card's own check says (modules.check, with its sentence from modules.say). Its broken links are left
  // out here: the list above has them, with the fix for a moved card (module-links.js).
  const M = require('./modules');
  if (typeof M.check === 'function') {
    const t = require('./i18n').forProject(root);
    for (const m of mods) {
      if (want && !want.has(m.id)) continue;
      try {
        const w = (M.check(root, m.id, M.read(root, m.id)) || []).filter(x => x && x.code !== 'link')
          .map(x => ({ ...x, message: typeof M.say === 'function' ? M.say(t, x) : x.code }));
        if (w.length) result.cards.push({ id: m.id, warnings: w });
      } catch { /* that card cannot be read now */ }
    }
  }
  result.list = list(result, { ids });
  return result;
}

/** The findings as one flat list: [{ code, level, … }] — what the command and trinity_check show line by line. */
function list(r, { ids = null } = {}) {
  const out = [];
  if (!ids && r.unowned.n) out.push({ code: 'coverage', level: 'warn', n: r.unowned.n, of: r.files, folders: r.unowned.folders.map(f => ({ folder: f.folder, n: f.n })) });
  for (const p of r.parentOnly) out.push({ code: 'parent-only', level: 'info', id: p.id, n: p.n, folders: p.folders.map(f => ({ folder: f.folder, n: f.n })) });
  for (const o of r.overlaps) out.push({ code: 'overlap', level: o.owner ? 'info' : 'warn', file: o.file, modules: o.modules, owner: o.owner, by: o.by });
  // a cycle: each pair that names each other, else one way round; a part bigger than its pairs is said once more
  for (const c of r.cycles) {
    for (const [a, b] of c.pairs) out.push({ code: 'cycle', level: 'warn', ids: a === b ? [a] : [a, b], way: a === b ? [a, a] : [a, b, a] });
    if (!c.pairs.length) out.push({ code: 'cycle', level: 'warn', ids: c.ids, way: c.way });
    else if (c.ids.length > 2) out.push({ code: 'cycle-group', level: 'info', ids: c.ids, n: c.ids.length, way: c.way });
  }
  for (const l of r.links) for (const b of l.broken) out.push({ code: 'link', level: 'warn', id: l.id, file: l.file, target: b.target, line: b.line, fix: b.fix || '' });
  // the card's own code stays as „check“ (uses, path, value, doc …)
  for (const c of r.cards) for (const w of c.warnings) out.push({ ...w, code: 'card', check: w.code, level: 'warn', id: c.id });
  return out;
}

module.exports = { findings, list, membership, ownerOf, cycles, projectFiles, moduleList, settings, CODE };
