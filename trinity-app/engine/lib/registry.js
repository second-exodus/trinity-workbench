'use strict';

const fs = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const { forProject: textsFor } = require('./i18n');
const header = require('./header-comment');
const { writeIfChanged } = require('./write-if-changed');

/**
 * Registries: one REGISTRY.md per folder that holds things the AI looks for (modules, skills, …),
 * so it reads one overview instead of opening every MODULE.md / SKILL.md level by level.
 *
 *   <memory>/REGISTRY.md                    the entry: every registry, the same for every AI system
 *   <memory>/modules/REGISTRY.md            all modules as a tree: description, choices, code files with
 *                                           their header sentence, depends on, used by, requirements (met and
 *                                           partly met counted apart)
 *   <memory>/modules/<id>/REGISTRY.md       the same for one module that has sub-modules
 *   <brain>/skills/REGISTRY.md              all skills: description, parts, outputs, modules, files
 *   <brain>/agents/REGISTRY.md              all agents: when, model, tools, what they use
 *   <brain>/agents/workflows/REGISTRY.md    the agent workflows and their agents
 *   <rules>/REGISTRY.md, <conventions>/…, <mcp>/…   rule sets, conventions, MCP servers
 *   <brain>/templates/REGISTRY.md           task types, module and document templates (and one per folder)
 *
 * Trinity writes them from the files alone — no AI, no cost. The same content gives the same
 * file, so only a real change makes a diff. Nobody edits them by hand: the first line says so,
 * and a file with that line that has nothing left to list is removed.
 *
 * Every instruction file (CLAUDE.md, .github/copilot-instructions.md, …) gets one short part that
 * points to the entry file — Claude Code is not the only AI that works here.
 *
 * Settings in <memory>/project/config.json → "registry":
 *   file   where the entry file lies (relative to the project)     default <memory>/REGISTRY.md
 *   depth  how many module levels one registry shows               default 3
 *   cut    longest description shown, in characters                default 600
 *   files  most code files listed per module                       default 25
 *   code   how a module shows its code: "files" (each file with its header sentence), "folders" (each path with its
 *          number of files), "auto" (files while the registry stays below `size`, else folders, else deeper
 *          levels as one line each, else every level so)                  default auto
 *   size   the size one module registry should stay below, in KB (auto only)  default 40
 *
 * Docs: trinity-app/docs/registry.md
 */

const MARK = '<!-- trinity:registry';
const FILE = 'REGISTRY.md';
const BEGIN = '<!-- trinity:registry-pointer -->';
const END = '<!-- /trinity:registry-pointer -->';
const IGNORE = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.cache', 'bin', 'obj', '.vs', '.idea', '__pycache__']);
const PARTS = 10; // a skill's parts shown; a long how-to has many

const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const inside = (base, f) => { const r = path.relative(base, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

function settings(root) {
  const p = paths(root);
  const r = readJson(p.projectConfigFile).registry || {};
  const num = (v, d, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : d);
  const file = typeof r.file === 'string' && r.file.trim() ? path.resolve(root, r.file.trim()) : path.join(p.memoryDir, FILE);
  const code = ['auto', 'files', 'folders'].includes(r.code) ? r.code : 'auto';
  return { file: inside(root, file) ? file : path.join(p.memoryDir, FILE), depth: num(r.depth, 3, 1, 20), cut: num(r.cut, 600, 80, 5000), files: num(r.files, 25, 1, 500),
    code, size: num(r.size, 40, 8, 1000) };
}

function cut(text, max, more) {
  const t = line(text);
  if (t.length <= max) return t;
  const s = t.slice(0, max);
  const at = Math.max(s.lastIndexOf('. '), s.lastIndexOf(' '));
  return (at > max / 2 ? s.slice(0, at + (s[at] === '.' ? 1 : 0)) : s).trimEnd() + ' … ' + more;
}

const head = (t, title, intro) => [`${MARK} · ${t('reg.generated')} -->`, `# ${title}`, '', intro, ''];

// ── code files of a module ──

// every path the modules name, from the last plan: what the watch looks at outside brain and memory
let codeRoots = new Set();

// skip(abs folder): a folder the paths take out again ("!**/__tests__/**"), not even entered
function walk(dir, out, limit, skip = null) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length > limit) return;
    if (e.name.startsWith('.') && e.isDirectory()) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (!IGNORE.has(e.name) && !(skip && skip(f))) walk(f, out, limit, skip); } else if (e.isFile()) out.push(f);
  }
}

// "*" and "?" inside a name ("Atlas*.tsx"), "**" across folders; "**/" may also stand for no folder ("src/**/a.js" takes src/a.js)
function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { i++; if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*'; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

// where a path a module names starts: "scripts/*.ps1" → "scripts", "./src/" → "src"
const stemOf = p => (/[*?]/.test(p) ? p.split(/[*?]/)[0].replace(/[^/]*$/, '') : p).replace(/\/+$/, '');
const under = (roots, rel) => [...roots].some(c => c === '' || rel === c || rel.startsWith(c + '/'));
const tidyPath = raw => line(raw).replace(/\\/g, '/').replace(/^\.\//, '');

/**
 * The paths of „Wo im Code“ split into what they take and what they take out again. A path that starts with "!" takes
 * files out: written from the same folder as the others ("!../apps/mobile/src/legacy", "!../apps/web/**\/*.test.ts"),
 * or without a fixed folder for anywhere below them ("!**\/__tests__/**"). Since 2026-11-24 (Mnemorya: the card
 * mobile-app names ../apps/mobile/src, ~2800 files, tests and generated folders included).
 *   → { take: [paths], out(rel) → bool, skip(abs folder) → bool | null, has: number of "!" paths }
 * rel: a file as seen from Trinity's folder, like the paths. codeFiles, inCode, the module findings and
 * host-paths (fromRoot keeps the "!") read paths through it.
 */
function pathRules(root, list) {
  const take = [], outs = [];
  for (const raw of Array.isArray(list) ? list : String(list || '').split('\n')) {
    const p = tidyPath(raw);
    if (!p) continue;
    if (!p.startsWith('!')) { take.push(p); continue; }
    const x = tidyPath(p.slice(1)).replace(/\/+$/, '');
    if (!x) continue;
    if (/[*?]/.test(x)) { const re = globRe(x); outs.push(rel => re.test(rel)); }
    else outs.push(rel => rel === x || rel.startsWith(x + '/'));
  }
  const out = rel => outs.some(f => f(rel));
  // a folder is skipped (not even walked) when everything below it is out: "!**/__tests__/**" matches "…/__tests__/"
  const skip = outs.length ? abs => { const r = slash(path.relative(root, abs)); return out(r) || out(r + '/'); } : null;
  return { take, out, skip, has: outs.length };
}

/** The module's paths → [{ rel, sentence, missing }], at most `limit` (+ how many more). "!" paths take files out. */
function codeFiles(root, list, limit) {
  const found = [], seen = new Set();
  let more = 0;
  const rules = pathRules(root, list);
  const add = f => {
    const rel = slash(path.relative(root, f));
    if (seen.has(rel) || rules.out(rel)) return;
    seen.add(rel);
    if (found.length >= limit) { more++; return; }
    found.push({ rel, sentence: header.of(f) });
  };
  for (const p of rules.take) {
    const wild = /[*?]/.test(p);
    const stem = stemOf(p);
    codeRoots.add(stem);
    const abs = path.resolve(root, stem || '.');
    // the project's code may lie above Trinity's own folder ("../src"), never outside the start folder
    const host = paths(root).host;
    if (abs !== root && abs !== host && !inside(host, abs)) continue;
    if (!fs.existsSync(abs)) { found.push({ rel: p, missing: true }); continue; }
    if (!wild && fs.statSync(abs).isFile()) { add(abs); continue; }
    const all = [];
    walk(abs, all, 5000, rules.skip);
    const re = wild ? globRe(p) : null;
    for (const f of all) if (!re || re.test(slash(path.relative(root, f)))) add(f);
  }
  return { found, more };
}

// ── modules ──

function moduleLib() { return require('./modules'); }

function moduleFacts(root) {
  const modules = moduleLib();
  const { fieldsFor, has } = require('./field-doc').doc(require('./module-templates'));
  const flat = [];
  const visit = (list, way) => { for (const m of list) { const w = way ? way + ' › ' + m.name : m.name; flat.push({ ...m, way: w }); visit(m.subs, w); } };
  visit(modules.tree(root), '');
  const byId = new Map(flat.map(m => [m.id, m]));
  const facts = new Map();
  for (const m of flat) {
    const data = modules.read(root, m.id);
    const { fields } = fieldsFor(root, data);
    const v = data.values || {};
    const pick = kind => fields.filter(x => x.kind === kind && has(v[x.id]));
    const choices = pick('choice').map(x => line(v[x.id]));
    const code = pick('paths').flatMap(x => (Array.isArray(v[x.id]) ? v[x.id] : String(v[x.id]).split('\n')));
    const deps = pick('modules').flatMap(x => v[x.id]).filter(id => byId.has(id));
    let req = null;
    const sections = [];
    for (const x of fields) {
      if (!['section', 'text', 'list'].includes(x.kind) || !has(v[x.id])) continue;
      // requirements: done and partly done counted apart (lib/req-state.js)
      const c = !req && require('./req-state').count(x, v[x.id]);
      if (c) req = { name: x.name, ...c };
      else sections.push(x.name);
    }
    for (const h of String(data.extra || '').matchAll(/^## (.+)$/gm)) sections.push(line(h[1]));
    facts.set(m.id, { m, data, choices, code, deps, req, sections, usedBy: modules.usedBy(root, m.id).filter(u => u.kind !== 'module') });   // the modules that depend on it come from the loop below, with their way
  }
  // a module that depends on another is "used by" there too
  for (const f of facts.values()) for (const d of f.deps) facts.get(d).usedBy.push({ kind: 'module', name: f.m.way });
  return { facts, byId, tree: modules.tree(root), dir: modules.dir(root) };
}

// The code of one module, worked out once per run: its first files with their sentence, and each path with its count.
function codeOf(root, s, F, id) {
  const f = F.facts.get(id);
  if (!f.cache) {
    const rules = pathRules(root, f.code);
    const outs = f.code.map(tidyPath).filter(p => p.startsWith('!'));
    const files = codeFiles(root, f.code, s.files);
    // each path alone (with the module's "!" paths): how many files it brings
    const parts = rules.take.map(p => { const r = codeFiles(root, [p, ...outs], 0); return { path: p, n: r.more, missing: r.found.some(x => x.missing) }; });
    f.cache = { files, parts, outs, total: files.found.filter(x => !x.missing).length + files.more };
  }
  return f.cache;
}

/**
 * One module entry and its sub-modules. mode: how much of the code it shows (registry setting "code", or what fits
 * the size): "files" each file with the first sentence of its header comment, "folders" each path of „Wo im Code“
 * with its number of files, "lines" only name, description and file. deep: the mode for the levels below.
 * Draft modules (status: draft) are not in the tree; the registry lists them apart.
 */
function renderModule(root, t, s, F, node, depth, level, out, indent, mode = 'files', deep = mode) {
  const f = F.facts.get(node.id);
  const pad = '  '.repeat(indent), sub = pad + '  ', subsub = sub + '  ';
  const file = slash(path.relative(root, path.join(moduleLib().folderOf(root, node.id), 'MODULE.md')));
  const desc = line(f.data.description);
  const short = mode === 'lines';
  out.push(`${pad}- **${node.name}** — ${desc ? cut(desc, short ? Math.min(s.cut, 200) : s.cut, t('reg.more', { file })) : t('reg.noDescription')}`);
  out.push(`${sub}${[...f.choices, file].join(' · ')}`);
  if (f.code.length && mode === 'files') {
    const { found, more } = codeOf(root, s, F, node.id).files;
    out.push(`${sub}${t('reg.code')}:`);
    for (const c of found) out.push(`${subsub}${c.rel} — ${c.missing ? t('reg.notFound') : c.sentence || t('reg.noHeader')}`);
    if (more) out.push(`${subsub}${t('reg.andMore', { n: more })}`);
  } else if (f.code.length && mode === 'folders') {
    const c = codeOf(root, s, F, node.id);
    const parts = [...c.parts.map(p => (p.missing ? `${p.path} (${t('reg.notFound')})` : `${p.path} (${p.n})`)), ...c.outs];
    out.push(`${sub}${t('reg.codeN', { n: c.total })}: ${listOf(t, parts, 12)}`);
  }
  if (!short) {
    if (f.deps.length) out.push(`${sub}${t('reg.dependsOn')}: ${f.deps.map(d => F.byId.get(d).way).join(', ')}`);
    if (f.usedBy.length) out.push(`${sub}${t('reg.usedBy')}: ${f.usedBy.map(u => t('reg.kind.' + u.kind, { name: u.name })).join(', ')}`);
    if (f.req) out.push(`${sub}${t(f.req.part ? 'reg.requirements.part' : 'reg.requirements', { name: f.req.name, n: f.req.n, done: f.req.done, part: f.req.part })}`);
    if (f.sections.length) out.push(`${sub}${t('reg.sections')}: ${f.sections.join(', ')}`);
  }
  const subs = node.subs.filter(c => !F.drafts.has(c.id));
  if (!subs.length) return;
  if (level >= depth) { out.push(`${sub}${t('reg.deeper', { file: slash(path.relative(root, path.join(moduleLib().folderOf(root, node.id), FILE))) })}`); return; }
  for (const c of subs) renderModule(root, t, s, F, c, depth, level + 1, out, indent + 1, deep, deep);
}

// how a module registry tries to stay below the size (setting "size"): each try is smaller than the one before
const MODES = { files: [['files', 'files']], folders: [['folders', 'folders']],
  auto: [['files', 'files'], ['folders', 'folders'], ['folders', 'lines'], ['lines', 'lines']] };

/** One module registry: the tree of these nodes, the first way that fits the size; drafts apart at the end. */
function moduleRegistry(root, t, s, F, title, intro, nodes) {
  const ready = nodes.filter(n => !F.drafts.has(n.id));
  const drafts = [];
  const collect = list => { for (const n of list) { if (F.drafts.has(n.id)) drafts.push(n); collect(n.subs); } };
  collect(nodes);
  const tries = MODES[s.code] || MODES.auto;
  let text = '';
  for (const [mode, deep] of tries) {
    const out = head(t, title, intro);
    if (mode !== 'files') out.push(t(mode === 'lines' ? 'reg.short.names' : deep === 'lines' ? 'reg.short.lines' : 'reg.short.folders'), '');
    for (const m of ready) renderModule(root, t, s, F, m, s.depth, 1, out, 0, mode, deep);
    if (drafts.length) {
      out.push(...(ready.length ? [''] : []), `## ${t('reg.drafts')}`, '', t('reg.drafts.note'), '');
      for (const d of drafts) {
        const f = F.facts.get(d.id), file = slash(path.relative(root, path.join(moduleLib().folderOf(root, d.id), 'MODULE.md')));
        const desc = line(f.data.description);
        out.push(`- **${f.m.way}** — ${desc ? cut(desc, 200, t('reg.more', { file })) : t('reg.noDescription')}`, `  ${[...f.choices, file].join(' · ')}`);
      }
    }
    text = out.join('\n') + '\n';
    if (s.code !== 'auto' || Buffer.byteLength(text) <= s.size * 1024) break;
  }
  return text;
}

function moduleRegistries(root, t, s) {
  const F = moduleFacts(root);
  const files = [];
  if (!F.tree.length) return { files, count: 0, F };
  F.drafts = new Set([...F.facts.keys()].filter(id => isDraft(root, path.join(moduleLib().folderOf(root, id), 'MODULE.md'))));
  files.push({ file: path.join(F.dir, FILE), text: moduleRegistry(root, t, s, F, t('reg.modules.title'), t('reg.modules.intro'), F.tree) });
  // every module with sub-modules: its own registry with the tree below it
  const each = list => { for (const m of list) {
    if (!m.subs.length) continue;
    files.push({ file: path.join(moduleLib().folderOf(root, m.id), FILE), text: moduleRegistry(root, t, s, F, F.facts.get(m.id).m.way, t('reg.modules.introOne'), [m]) });
    each(m.subs);
  } };
  each(F.tree);
  return { files, count: F.facts.size, F };
}

// ── one entry, one registry (skills, agents, rule sets, … all look alike) ──

/** "a, b, c … und 2 weitere" */
const listOf = (t, items, max = PARTS) => items.slice(0, max).join(', ') + (items.length > max ? ' ' + t('reg.andMore', { n: items.length - max }) : '');
const arr = v => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.replace(/^\[|\]$/g, '').split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : []);

/**
 * A draft: a puzzle nobody said yes to yet — the line "status: draft" in its head, the one marker for every puzzle
 * (skills, agents, rule sets, conventions; decided 2026-11-24, written e.g. by an import; saying yes = taking the line
 * out). Read like puzzle-import and rules.js read it: the older `draft: true` and the tag "draft" count too (rule sets
 * ask rules.isDraft). The registry lists it apart, under „Entwürfe“, so the AI knows it is there but does not work by it.
 */
const DRAFT = /^(status\s*:\s*["']?draft["']?|draft\s*:\s*true)\s*$/im;
const DRAFT_TAG = /^tags\s*:.*\bdraft\b/im;
function isDraft(root, file) {
  let text = '';
  try { text = fs.readFileSync(path.resolve(root, file), 'utf8'); } catch { return false; }
  const head = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return Boolean(head) && [DRAFT, DRAFT_TAG].some(re => re.test(head[1]));
}

/** "- **name** — description", its file, then one line per fact that has a value. lines.draft: listed apart. */
function item(root, t, s, { name, description, file, facts = [], draft = false }) {
  const rel = slash(path.isAbsolute(file) ? path.relative(root, file) : file);
  const desc = line(description);
  const out = [`- **${name}** — ${desc ? cut(desc, s.cut, t('reg.more', { file: rel })) : t('reg.noDescription')}`, `  ${rel}`];
  for (const [label, value] of facts) if (value) out.push(`  ${label}: ${value}`);
  out.draft = !!draft || isDraft(root, file);
  return out;
}

/** A registry made of entries: { file, text }, or null when there is nothing to list. Drafts come last, apart. */
function registryOf(t, file, title, intro, items) {
  if (!items.length) return null;
  const ready = items.filter(x => !x.draft), drafts = items.filter(x => x.draft);
  const out = [...head(t, title, intro), ...ready.flat()];
  if (drafts.length) out.push(...(ready.length ? [''] : []), `## ${t('reg.drafts')}`, '', t('reg.drafts.note'), '', ...drafts.flat());
  return { file, text: out.join('\n') + '\n' };
}

/** Who uses something: "Agent x, Skill y, Modul A › B". */
function usedByText(t, list, ways) {
  return list.map(u => {
    const name = u.kind === 'module' ? ways.get(u.name) || ways.get(u.id) || u.name : u.name;
    const key = 'reg.kind.' + u.kind, text = t(key, { name });
    return text === key ? name : text;
  }).join(', ');
}

function ctx(root) {
  let cfg = { skills: {} };
  try { cfg = require('./skills').readConfig(root); } catch { /* none */ }
  let ways = new Map();
  try { ways = new Map(moduleLib().options(root).map(o => [o.id, o.way])); } catch { /* none */ }
  return { cfg, ways };
}

// ── skills ──

function skillRegistry(root, t, s, c) {
  const p = paths(root);
  let list = [];
  try { list = require('./skills').list(root); } catch { /* none */ }
  list = list.filter(x => inside(p.skillsDir, x.file)).sort((a, b) => a.id.localeCompare(b.id));
  const items = list.map(x => {
    const dir = path.dirname(x.file), more = [];
    walk(dir, more, s.files);
    const own = c.cfg.skills[x.id] || {};
    return item(root, t, s, { name: x.id, description: x.description, file: x.file, facts: [
      [t('reg.parts'), listOf(t, (x.sections || []).map(y => line(y.title)).filter(Boolean))],
      [t('reg.outputs'), (x.outputs || []).map(o => line(o.name)).join(', ')],
      [t('reg.modulesUsed'), (own.modules || []).map(id => c.ways.get(id)).filter(Boolean).join(', ')],
      [t('reg.files'), listOf(t, more.filter(f => path.resolve(f) !== path.resolve(x.file)).map(f => slash(path.relative(dir, f))), s.files)],
    ] });
  });
  return { key: 'skills', name: t('reg.skills.title'), file: path.join(p.skillsDir, FILE), count: list.length, files: [registryOf(t, path.join(p.skillsDir, FILE), t('reg.skills.title'), t('reg.skills.intro'), items)] };
}

// ── agents and their workflows ──

function agentRegistries(root, t, s, c) {
  const p = paths(root), wf = require('./workflows');
  let agents = [];
  try { agents = wf.agents(root).filter(a => a.origin === 'own' && inside(p.agentsDir, path.resolve(root, a.file))); } catch { /* none */ }
  const { loadAgentFile } = require('./agents');
  const items = agents.map(a => {
    let meta = {};
    try { meta = loadAgentFile(path.join(root, a.file)).meta; } catch { /* unreadable */ }
    const uses = [
      ...arr(meta['uses-skills']).map(x => t('reg.kind.skill', { name: x })),
      ...arr(meta['uses-modules']).map(x => t('reg.kind.module', { name: c.ways.get(x) || x })),
      ...arr(meta['uses-rules']).map(x => t('reg.kind.rules', { name: x })),
      ...arr(meta['uses-conventions']).map(x => t('reg.kind.convention', { name: x })),
    ];
    return item(root, t, s, { name: a.name, description: a.description, file: a.file, facts: [
      [t('reg.when'), line(a.when)], [t('reg.model'), a.model], [t('reg.tools'), arr(meta.tools).join(', ')], [t('reg.uses'), uses.join(', ')],
    ] });
  });
  let flowsList = [];
  try { flowsList = wf.list(root); } catch { /* none */ }
  const wfItems = flowsList.map(w => item(root, t, s, { name: w.name, description: w.description, file: path.join(wf.dir(root), w.id + '.md'), facts: [
    [t('reg.when'), line(w.when)], [t('reg.agentsUsed'), [...new Set((w.nodes || []).map(n => n.agent))].join(', ')],
  ] }));
  return [
    { key: 'agents', name: t('reg.agents.title'), file: path.join(p.agentsDir, FILE), count: agents.length, files: [registryOf(t, path.join(p.agentsDir, FILE), t('reg.agents.title'), t('reg.agents.intro'), items)] },
    { key: 'workflows', name: t('reg.workflows.title'), file: path.join(wf.dir(root), FILE), count: flowsList.length, files: [registryOf(t, path.join(wf.dir(root), FILE), t('reg.workflows.title'), t('reg.workflows.intro'), wfItems)] },
  ];
}

// ── rule sets, conventions, MCP servers ──

function ruleRegistry(root, t, s, c) {
  const rules = require('./rules');
  let list = [];
  try { list = rules.list(root); } catch { /* none */ }
  // a draft as rules.js sees it (status: draft; the old tag "draft" and draft: true it reads as that)
  const items = list.map(r => item(root, t, s, { name: r.name, description: r.description, file: rules.fileOf(root, r.id), draft: rules.isDraft(r), facts: [
    [t('reg.when'), line(r.when)], [t('reg.applies'), (r.applies || []).join(', ')], [t('reg.tags'), (r.tags || []).join(', ')],
    [t('reg.rulesCount'), String(rules.KINDS.reduce((n, k) => n + ((r.rules || {})[k] || []).length, 0) || '')],
    [t('reg.usedBy'), usedByText(t, rules.usedBy(root, r.id), c.ways)],
  ] }));
  const file = path.join(rules.dir(root), FILE);
  return { key: 'rules', name: t('reg.rules.title'), file, count: list.length, files: [registryOf(t, file, t('reg.rules.title'), t('reg.rules.intro'), items)] };
}

function conventionRegistry(root, t, s, c) {
  const conv = require('./conventions');
  let list = [];
  try { list = conv.list(root); } catch { /* none */ }
  const items = list.map(x => item(root, t, s, { name: x.name, description: x.description, file: x.file, facts: [
    [t('reg.tags'), arr(x.tags).join(', ')], [t('reg.parts'), listOf(t, (x.parts || []).map(p => line(p.title)).filter(Boolean))],
    [t('reg.usedBy'), usedByText(t, conv.usedBy(root, x.id), c.ways)],
  ] }));
  const file = path.join(conv.dir(root), FILE);
  return { key: 'conventions', name: t('reg.conventions.title'), file, count: list.length, files: [registryOf(t, file, t('reg.conventions.title'), t('reg.conventions.intro'), items)] };
}

function promptRegistry(root, t, s) {
  const P = require('./prompts');
  let list = [];
  try { list = P.list(root).filter(p => p.scope === 'team'); } catch { /* none */ }
  const items = list.map(p => item(root, t, s, { name: p.name, description: p.description, file: p.file, facts: [
    [t('reg.prompts.call'), '/' + p.name], [t('reg.prompts.gaps'), p.gaps.map(g => g.name).join(', ')],
  ] }));
  const file = path.join(P.dir(root), FILE);
  return { key: 'prompts', name: t('reg.prompts.title'), file, count: list.length, files: [registryOf(t, file, t('reg.prompts.title'), t('reg.prompts.intro'), items)] };
}

function mcpRegistry(root, t, s, c) {
  const mcp = require('./mcp');
  let list = [];
  try { list = mcp.list(root).filter(x => x.origin === 'own'); } catch { /* none */ }
  const items = list.map(x => item(root, t, s, { name: x.name || x.id, description: x.description, file: x.file, facts: [
    [t('reg.state'), [x.kind, t(x.on ? 'reg.on' : 'reg.off')].filter(Boolean).join(' · ')],
    [t('reg.tools'), x.tested ? t('reg.toolsReleased', { n: x.tested.allowed, all: x.tested.tools }) : ''],
    [t('reg.usedBy'), usedByText(t, x.usedBy || [], c.ways)],
  ] }));
  const file = path.join(mcp.dir(root), FILE);
  return { key: 'mcp', name: t('reg.mcp.title'), file, count: list.length, files: [registryOf(t, file, t('reg.mcp.title'), t('reg.mcp.intro'), items)] };
}

// ── hooks: what runs when something happens ──

function hookRegistry(root, t, s, c) {
  const hooks = require('./hooks');
  let list = [], srcs = [];
  try { list = hooks.list(root); } catch { /* none */ }
  try { srcs = require('./hook-sources').list(root, require('./i18n').resolveLang(root)); } catch { /* none */ }
  const items = list.map(h => {
    const names = h.sources.map(id => (srcs.find(x => x.id === id) || { name: id }).name);
    const ev = h.sources.map(id => ((srcs.find(x => x.id === id) || {}).events || []).find(e => e.id === h.when)).find(Boolean);
    return item(root, t, s, { name: h.name, description: h.description, file: h.origin === 'trinity' ? t('reg.builtIn') : h.file, facts: [
      [t('reg.when'), [ev ? ev.label : h.when, names.join(', ')].filter(Boolean).join(' · ')],
      [t('reg.state'), [t(h.on ? 'reg.on' : 'reg.off'), h.scope === 'referenced' ? t('reg.hookPicked') : '', h.for === 'me' ? t('reg.hookMine') : ''].filter(Boolean).join(' · ')],
      [t('reg.files'), (h.scripts || []).join(', ')],
      [t('reg.usedBy'), usedByText(t, hooks.usedBy(root, h.id), c.ways)],
    ] });
  });
  const file = path.join(hooks.ownDir(root), FILE);
  return { key: 'hooks', name: t('reg.hooks.title'), file, count: list.length, files: [registryOf(t, file, t('reg.hooks.title'), t('reg.hooks.intro'), items)] };
}

function areaRegistries(root, t, s) {
  const A = require('./areas'), B = require('./blueprints');
  const own = B.own(root);
  const byId = new Map(own.map(b => [b.id, b.file]));
  const areaItems = A.stored(root).map(a => {
    const file = a.blueprint === A.LOCAL ? path.join(path.dirname(a.file), B.FILE) : byId.get(a.blueprint);
    const blueprint = file ? relTo(root, file) : a.blueprint;
    return item(root, t, s, { name: a.name || a.id, description: a.description, file: a.file, facts: [[t('ar.f.blueprint'), blueprint]] });
  });
  const blueprintItems = own.map(b => item(root, t, s, { name: b.title, description: b.description, file: b.file, facts: [] }));
  return [
    ['areas', A.dirOf(root), t('ar.title'), t('ar.sub'), areaItems],
    ['blueprints', B.ownDir(root), t('pfs.kind.blueprints'), t('pzai.p.blueprints.about'), blueprintItems],
  ].map(([key, dir, name, intro, items]) => {
    const file = path.join(dir, FILE);
    return { key, name, file, count: items.length, files: [registryOf(t, file, name, intro, items)] };
  });
}

// ── templates: task types, module and document templates ──

function templateRegistries(root, t, s) {
  const p = paths(root);
  const groups = [];
  let kinds = [];
  try { kinds = require('./kinds').loadAllTaskTypes(root); } catch { /* none */ }
  const kindsDir = require('./kinds').taskTypesFolder(root);
  groups.push({ title: t('reg.taskTypes'), dir: kindsDir, items: kinds.map(k => {
    const file = path.join(kindsDir, k.id, 'TYPE.md');
    return item(root, t, s, { name: k.name, description: k.when, file: fs.existsSync(file) ? file : t('reg.builtIn'), facts: [
      [t('reg.flow'), k.flow], [t('reg.parts'), (k.parts || []).join(', ')], [t('reg.fields'), (k.fields || []).map(require('./kinds').formatField).join(', ')],
    ] });
  }) });
  for (const [title, store] of [[t('reg.moduleTemplates'), require('./module-templates')], [t('reg.docTemplates'), require('./doc-templates')]]) {
    let list = [];
    try { list = store.list(root); } catch { /* none */ }
    const d = store.dir(root);
    groups.push({ title, dir: d, items: list.map(x => item(root, t, s, { name: x.name, description: x.description,
      file: x.builtIn ? t('reg.builtIn') : path.join(d, x.id + '.json'), facts: [
        [t('reg.fields'), listOf(t, store.fieldsOf(x).map(f => f.name), 20)],
      ] })) });
  }
  const filled = groups.filter(g => g.items.length);
  const count = filled.reduce((n, g) => n + g.items.length, 0);
  const file = path.join(p.templatesDir, FILE);
  const files = [];
  if (filled.length) {
    const out = head(t, t('reg.templates.title'), t('reg.templates.intro'));
    for (const g of filled) out.push(`## ${g.title}`, '', ...g.items.flat(), '');
    files.push({ file, text: out.join('\n').replace(/\n+$/, '') + '\n' });
    // each folder that exists in the project gets its own: what lies in it
    for (const g of filled) if (fs.existsSync(g.dir) && inside(p.templatesDir, g.dir)) files.push(registryOf(t, path.join(g.dir, FILE), g.title, t('reg.templates.introOne'), g.items));
  }
  return { key: 'templates', name: t('reg.templates.title'), file, count, files };
}

// ── the entry file ──

function entry(root, t, s, parts) {
  const out = head(t, t('reg.entry.title'), t('reg.entry.intro'));
  for (const x of parts) if (x.count) out.push(`- ${x.name}: ${slash(path.relative(root, x.file))} — ${t('reg.count', { n: x.count })}`);
  let docs = [];
  try { docs = require('./documentation').types(root); } catch { /* none */ }
  if (docs.length) {
    out.push('', `## ${t('reg.docs')}`, '');
    // a Doku-Typ without its own DOCS.md (the Projekt folder of an older setup): its folder and what lies in it
    for (const d of docs) out.push(`- ${d.name}: ${d.hasFile === false ? folderOf(root, d.path) : slash(path.join(d.path, 'DOCS.md'))}${line(d.description) ? ' — ' + cut(d.description, 200, '') : ''}`);
  }
  return { file: s.file, text: out.join('\n') + '\n' };
}

/** "docs/project/ (PROJECT.md, system-design.md)": a folder named with up to five of its Markdown files. */
function folderOf(root, rel) {
  let md = [];
  try { md = fs.readdirSync(path.resolve(root, rel)).filter(n => /\.md$/i.test(n)).sort((a, b) => a.localeCompare(b)); } catch { /* gone */ }
  return slash(rel).replace(/\/?$/, '/') + (md.length ? ` (${md.slice(0, 5).join(', ')}${md.length > 5 ? ', …' : ''})` : '');
}

/** Every area: { name, file, count, files }. A failing area is left out, the others are still written. */
function areas(root, t, s) {
  const c = ctx(root);
  const out = [];
  const add = f => { try { const r = f(); out.push(...(Array.isArray(r) ? r : [r])); } catch { /* that area cannot be read now */ } };
  add(() => { const m = moduleRegistries(root, t, s); return { key: 'modules', name: t('reg.modules.title'), file: path.join(m.F.dir, FILE), count: m.count, files: m.files }; });
  add(() => skillRegistry(root, t, s, c));
  add(() => agentRegistries(root, t, s, c));
  add(() => ruleRegistry(root, t, s, c));
  add(() => conventionRegistry(root, t, s, c));
  add(() => promptRegistry(root, t, s));
  add(() => mcpRegistry(root, t, s, c));
  add(() => hookRegistry(root, t, s, c));
  add(() => areaRegistries(root, t, s));
  add(() => templateRegistries(root, t, s));
  return out;
}

/** Every registry as it should be: [{ file, text }]. */
function plan(root) {
  const t = textsFor(root), s = settings(root);
  codeRoots = new Set();
  const parts = areas(root, t, s);
  return [...parts.flatMap(a => a.files).filter(Boolean), entry(root, t, s, parts)];
}

const norm = s => String(s || '').replace(/\r\n/g, '\n');
const generated = f => { try { return fs.readFileSync(f, 'utf8').startsWith(MARK); } catch { return false; } };

/** Registries Trinity wrote before that have nothing left to list. */
function stale(root, want) {
  const p = paths(root), keep = new Set(want.map(x => path.resolve(x.file)));
  const out = [];
  const look = (dir, deep) => {
    const f = path.join(dir, FILE);
    if (!keep.has(path.resolve(f)) && generated(f)) out.push(f);
    if (!deep) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory() && !IGNORE.has(e.name)) look(path.join(dir, e.name), true);
  };
  look(moduleLib().dir(root), true);
  look(p.brainDir, true);
  const dirs = [() => require('./rules').dir(root), () => require('./conventions').dir(root), () => require('./mcp').dir(root)];
  for (const d of dirs) { try { const x = d(); if (!inside(p.brainDir, x)) look(x, false); } catch { /* none */ } }
  const entryNow = path.resolve(settings(root).file);
  const old = path.join(p.memoryDir, FILE);
  if (path.resolve(old) !== entryNow && generated(old)) out.push(old);
  return Array.from(new Set(out));
}

/**
 * Write every registry whose text changed, remove the ones with nothing left, keep the pointer in
 * every instruction file. check: write nothing, only say what is outdated.
 * → { changed: [abs files], removed: [abs files], outdated: [rel files] }
 */
function build(root, { check = false } = {}) {
  const want = plan(root);
  const changed = [], removed = [], outdated = [];
  for (const x of want) {
    let cur = null;
    try { cur = fs.readFileSync(x.file, 'utf8'); } catch { /* new */ }
    if (cur !== null && norm(cur) === x.text) continue;
    if (cur !== null && !cur.startsWith(MARK)) continue; // someone's own file with that name: never overwritten
    if (check) { outdated.push(slash(path.relative(root, x.file))); continue; }
    fs.mkdirSync(path.dirname(x.file), { recursive: true });
    if (writeIfChanged(x.file, x.text)) changed.push(x.file);
  }
  for (const f of stale(root, want)) {
    if (check) { outdated.push(slash(path.relative(root, f))); continue; }
    fs.unlinkSync(f);
    removed.push(f);
  }
  if (check) { for (const f of syncInstructions(root, { dry: true })) outdated.push(slash(path.relative(root, f))); }
  else for (const f of syncInstructions(root)) changed.push(f);
  return { changed, removed, outdated };
}

// ── the pointer in every instruction file ──

function pointer(root) {
  const t = textsFor(root);
  return [`## ${t('reg.ai.title')}`, '', t('reg.ai.text', { file: slash(path.relative(root, settings(root).file)) })].join('\n');
}

function instructionFiles(projectRoot) {
  // a Cursor rule folder gets trinity-registry.mdc; all other instruction files are shared
  return require('./flows').listAgentInstructionFiles(projectRoot).map(f => (f.endsWith('.mdc') ? path.join(path.dirname(f), 'trinity-registry.mdc') : f));
}

/** Put the pointer into every instruction file (replace in place, else append). → files changed */
function syncInstructions(root, { dry = false } = {}) {
  const text = pointer(root);
  const touched = [];
  for (const target of instructionFiles(root)) {
    let old = '';
    try { old = fs.readFileSync(target, 'utf8'); } catch { /* made, like Trinity's other parts */ }
    const nl = old.indexOf('\r\n') > -1 ? '\r\n' : '\n';
    const part = [BEGIN, ...text.split('\n'), END].join(nl);
    const from = old.indexOf(BEGIN);
    const to = from < 0 ? -1 : old.indexOf(END, from);
    let after;
    if (from > -1 && to > -1) after = old.slice(0, from) + part + old.slice(to + END.length);
    else if (!old && target.endsWith('.mdc')) after = ['---', 'description: What this project holds', 'alwaysApply: true', '---', '', part, ''].join(nl);
    else {
      const kept = old.trimEnd();
      after = (kept ? kept + nl + nl : '') + part + nl;
    }
    if (norm(after) === norm(old)) continue;
    if (!dry) {
      fs.mkdirSync(path.join(target, '..'), { recursive: true });
      writeIfChanged(target, after);
    }
    touched.push(target);
  }
  return touched;
}

/** Is this file in a folder a registry lists (the brain, the memory, or a moved rules / conventions / MCP folder)? */
function inArea(root, f) {
  if (typeof f !== 'string' || !f) return false;
  const abs = path.resolve(root, f), p = paths(root);
  const dirs = [p.brainDir, p.memoryDir];
  for (const d of [() => moduleLib().dir(root), () => require('./rules').dir(root), () => require('./conventions').dir(root), () => require('./mcp').dir(root)]) { try { dirs.push(d()); } catch { /* none */ } }
  return dirs.some(d => abs === path.resolve(d) || inside(d, abs));
}

/** Is this file in a path a module names (its code)? Reads the modules: ask inArea first. */
function inCode(root, f) {
  if (typeof f !== 'string' || !f) return false;
  const abs = path.resolve(root, f), inHost = path.relative(paths(root).host, abs);
  if (!inHost || inHost.startsWith('..') || path.isAbsolute(inHost)) return false;
  const rel = slash(path.relative(root, abs));
  let roots = [];
  try { roots = [...moduleFacts(root).facts.values()].flatMap(x => pathRules(root, x.code).take.map(stemOf)); } catch { /* none */ }
  return under(roots, rel);
}

/**
 * After a save (flows.saved, kinds) or a write by an AI (hook --registry): write the registries
 * anew when one of these files lies in a folder they list or in a module's code. Never fails the
 * save. → the files written or removed, for the same commit
 */
function refresh(root, touched = []) {
  try {
    // an import holds them (hold below): its release writes them once
    if (held(root)) return [];
    if (!touched.some(f => inArea(root, f)) && !touched.some(f => inCode(root, f))) return [];
    const r = build(root);
    return [...r.changed, ...r.removed];
  } catch { return []; }
}

// ── holding them while an import writes (S12/R13, 2026-11-24) ──
// An import (puzzle-import, a script that writes many brain files) made the running workbench's eye rewrite the tracked
// REGISTRY.md files after every second of quiet, half-way through, with drafts nobody approved, into other people's
// diffs. Now the import holds them: while held, the eye and refresh() write nothing; release() writes them once.
// A hold ends by itself when its process is gone or its time is up, so a crashed import never stops the lists.

const holdFile = root => path.join(root, '.cache', 'registry', 'hold.json');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/**
 * Hold the registries for an import: { reason, ms } (default 10 min). Nothing is written until release() or the end.
 * pid: the process whose end ends the hold (default this one); 0 = only the time (the command line: its process ends
 * right away, `node trinity.js registry --hold`).
 */
function hold(root, { reason = '', ms = 10 * 60 * 1000, pid = process.pid } = {}) {
  const f = holdFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ pid: pid || 0, reason: String(reason).slice(0, 200), until: Date.now() + ms }) + '\n', 'utf8');
  return f;
}

/** The hold now: { pid, reason, until } — or null (none, its process is gone, or its time is up: then it is removed). */
function held(root) {
  let h;
  try { h = JSON.parse(fs.readFileSync(holdFile(root), 'utf8')); } catch { return null; }
  if (h && Number(h.until) > Date.now() && (!h.pid || alive(h.pid))) return h;
  try { fs.rmSync(holdFile(root), { force: true }); } catch { /* someone else did */ }
  return null;
}

/** End the hold and write the registries once (build: false leaves that to the eye or the next save). → build's result */
function release(root, { build: write = true } = {}) {
  try { fs.rmSync(holdFile(root), { force: true }); } catch { /* not held */ }
  return write ? build(root) : { changed: [], removed: [], outdated: [] };
}

/**
 * The eye: watch the whole project and write the registries anew after each burst of real changes
 * in a listed folder or in a module's code — whoever made them (Trinity, an AI, a person, git pull).
 * Starts with one catch-up run for what changed while nothing watched. Returns stop().
 * Windows also reports reads as changes; a change counts only if a file is gone, or its time
 * stamp or size is new (as in lib/live.js), so writing the registries cannot start it again.
 * A burst ends after `delay` ms of quiet (3 s: an import that writes file after file gives one run, not one per file);
 * while held (hold above) it waits and runs once the hold is gone.
 */
// first: when the catch-up run starts (ms); the workbench waits until its first page is up (the run blocks ~1 s)
function watch(root, { delay = 3000, first = 0 } = {}) {
  let timer = null;
  const since = Date.now(), stamps = new Map();
  const real = abs => {
    let st;
    try { st = fs.statSync(abs); } catch { return true; }
    if (st.isDirectory()) return false;
    const stamp = `${st.mtimeMs}:${st.size}`, before = stamps.get(abs);
    stamps.set(abs, stamp);
    return before === undefined ? st.mtimeMs >= since : before !== stamp;
  };
  const listed = rel => inArea(root, path.join(root, rel)) || under(codeRoots, rel);
  const run = () => {
    timer = null;
    if (held(root)) { timer = setTimeout(run, Math.max(delay, 2000)); return; }
    try { build(root); } catch { /* next change tries again */ }
  };
  const handle = (_event, name) => {
    if (!name) return;
    const rel = slash(String(name));
    if (rel.split('/').some(x => IGNORE.has(x)) || path.basename(rel) === FILE) return;
    if (!listed(rel) || !real(path.join(root, rel))) return;
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  };
  timer = setTimeout(run, first);
  let w = null, stopped = false;
  // a folder under the watch that goes away makes the watcher report an error, which unhandled ends the server:
  // close it and watch again a moment later
  const eye = () => {
    if (stopped) return;
    try { w = fs.watch(root, { recursive: true }, handle); } catch { w = null; return; /* no eye here: saves and the command still write */ }
    w.on('error', () => { try { w.close(); } catch { /* gone */ } w = null; setTimeout(eye, 1000); });
  };
  eye();
  return () => { stopped = true; clearTimeout(timer); if (w) w.close(); };
}

// ── what the app and the AI see of the registries (PFC, the line above each list, the tab „Für die KI“, trinity_read) ──

const relTo = (root, f) => slash(path.relative(root, f));
const readText = f => { try { return norm(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/**
 * Every registry with its state.
 * → { entry: { file, current }, lists: [{ key, name, file, count, current, files }], outdated: [rel], git: gitHookState }
 * current: the file on disk is what Trinity would write now. Writes nothing.
 */
function overview(root) {
  const t = textsFor(root), s = settings(root);
  codeRoots = new Set();
  const parts = areas(root, t, s);
  const e = entry(root, t, s, parts);
  const want = [...parts.flatMap(a => a.files).filter(Boolean), e];
  const state = new Map(want.map(x => { const cur = readText(x.file); return [x.file, { same: cur !== null && cur === x.text, own: cur !== null && !cur.startsWith(MARK) }]; }));
  const lists = parts.filter(a => a.count && a.files.some(Boolean)).map(a => {
    const files = a.files.filter(Boolean);
    return { key: a.key, name: a.name, file: relTo(root, a.file), count: a.count, current: files.every(f => state.get(f.file).same || state.get(f.file).own), files: files.map(f => relTo(root, f.file)) };
  });
  const outdated = want.filter(x => !state.get(x.file).same && !state.get(x.file).own).map(x => relTo(root, x.file));
  for (const f of stale(root, want)) outdated.push(relTo(root, f));
  return { entry: { file: relTo(root, e.file), current: state.get(e.file).same }, lists, outdated, git: gitHookState(root) };
}

/**
 * The lines of one entry in a registry text: found by its file (the line below the name), else by its name.
 * heading: only below that „## heading“ (the templates list a task type and a module template both called „Standard“).
 */
function block(text, name, target, heading = '') {
  const L = norm(text).split('\n');
  const isItem = l => /^\s*- \*\*/.test(l);
  const byFile = i => { const n = (L[i + 1] || '').trim(); return !!target && (n === target || n.endsWith(' · ' + target)); };
  const byName = i => { const m = /^\s*- \*\*(.+?)\*\* — /.exec(L[i]); return !!name && !!m && m[1] === name; };
  let from = 0, to = L.length;
  if (heading) {
    const h = L.indexOf('## ' + heading);
    if (h < 0) return null;
    from = h + 1;
    const next = L.findIndex((l, i) => i > h && l.startsWith('## '));
    if (next > 0) to = next;
  }
  let at = -1;
  for (const test of [byFile, byName]) {
    for (let i = from; i < to && at < 0; i++) if (isItem(L[i]) && test(i)) at = i;
    if (at >= 0) break;
  }
  if (at < 0) return null;
  let j = at + 1;
  while (j < L.length && L[j].trim() && !isItem(L[j]) && !L[j].startsWith('#')) j++;
  return { at, lines: L.slice(at, j) };
}

/**
 * One puzzle as the AI reads it in its registry (the tab „Für die KI“ on every puzzle page).
 *   key   the area: skills, agents, workflows, rules, conventions, mcp, hooks, templates, modules
 *   name  as listed (a skill's id, a hook's name …); file: its file — either finds it
 *   group templates only: taskTypes · moduleTemplates · docTemplates (the part of the list it stands in)
 * → { file, line, to, lines, want, current, missing, facts: [{ label, value }], description, cut, noDescription, chain }
 *   or null for an unknown area. missing: Trinity would list it, but the file on disk does not (yet).
 */
function entryOf(root, key, { name = '', file = '', group = '' } = {}) {
  const t = textsFor(root), s = settings(root);
  const heading = ['taskTypes', 'moduleTemplates', 'docTemplates'].includes(group) ? t('reg.' + group) : '';
  codeRoots = new Set();
  const parts = areas(root, t, s);
  const a = parts.find(x => x.key === key);
  if (!a) return null;
  const target = file ? slash(path.isAbsolute(file) ? path.relative(root, file) : file).replace(/^\.\//, '') : '';
  const files = a.files.filter(Boolean);
  // the main registry first; a sub-registry (a folder of templates, a module with sub-modules) only when the main one does not list it
  const order = [...files.filter(f => path.resolve(f.file) === path.resolve(a.file)), ...files.filter(f => path.resolve(f.file) !== path.resolve(a.file))];
  for (const f of order) {
    // the main templates list has the „## …“ parts; a folder's own list (task-types/REGISTRY.md) has none
    const hd = heading && f.text.includes('\n## ' + heading + '\n') ? heading : '';
    const want = block(f.text, name, target, hd);
    if (!want) continue;
    const disk = readText(f.file);
    const have = disk === null ? null : block(disk, name, target, hd);
    const shown = (have || want).lines;
    const first = shown[0].replace(/^\s*- \*\*.+?\*\* — /, '');
    const facts = shown.slice(1).map(l => /^\s*([^:·]{1,40}):\s(.+)$/.exec(l)).filter(Boolean).map(m => ({ label: m[1].trim(), value: m[2].trim() }));
    return {
      file: relTo(root, f.file), line: have ? have.at + 1 : 0, to: have ? have.at + have.lines.length : 0,
      lines: have ? have.lines : [], want: want.lines, missing: !have,
      current: !!have && have.lines.join('\n') === want.lines.join('\n'),
      description: first, noDescription: first === t('reg.noDescription'), cut: !!target && first.endsWith(' … ' + t('reg.more', { file: target })),
      facts, chain: [...instructionNames(root), relTo(root, s.file), relTo(root, f.file), target || name].filter(Boolean),
    };
  }
  return { file: relTo(root, a.file), lines: [], want: [], missing: true, current: false, facts: [], chain: [] };
}

/** The first instruction file that points to the entry file (CLAUDE.md, .github/copilot-instructions.md …), from the project. */
function instructionNames(root) {
  try { return instructionFiles(root).filter(f => fs.existsSync(f)).map(f => relTo(root, f)).slice(0, 1); } catch { return []; }
}

// ── Git: before a commit the registries are written and go into it; after a merge and a checkout they are written ──
// A marked part in the repo's own hook files (their own text stays), unless the hooks run from Trinity's folder
// (Einstellungen › Hooks › Git on): then hook.js --git does the same.

const GIT_EVENTS = ['pre-commit', 'post-merge', 'post-checkout'];
const G_BEGIN = '# >>> trinity:registry — written by Trinity: keeps the lists for the AI (REGISTRY.md) current';
const G_END = '# <<< trinity:registry';

function git(root, argv) {
  // Inside a linked worktree's hook Git exports GIT_DIR (and friends). Drop those so Git finds the worktree from the
  // project folder; GIT_INDEX_FILE stays, because the hook has to stage the registries into the index being committed.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_PREFIX'].includes(k)));
  try { return require('node:child_process').execFileSync('git', argv, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}
const realOf = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

/** Where this repo's hooks run from: { top, dir, own } (own: Trinity's folder of Einstellungen › Hooks › Git), or null without git. */
function gitHookDir(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (!top) return null;
  const cur = git(root, ['config', '--get', 'core.hooksPath']) || '';
  const at = cur ? path.resolve(top, cur) : git(root, ['rev-parse', '--git-path', 'hooks']);
  if (!at) return null;
  const dir = path.resolve(root, at);
  let own = false;
  try { own = !!cur && realOf(dir) === realOf(path.join(require('./hooks').ownDir(root), 'git')); } catch { /* not Trinity's */ }
  return { top, dir, own };
}

function gitPart(root, top, ev) {
  const sub = slash(path.relative(realOf(top), realOf(root)));
  const into = '"$(git rev-parse --show-toplevel)' + (sub ? '/' + sub : '') + '"';
  return [G_BEGIN, '( cd ' + into + ' 2>/dev/null && node trinity.js hook --registry-git ' + ev + ' ) >/dev/null 2>&1 || true', G_END].join('\n');
}

/** { where, own, missing: [events without the part] } — what PFC shows. */
function gitHookState(root) {
  const g = gitHookDir(root);
  if (!g) return { where: '', own: false, missing: [] };
  const where = slash(path.relative(root, g.dir));
  // switched off in the kern: nothing is missing, there is nothing to put in
  try { if (!require('./core').isOn(root, 'record:registry-git')) return { where, own: false, missing: [], off: true }; } catch { /* no kern */ }
  if (g.own) return { where, own: true, missing: [] };
  const missing = GIT_EVENTS.filter(ev => { const cur = readText(path.join(g.dir, ev)); return !cur || !cur.includes(gitPart(root, g.top, ev)); });
  return { where, own: false, missing };
}

/**
 * Put the marked part into the three hook files (made when missing; an own script keeps its text and gets the part
 * right after its first line, so an early exit cannot skip it). Only in set-up projects. → files written
 */
function installGitHooks(root) {
  if (!fs.existsSync(paths(root).projectConfigFile)) return [];
  // Nothing before the setup run, like everything else Trinity writes into the project (lib/core.js ready). And only
  // while the project wants them (kern part record:registry-git, on by default, F2): their pre-commit adds REGISTRY.md
  // files to every commit, also to other sessions' commits that are cut by topic, so such a project switches them off —
  // then the marked part is taken out again (2026-11-24).
  const kern = require('./core');
  if (!kern.ready(root)) return [];
  if (!kern.isOn(root, 'record:registry-git')) { removeGitHooks(root); return []; }
  const g = gitHookDir(root);
  if (!g || g.own) return [];
  const out = [];
  for (const ev of GIT_EVENTS) {
    const f = path.join(g.dir, ev), part = gitPart(root, g.top, ev);
    let cur = '';
    try { cur = fs.readFileSync(f, 'utf8'); } catch { /* new */ }
    const eol = /\r\n/.test(cur) ? '\r\n' : '\n';
    const n = norm(cur);
    let next;
    const b = n.indexOf(G_BEGIN), e = b >= 0 ? n.indexOf(G_END, b) : -1;
    if (b >= 0 && e >= 0) next = n.slice(0, b) + part + n.slice(e + G_END.length);
    else if (!n.trim()) next = '#!/bin/sh\n' + part + '\n';
    else if (n.startsWith('#!')) { const i = n.indexOf('\n'); next = i < 0 ? n + '\n' + part + '\n' : n.slice(0, i + 1) + part + '\n' + n.slice(i + 1); }
    else next = '#!/bin/sh\n' + part + '\n' + n;
    if (next === n) continue;
    try {
      fs.mkdirSync(g.dir, { recursive: true });
      fs.writeFileSync(f, next.split('\n').join(eol), { encoding: 'utf8', mode: 0o755 });
      try { fs.chmodSync(f, 0o755); } catch { /* Windows */ }
      out.push(f);
    } catch { /* not allowed here: the state says what is missing */ }
  }
  return out;
}

/** Leaving the project (node trinity.js unlink): the marked part out of the hook files; a file that held only it goes. */
function removeGitHooks(root) {
  const g = gitHookDir(root);
  if (!g) return [];
  const cleaned = [];
  for (const ev of GIT_EVENTS) {
    const f = path.join(g.dir, ev), cur = readText(f);
    if (cur === null) continue;
    const b = cur.indexOf(G_BEGIN), e = b >= 0 ? cur.indexOf(G_END, b) : -1;
    if (b < 0 || e < 0) continue;
    const next = cur.slice(0, b) + cur.slice(e + G_END.length).replace(/^\n/, '');
    if (!next.trim() || next.trim() === '#!/bin/sh') fs.rmSync(f, { force: true }); else fs.writeFileSync(f, next, 'utf8');
    cleaned.push(f);
  }
  return cleaned;
}

/**
 * Called by the Git hooks (hook.js --registry-git, and --git when Trinity's folder runs them): write the registries;
 * before a commit every registry goes into it as it is now — only REGISTRY.md files, nothing else.
 * → the files put into the commit
 */
function onGit(root, ev) {
  if (!fs.existsSync(paths(root).projectConfigFile)) return [];
  let r;
  try { r = build(root); } catch { return []; }
  if (ev !== 'pre-commit') return [];
  let want = [];
  try { want = plan(root).map(x => x.file); } catch { /* only what changed */ }
  const files = [...new Set([...want, ...r.changed, ...r.removed].filter(f => path.basename(f) === FILE))];
  const added = [];
  for (const f of files) {
    const ok = fs.existsSync(f) ? git(root, ['add', '--', f]) : git(root, ['rm', '--cached', '--quiet', '--ignore-unmatch', '--', f]);
    if (ok !== null) added.push(f);
  }
  return added;
}

module.exports = { build, plan, refresh, inArea, inCode, watch, hold, held, release, isDraft, settings, syncInstructions, instructionFiles, codeFiles, pathRules, globRe, walk, stemOf, IGNORE, cut, overview, entryOf, block, gitHookState, installGitHooks, removeGitHooks, onGit, GIT_EVENTS, FILE, MARK, BEGIN, END };
