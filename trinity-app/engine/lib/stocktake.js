'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { paths } = require('./paths.js');
const { projectDir } = require('./setup-detect');

/**
 * Bestandsaufnahme: the run that fills the Baseline of a project that is already full
 * (entwicklung/design/bestandsaufnahme.html, trinity-core step 3). It reads, it changes nothing in the project.
 * The Baseline stays the one place (setup slide, Übersicht › Baseline, MCP trinity_baseline); this adds its groups:
 *
 *   diff      Unterschiede zwischen deinen Dateien: the same thing said differently (tests, indent, package manager),
 *             each file with path:line and the line; what really runs is marked; a pick → the AI adapts the others
 *   fill      Leere Teile der Workbench: a part of Trinity that is still empty while the project has what fills it —
 *             the description's fields, the architecture, rule sets (only Trinity's own while the project has rule
 *             files), conventions (none while there is code), tasks (none while a roadmap or a taskboard lies there),
 *             the artifacts library (empty while the repo has HTML pages and no sibling repo keeps the designs; with a
 *             <repo>-design sibling a design page in the core is the hint move:design in info). Only what is really empty; each with the
 *             way to fill it (which agent, skill or tool). See emptyParts() below.
 *   docs      docs, architecture, diagrams, API files that are there → verweisen (Memory › Projekt, "verlinkt")
 *   rules     lint, format and editor settings → überführen as convention cards with their source
 *   foreign   other AI parts: instruction files, own skills, agents, Cursor rules, own hooks, other MCP servers
 *   readable  module folders without a module card
 *   info      TODO/FIXME, folders without tests, people and the most active folder in git
 *
 * Startklar-Helfer (trinity-core › Startklar; design entwicklung/design/startklar-helfer.html): a finding a helper does
 * carries `helper` — doc-writer (the Baseline gaps README, architecture, glossary as findings `gap:<id>` in docs),
 * conventions-reader (rules:config), import (foreign:skills, foreign:agent:<name>, foreign:rules, foreign:cursor, foreign:switch — with the
 * check of lib/puzzle-import.js; data.keys are the puzzles its „Prüfen“ checks).
 * A helper switched off → no `helper`, the task describes the job itself as before.
 *
 * Every finding: { id, group, kind, way (refer · transfer · leave · now), who (now · ai · review · you), size (S · M · L),
 * task (it can become a task), data }. Texts come from keys (bs.*) — the page in the app language, the report and
 * the tasks in the work language.
 *
 *   run(root, { lang, write })   → the view; write: baseline.md + basis.json › bestand (what the pointer block reads)
 *   view(root, { lang })         → the last run as it stands now (ways, picks, tasks done?) or { never: true }
 *   tasks(root, ids)             → one task per finding in the flow „Einzug“ (made when missing)
 *   pick(root, topic, say)       → the difference is decided: a task for the AI to adapt the other files
 *   way(root, id, way)           → refer · transfer · leave · '' (refer on a doc puts it on Memory › Projekt)
 *   find(root, f)                → a finding the AI adds („Mit KI tiefer“: rules only in one AI file, prose differences …)
 *   openDiffs(root)              → the differences nobody decided yet (lib/pointers.js tells the AI to ask)
 *
 * State in trinity-memory/project/basis.json › bestand: { at, ways, picks, tasks, diffs, ai, seen, flow }.
 */

const WAYS = ['refer', 'transfer', 'leave'];
const WHO = ['now', 'ai', 'review', 'you'];
const SIZES = ['S', 'M', 'L'];
const GROUPS = ['diff', 'fill', 'docs', 'rules', 'foreign', 'readable', 'info'];
// the Startklar-Helfer: which trinity-core part each one is, and the Baseline standards the doc writer fills
const HELPERS = { 'doc-writer': 'agents:trinity-doc-writer', 'conventions-reader': 'agents:trinity-conventions-reader', import: 'skills:trinity-import' };
const DOC_HELP = ['readme', 'architecture', 'glossary'];
// before the setup run (the Baseline slide comes before the trinity-core slide): what a fresh setup would choose
function helperOn(root, h) {
  try {
    const k = require('./core');
    if (k.ready(root)) return k.isOn(root, HELPERS[h]);
    const p = k.suite().parts.find(x => x.key === HELPERS[h]);
    return !!p && k.defaultOf(root, p);
  } catch { return false }
}

const SKIP = new Set(['.git', 'node_modules', '.cache', 'dist', 'build', 'out', 'coverage', '.venv', 'venv', '__pycache__', 'bin', 'obj', 'target', '.next', '.nuxt', '.idea', '.vs', 'vendor']);
const CODE = /\.(js|mjs|cjs|ts|tsx|jsx|vue|svelte|py|cs|java|kt|go|rs|php|rb|swift|ps1|c|cpp|h)$/i;
const DOC = /\.(md|markdown|mdx|txt|rst|adoc)$/i;
const DIAGRAM = /\.(drawio|mmd|mermaid|puml|plantuml|excalidraw)$/i;
const API = /^(openapi|swagger)\.(ya?ml|json)$/i;
const TEST = /(^|[/._-])(tests?|spec|__tests__)([/._-]|$)/i;

const slash = p => p.replaceAll(path.sep, '/');
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const isDir = d => fs.statSync(d, { throwIfNoEntry: false })?.isDirectory() === true;
const list = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const tr = root => { try { return require('./i18n').forProject(root); } catch { return k => k; } };

// ── state ────────────────────────────────────────────────────────────────────

const basisFile = root => path.join(paths(root).projectDir, 'basis.json');
const reportFile = root => path.join(paths(root).projectDir, 'baseline.md');
function state(root) { const b = readJson(basisFile(root)) || {}; return b.bestand || {}; }
function saveState(root, change) {
  const f = basisFile(root), all = readJson(basisFile(root)) || {};
  const prev = all.bestand || {};
  all.bestand = { ...prev, ...change(prev) };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(all, null, 2) + '\n', 'utf8');
  return f;
}

// ── reading the project ──────────────────────────────────────────────────────

/** Every file below the project (without build output, the workbench and ignored heavy folders), capped. */
function files(host, root, cap = 4000) {
  const out = [], wb = path.resolve(root);
  // a folder's files before its sub-folders: in a big repo the cap must not cut off the files at the top
  // (tsconfig.json, .eslintrc …, the rule files the conventions come from)
  const walk = (d, depth) => {
    const items = list(d);
    for (const e of items) {
      if (out.length >= cap) return;
      if (!e.isDirectory()) out.push(slash(path.relative(host, path.join(d, e.name))));
    }
    for (const e of items) {
      if (out.length >= cap) return;
      const f = path.join(d, e.name);
      if (!e.isDirectory() || path.resolve(f) === wb) continue;
      if (!SKIP.has(e.name) && depth < 8) walk(f, depth + 1);
    }
  };
  walk(host, 0);
  return out;
}

/** The text of an instruction file without the parts Trinity writes itself. */
function ownText(text) {
  return String(text || '').replace(/<!-- trinity:[a-z-]+ [\s\S]*?<!-- \/trinity:[a-z-]+ -->/g, m => m.replace(/[^\n]/g, ''));
}

const INSTR = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.github/copilot-instructions.md', '.cursorrules', '.windsurfrules'];
function instructionFiles(host, all) {
  const extra = all.filter(f => /^\.cursor\/rules\/.+\.mdc?$/i.test(f) || /^\.github\/instructions\/.+\.md$/i.test(f));
  return [...INSTR.filter(f => fs.existsSync(path.join(host, f))), ...extra];
}
const linesOf = (host, rel) => ownText(read(path.join(host, rel))).split(/\r?\n/);

// ── Unterschiede ─────────────────────────────────────────────────────────────

const TEST_TOOLS = [
  ['vitest', /\bvitest\b/i], ['jest', /\bjest\b/i], ['mocha', /\bmocha\b/i], ['pytest', /\bpytest\b/i],
  ['node', /node\s+--test|node:test|node[- ]testrunner|node test runner|built-in (node )?test runner|eingebaute[nmr]? node/i],
];
const TEST_CMD = { jest: 'jest', vitest: 'vitest run', mocha: 'mocha', node: 'node --test', pytest: 'pytest' };
const testOf = text => { for (const [k, re] of TEST_TOOLS) if (re.test(text)) return k; return ''; };

function indentOf(text) {
  if (/\btabs?\b|tabulator/i.test(text)) return 'tab';
  const m = /(\d)\s*(leerzeichen|spaces?|blanks?)/i.exec(text) || /(spaces?|leerzeichen)\D{0,12}(\d)/i.exec(text);
  if (m) return 'space' + (/\d/.test(m[1]) ? m[1] : m[2]);
  if (/\bspaces?\b|leerzeichen/i.test(text)) return 'space';
  return '';
}
const PMS = [['pnpm', /\bpnpm\s/], ['yarn', /\byarn\s/], ['bun', /\bbun\s/], ['npm', /\bnpm\s|\bnpx\s/]];

/** Every place that says something about a topic: { path, line, text, say, run } */
function sayings(host, all) {
  const out = { tests: [], indent: [], pm: [] };
  for (const rel of instructionFiles(host, all)) {
    linesOf(host, rel).forEach((l, i) => {
      const n = i + 1, text = l.trim();
      if (!text) return;
      if (/test/i.test(text)) { const s = testOf(text); if (s) out.tests.push({ path: rel, line: n, text, say: s }); }
      if (/einr(ü|ue)ck|indent/i.test(text)) { const s = indentOf(text); if (s) out.indent.push({ path: rel, line: n, text, say: s }); }
      const code = (text.match(/`[^`]+`/g) || []).join(' ');
      if (code) for (const [k, re] of PMS) if (re.test(code + ' ')) { out.pm.push({ path: rel, line: n, text, say: k }); break; }
    });
  }
  // what runs: package.json › scripts.test, .editorconfig, .prettierrc, the lock file
  const pkgText = read(path.join(host, 'package.json'));
  if (pkgText) {
    let pkg = null; try { pkg = JSON.parse(pkgText); } catch { /* broken */ }
    const cmd = pkg && pkg.scripts && pkg.scripts.test;
    if (cmd && !/no test specified/.test(cmd)) {
      const s = testOf(cmd), at = pkgText.split(/\r?\n/).findIndex(l => /"test"\s*:/.test(l));
      if (s) out.tests.push({ path: 'package.json', line: at + 1, text: pkgText.split(/\r?\n/)[at].trim(), say: s, run: 'runs' });
    }
  }
  const ec = read(path.join(host, '.editorconfig'));
  if (ec) {
    const ls = ec.split(/\r?\n/);
    let inAll = false, style = null, size = null;
    ls.forEach((l, i) => {
      const sec = /^\s*\[(.+)\]\s*$/.exec(l);
      if (sec) { inAll = /^\*$|^\*\.\{?[^}]*js/.test(sec[1]); return; }
      if (!inAll) return;
      const m = /^\s*indent_(style|size)\s*=\s*(\S+)/i.exec(l);
      if (m && m[1].toLowerCase() === 'style' && !style) style = { line: i + 1, v: m[2].toLowerCase(), text: l.trim() };
      if (m && m[1].toLowerCase() === 'size' && !size) size = { line: i + 1, v: m[2], text: l.trim() };
    });
    if (style) {
      const say = style.v === 'tab' ? 'tab' : 'space' + (size && /^\d$/.test(size.v) ? size.v : '');
      out.indent.push({ path: '.editorconfig', line: style.line, lines: size ? [style.line, size.line] : [style.line], text: [style.text, size && size.text].filter(Boolean).join('\n'), say, run: 'editor' });
    }
  }
  for (const pr of ['.prettierrc', '.prettierrc.json']) {
    const txt = read(path.join(host, pr)); if (!txt) continue;
    let j = null; try { j = JSON.parse(txt); } catch { continue; }
    if (j && (j.useTabs !== undefined || j.tabWidth !== undefined)) {
      const ls = txt.split(/\r?\n/), at = ls.findIndex(l => /"useTabs"|"tabWidth"/.test(l));
      out.indent.push({ path: pr, line: at + 1, text: ls[at].trim(), say: j.useTabs ? 'tab' : 'space' + (j.tabWidth || 2), run: 'format' });
    }
  }
  const lock = [['pnpm', 'pnpm-lock.yaml'], ['yarn', 'yarn.lock'], ['bun', 'bun.lockb'], ['npm', 'package-lock.json']].find(([, f]) => fs.existsSync(path.join(host, f)));
  if (lock && out.pm.length) out.pm.push({ path: lock[1], line: 1, text: lock[1], say: lock[0], run: 'lock' });
  // "space" without a number agrees with any "spaceN"
  const n = out.indent.map(x => x.say).find(s => /^space\d$/.test(s));
  if (n) for (const x of out.indent) if (x.say === 'space') x.say = n;
  return out;
}

/** The new line for a place when `to` wins (a preview; for prose the AI writes the real sentence). */
function rewrite(topic, x, to, label) {
  if (topic === 'tests') {
    if (x.path === 'package.json') return x.text.replace(/("test"\s*:\s*")[^"]*(")/, `$1${TEST_CMD[to] || to}$2`);
    return x.text.replace(/npx jest|npx vitest|npx mocha/gi, '`npm test`'.slice(1, -1)).replace(TEST_TOOLS.find(t => t[0] === x.say)[1], label);
  }
  if (topic === 'indent') {
    if (x.path === '.editorconfig') return to === 'tab' ? 'indent_style = tab' : `indent_style = space\nindent_size = ${to.slice(5) || 2}`;
    if (/prettierrc/.test(x.path)) return to === 'tab' ? '"useTabs": true,' : `"tabWidth": ${to.slice(5) || 2},`;
    const re = x.say === 'tab' ? /\btabs?\b|tabulator(en)?/i : /\d\s*(leerzeichen|spaces?|blanks?)|\bspaces?\b|leerzeichen/i;
    return x.text.replace(re, label);
  }
  if (topic === 'pm') return x.text.replace(new RegExp('\\b(npm|npx|yarn|pnpm|bun)(?=\\s)', 'g'), to);
  return x.text;
}

function labelOf(t, topic, say) {
  if (topic === 'indent') return say === 'tab' ? t('bs.v.tab') : t('bs.v.space', { n: say.slice(5) || '2' });
  if (topic === 'tests') return say === 'node' ? 'node --test' : say.charAt(0).toUpperCase() + say.slice(1);
  return say;
}

function differences(host, all, t) {
  const out = [];
  const s = sayings(host, all);
  for (const topic of ['tests', 'indent', 'pm']) {
    const xs = s[topic];
    const says = [...new Set(xs.map(x => x.say))];
    if (says.length < 2) continue;
    const runs = [...new Set(xs.filter(x => x.run).map(x => x.say))];
    const count = k => xs.filter(x => x.say === k).length;
    const propose = runs.length === 1 ? runs[0] : says.slice().sort((a, b) => count(b) - count(a))[0];
    const options = says.sort((a, b) => (a === propose ? -1 : b === propose ? 1 : count(b) - count(a)));
    const labels = Object.fromEntries(options.map(k => [k, labelOf(t, topic, k)]));
    const after = Object.fromEntries(options.map(k => [k, xs.filter(x => x.say !== k).map(x => ({ path: x.path, line: x.line, del: x.text, add: rewrite(topic, x, k, labels[k]), prose: !x.run }))]));
    out.push({ topic, files: xs.map(({ path: p, line, lines, text, say, run }) => ({ path: p, line, lines: lines || [line], text, say, run: run || '' })), options, labels, propose, after });
  }
  return out;
}

// ── the other groups ─────────────────────────────────────────────────────────

function docsFound(root, host, all) {
  let linked = [];
  try { linked = require('./project-docs').entries(root).map(e => slash(path.relative(host, path.resolve(root, e.path)))); } catch { /* none */ }
  const skip = new Set(['README.md', 'CHANGELOG.md', 'LICENSE.md', 'CONTRIBUTING.md', ...INSTR]);
  const out = [];
  for (const f of all) {
    const base = f.split('/').pop();
    if (skip.has(f) || f.startsWith('.') || linked.includes(f)) continue;
    let kind = '';
    if (/^(docs?|documentation|wiki)\//i.test(f) && DOC.test(f)) kind = /adr|decision/i.test(f) ? 'adr' : /archi/i.test(f) ? 'arch' : /setup|install|einricht/i.test(f) ? 'setup' : 'doc';
    else if (/^architecture\.md$|^ARCHITECTURE\.md$/i.test(f)) kind = 'arch';
    else if (DIAGRAM.test(base)) kind = 'diagram';
    else if (API.test(base)) kind = 'api';
    if (kind) out.push({ path: f, kind });
  }
  return out.slice(0, 20);
}

const RULE_FILES = [/^\.editorconfig$/, /^\.eslintrc(\.(json|js|cjs|ya?ml))?$/, /^eslint\.config\.(js|mjs|cjs)$/, /^\.prettierrc(\.(json|js|ya?ml))?$/, /^prettier\.config\.(js|cjs)$/, /^\.stylelintrc(\.json)?$/, /^ruff\.toml$/, /^\.flake8$/, /^\.rubocop\.yml$/, /^tsconfig\.json$/];
function ruleFiles(all) { return all.filter(f => !f.includes('/') && RULE_FILES.some(re => re.test(f))); }

function ownHooks(host) {
  const s = readJson(path.join(host, '.claude', 'settings.json'));
  let n = 0;
  for (const arr of Object.values((s && s.hooks) || {})) for (const h of arr || []) for (const x of h.hooks || []) if (!/trinity/i.test([x.command, ...(x.args || [])].join(' '))) n++;
  return n;
}
function otherMcp(host) {
  const names = new Set();
  for (const f of ['.mcp.json', '.vscode/mcp.json']) {
    const j = readJson(path.join(host, f)); if (!j) continue;
    for (const k of Object.keys(j.mcpServers || j.servers || {})) if (k !== 'trinity') names.add(k);
  }
  return [...names];
}

/** Folders that hold code: src/<x>, lib/<x>, packages/<x>, apps/<x>, else top folders with code. */
function codeDirs(all) {
  const counts = new Map();
  for (const f of all) {
    if (!CODE.test(f) || TEST.test(f) || f.startsWith('.')) continue;
    const seg = f.split('/');
    if (seg.length < 2) continue;
    const key = ['src', 'lib', 'packages', 'apps', 'services'].includes(seg[0]) && seg.length > 2 ? seg[0] + '/' + seg[1] : seg[0];
    if (['scripts', 'tests', 'test', 'docs', 'examples'].includes(seg[0])) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  // files right in src/ count as src only when src has no sub-folders with code
  if (counts.has('src') && [...counts.keys()].some(k => k.startsWith('src/'))) counts.delete('src');
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([d, n]) => ({ dir: d, n }));
}
function moduleCards(root) {
  try { const tree = require('./modules').tree(root); const n = []; const walk = l => (l || []).forEach(m => { n.push(m); walk(m.subs); }); walk(Array.isArray(tree) ? tree : tree.modules || []); return n.length; } catch { return 0; }
}

function todos(host, all) {
  let n = 0; const by = {};
  for (const f of all.filter(x => CODE.test(x)).slice(0, 1500)) {
    const txt = read(path.join(host, f)); if (!txt || txt.length > 400000) continue;
    const m = txt.match(/\b(TODO|FIXME)\b/g); if (!m) continue;
    n += m.length; const seg = f.split('/'); const d = seg.length < 2 ? '.' : seg[0] === 'src' && seg.length > 2 ? seg[0] + '/' + seg[1] : seg[0];
    by[d] = (by[d] || 0) + m.length;
  }
  return { n, by: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([dir, k]) => ({ dir, n: k })) };
}
/** Folders with code where no test file is named after one of their files (orders.test.js ↔ src/api/orders.js) or lies inside. */
function untested(all, dirs) {
  const tests = all.filter(f => TEST.test(f) && CODE.test(f));
  const names = new Set(tests.map(t => t.split('/').pop().replace(/\.(test|spec)\.[^.]+$|\.[^.]+$/i, '').replace(/^test_/, '').toLowerCase()));
  return dirs.map(d => d.dir).filter(d => {
    if (tests.some(t => t.startsWith(d + '/'))) return false;
    return !all.some(f => f.startsWith(d + '/') && CODE.test(f) && names.has(f.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase()));
  }).slice(0, 6);
}
function gitFacts(host) {
  try {
    const people = execFileSync('git', ['-C', host, 'shortlog', '-sne', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').filter(Boolean).length;
    const log = execFileSync('git', ['-C', host, 'log', '--since=30.days', '--name-only', '--pretty=format:'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const by = {};
    for (const f of log.split('\n').filter(Boolean)) { if (f.startsWith('trinity-workbench/')) continue; const s = f.split('/'); const d = s.length > 2 && s[0] === 'src' ? s[0] + '/' + s[1] : s.length > 1 ? s[0] : '.'; by[d] = (by[d] || 0) + 1; }
    const active = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([d]) => d).filter(d => d !== '.').slice(0, 3);
    return { people, active };
  } catch { return { people: 0, active: [] }; }
}

// ── Leere Teile der Workbench ────────────────────────────────────────────────
//
// The founder's complaint (2026-11-24): after the setup and a docs transfer the workbench looked done, but the
// description had one field, the architecture was a placeholder, rule sets, conventions, tasks, own skills and agents
// and the artifacts were empty — and nothing said so. Each part here is a finding only when it is really empty AND
// the project has what fills it; the finding names the way (agent, skill, tool). Own skills, agents and module cards
// are the groups foreign and readable; the architecture is the doc writer's gap when that helper is on.

/** Folders that belong to an app, a build or a mail: their HTML is part of the product, not an artifact. */
const APP_DIRS = /^(apps?|packages|public|static|src|lib|dist|build|out|site|www|templates?|e?mails?|mail-.*|.*-templates|vendor|coverage|android|ios|supabase|functions|tests?|__tests__|e2e.*|fixtures|node_modules)$/i;

/** A small walk of its own (the file list of the run is capped): paths below the project that `want` takes. */
function walkFor(host, root, want, { depth = 3, skip = SKIP, cap = 200 } = {}) {
  const out = [], wb = path.resolve(root);
  const walk = (d, n) => {
    for (const e of list(d)) {
      if (out.length >= cap) return;
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (n < depth && path.resolve(f) !== wb && !skip.has(e.name) && !(skip.test && skip.test(e.name)) && !e.name.startsWith('.')) walk(f, n + 1); continue; }
      const rel = slash(path.relative(host, f));
      if (want(rel, e.name)) out.push(rel);
    }
  };
  walk(host, 0);
  return out;
}
const appSkip = { has: n => SKIP.has(n), test: n => APP_DIRS.test(n) };

/**
 * A page that belongs to a tool or to the docs, never an artifact: under a folder of a tool, a test or the docs
 * (tools/, scripts/, docs/ …), in a folder below the project with its own package.json, or with scripts beside it
 * (Mnemorya: tools/hero-simulationen, tools/mnemo3d-preview, brain-preview runs — developer pages, not designs).
 */
const TOOL_DIRS = /^(tools?|tooling|scripts?|bin|dev-?tools?|playground|sandbox|examples?|demos?|spec|docs?|documentation|wiki)$/i;
const pageSkip = { has: n => SKIP.has(n), test: n => APP_DIRS.test(n) || TOOL_DIRS.test(n) };
function toolPage(host, rel) {
  const segs = rel.split('/').slice(0, -1);
  if (segs.some(d => APP_DIRS.test(d) || TOOL_DIRS.test(d))) return true;
  for (let i = segs.length; i > 0; i--) {
    const dir = path.join(host, ...segs.slice(0, i));
    if (fs.existsSync(path.join(dir, 'package.json'))) return true;
    if (i === segs.length && list(dir).some(e => e.isFile() && /\.(m?js|cjs|ts|py|sh|ps1)$/i.test(e.name))) return true;
  }
  return false;
}

/**
 * Where the company keeps designs (place.yaml): the sibling <repo>-design (else one ending in -design), and whether a
 * sibling's library is found here (Memory › Artifacts then shows it, read only; lib/asset-siblings.js). The core holds
 * code, brain, tech docs and tests — an empty own library is right there, and a design page in it belongs to -design.
 */
function designHome(root) {
  let sibs = [], own = '';
  try { const S = require('./siblings'); sibs = S.list(root).filter(x => x.group === 'sibling'); own = S.own(root); } catch { sibs = []; }
  const design = sibs.find(x => own && x.name === own + '-design') || sibs.find(x => /-design$/.test(x.name)) || null;
  return { design: design ? design.name : '', found: sibs.some(x => x.workbench) };
}

/** The description's fields that are empty (in the work language), and whether the head's description is. */
function descriptionGaps(root, host, t) {
  try {
    const pd = require('./project-docs');
    const d = pd.list(root).find(x => x.id === 'description');
    if (!d || d.kind !== 'doc') return null;   // a plain file the team keeps itself: the Baseline line „Produktbeschreibung“ says enough
    const one = pd.one(root, 'description');
    const { fieldsOf } = require('./field-templates');
    const tpl = pd.templates.get(root, one.data.template);
    const has = v => (Array.isArray(v) ? v.length > 0 : String(v ?? '').trim() !== '');
    const empty = fieldsOf(tpl).filter(f => ['text', 'section', 'choice', 'list'].includes(f.kind) && !has(one.data.values[f.id])).map(f => f.name);
    if (!String(one.data.description || '').trim()) empty.unshift(t('bs.v.fill.head'));
    if (!empty.length) return null;
    return { path: slash(path.relative(host, path.resolve(root, d.path))), fields: empty, of: fieldsOf(tpl).length + 1 };
  } catch { return null; }
}

/**
 * Rule files the project keeps for its AI → { files, byImport }. The own rule files (.claude/rules, .github/instructions)
 * come from the import (lib/puzzle-import.js candidates(), kind "rules", without Cursor's — those are foreign:cursor), so
 * the Bestandsaufnahme and the import count the same; byImport says the import knows them (it then has its own finding
 * and the way to take them). An import that knows only skills (no `kind` on its candidates) gets the same two folders read
 * here. AGENTS.md (the instruction file of several AIs) counts when it says something of its own.
 */
function hostRuleFiles(host, root) {
  // the same files the import leaves out: Trinity's pointers and the copies it writes of its rule sets
  const own = rel => { const txt = read(path.join(host, rel)); return txt != null && !/<!-- trinity:(zeiger|rules )/.test(txt) ? txt : null; };
  let cands = [];
  try { cands = require('./puzzle-import').candidates(root) || []; } catch { cands = []; }
  const byImport = cands.some(c => c && c.kind);
  const out = [];
  if (byImport) out.push(...cands.filter(c => c.kind === 'rules' && c.system !== 'cursor').map(c => c.src));
  else {
    const inDir = (dir, re) => { for (const e of list(path.join(host, dir))) if (e.isFile() && re.test(e.name) && own(`${dir}/${e.name}`) != null) out.push(`${dir}/${e.name}`); };
    inDir('.claude/rules', /\.md$/i);
    inDir('.github/instructions', /\.instructions\.md$/i);
  }
  const imported = out.length;
  for (const rel of walkFor(host, root, (r, n) => n === 'AGENTS.md', { depth: 3, cap: 40 })) {
    const txt = own(rel);
    if (txt != null && require('./project-docs').realText(ownText(txt)).length >= 200) out.push(rel);
  }
  return { files: out, byImport: byImport && imported > 0, agentsMd: out.length - imported };
}

/** Tasks on the board that are not the Bestandsaufnahme's own (flow „Einzug“). */
function boardTasks(root) {
  try {
    const flows = require('./flows'), t = tr(root);
    const einzug = new Set([state(root).flow, flows.toTaskSlug(t('bs.flow'))].filter(Boolean));
    return flows.scanAllTasks(root).filter(x => !einzug.has(x.flow)).length;
  } catch { return 0; }
}
const BOARDS = ['.claude/TASKBOARD.md', 'TASKBOARD.md', 'docs/TASKBOARD.md', 'TODO.md', 'docs/TODO.md', 'BACKLOG.md', 'docs/BACKLOG.md', 'ROADMAP.md', 'docs/ROADMAP.md'];
const ROADMAPS = ['docs/roadmap', 'docs/Roadmap', 'roadmap', 'docs/planning', 'docs/planung'];

/** The library's artifacts: pages and links to pages elsewhere (claude.ai, Figma …), not a page that belongs to a doc. */
function libraryArtifacts(root) {
  try {
    const docs = slash(path.relative(root, path.join(paths(root).memoryDir, 'docs'))) + '/';
    return require('./assets').list(root).filter(a => (a.type === 'page' || a.external) && !String(a.file || '').startsWith(docs)).length;
  } catch { return 0; }
}

/** The findings of the group „fill“. ctx: { dirs (folders with code), rules (lint and format files) } */
function emptyParts(root, host, t, ctx) {
  const out = [];
  const cmd = (() => { const back = paths(root).fromHost; return back ? `node ${back}/trinity.js` : 'node trinity.js'; })();
  const memory = slash(path.relative(host, paths(root).memoryDir));
  const sizeOf = (n, s, m) => (n <= s ? 'S' : n <= m ? 'M' : 'L');

  // the project description: every field of its template, and the one sentence in the head
  const desc = descriptionGaps(root, host, t);
  if (desc) out.push({ id: 'fill:description', kind: 'fill', who: 'review', size: sizeOf(desc.fields.length, 3, 6), data: { part: 'description', ...desc } });

  // the architecture: the doc writer's gap (group docs) when that helper is on; else here
  if (!helperOn(root, 'doc-writer')) {
    let it = null;
    try { it = require('./basis').check(root).items.find(x => x.id === 'architecture'); } catch { it = null; }
    if (it && ['missing', 'thin'].includes(it.status)) out.push({ id: 'fill:architecture', kind: 'fill', who: 'review', size: 'M', mirror: 'architecture', data: { part: 'architecture', path: it.found[0] || slash(path.relative(host, require('./project-docs').archFile(require('./project-docs').dir(root)))), status: it.status } });
  }

  // rule sets: only Trinity's own (trinity-core) while the project keeps rule files for its AI
  let ids = [];
  try { ids = require('./rules').list(root).map(r => r.id); } catch { ids = []; }
  let kernIds = [];
  try { kernIds = require('./core').suite().parts.filter(p => p.kind === 'rules').map(p => p.name); } catch { kernIds = []; }
  if (!ids.some(id => !kernIds.includes(id))) {
    const { files, byImport, agentsMd } = hostRuleFiles(host, root);
    const data = { part: 'rules', files: files.slice(0, 30), n: files.length, kern: ids };
    // the import has its finding for the rule files (foreign:rules) and takes them: one line here, no second task;
    // an AGENTS.md with rules of its own no import takes — then the task is only about those (sub "agents")
    const agents = files.slice(files.length - agentsMd);
    if (byImport && !agentsMd) out.push({ id: 'fill:rules', kind: 'fill', who: '', size: '', task: false, mirror: 'foreign:rules', data: { ...data, via: true } });
    else if (byImport) out.push({ id: 'fill:rules', kind: 'fill', who: 'review', size: sizeOf(agentsMd, 3, 10), data: { ...data, files: agents, sub: 'agents' } });
    else if (files.length) out.push({ id: 'fill:rules', kind: 'fill', who: 'review', size: sizeOf(files.length, 3, 10), data });
  }

  // conventions: none while there is code; with lint/format files the finding „Konventionen aus …“ does the job
  let conv = 0;
  try { conv = require('./conventions').list(root).length; } catch { conv = 0; }
  if (!conv && ctx.dirs.length) {
    const dirs = ctx.dirs.slice(0, 6).map(d => d.dir);
    if (ctx.rules.length) out.push({ id: 'fill:conventions', kind: 'fill', who: '', size: '', task: false, mirror: 'rules:config', data: { part: 'conventions', dirs, files: ctx.rules, via: true } });
    else out.push({ id: 'fill:conventions', kind: 'fill', who: 'review', size: 'M', ...(helperOn(root, 'conventions-reader') ? { helper: 'conventions-reader' } : {}), data: { part: 'conventions', dirs, files: [] } });
  }

  // tasks: an empty board while the project keeps its open work somewhere else
  if (!boardTasks(root)) {
    const paths0 = BOARDS.filter(f => fs.existsSync(path.join(host, f)));
    for (const d of ROADMAPS) { const n = list(path.join(host, d)).filter(e => e.isFile() && DOC.test(e.name)).length; if (n) paths0.push(`${d}/ (${n})`); }
    if (paths0.length) out.push({ id: 'fill:tasks', kind: 'fill', who: 'review', size: 'M', data: { part: 'tasks', paths: paths0, cmd } });
  }

  // artifacts: HTML pages outside apps, builds, mail templates, tools and docs (toolPage). With a design sibling or a
  // sibling library found, an empty own library is right (the core keeps no designs): a design page here is a hint that
  // it belongs to <repo>-design, no task. Without siblings: the library is empty while the repo has pages.
  const pages = walkFor(host, root, r => /\.html?$/i.test(r), { depth: 4, skip: pageSkip, cap: 60 }).filter(r => !toolPage(host, r));
  const home = designHome(root);
  if (home.design || home.found) {
    if (pages.length && home.design) out.push({ id: 'move:design', group: 'info', kind: 'move', who: '', size: '', task: false, way: '', data: { paths: pages.slice(0, 20), n: pages.length, to: home.design } });
  } else if (pages.length && !libraryArtifacts(root)) out.push({ id: 'fill:artifacts', kind: 'fill', who: 'review', size: sizeOf(pages.length, 5, 20), data: { part: 'artifacts', paths: pages.slice(0, 20), n: pages.length, memory } });
  return out.map(f => ({ group: 'fill', way: 'transfer', task: true, ...f }));
}

// ── one run ──────────────────────────────────────────────────────────────────

function findings(root, t) {
  const host = projectDir(root).dir;
  const all = files(host, root);
  const out = [];
  const add = f => out.push({ way: '', task: true, ...f });

  for (const d of differences(host, all, t)) add({ id: 'diff:' + d.topic, group: 'diff', kind: 'diff', way: '', who: 'you', size: 'S', data: d });

  // a settings file a convention already names (its source) is brought in
  let cited = '';
  try { cited = require('./conventions').list(root).map(c => read(path.resolve(root, c.file)) || '').join('\n'); } catch { cited = ''; }
  const rules = ruleFiles(all).filter(f => !cited.includes(f)), dirs = codeDirs(all);
  for (const f of emptyParts(root, host, t, { rules, dirs })) add(f);

  for (const d of docsFound(root, host, all)) add({ id: 'doc:' + d.path, group: 'docs', kind: 'doc', way: 'refer', who: 'now', size: '', task: false, data: d });
  // the Baseline gaps the doc writer fills from the code (only with the helper on; else they stay lines of the Baseline)
  if (helperOn(root, 'doc-writer')) {
    let items = [];
    try { items = require('./basis').check(root).items; } catch { items = []; }
    for (const i of items.filter(x => DOC_HELP.includes(x.id) && ['missing', 'thin'].includes(x.status))) {
      add({ id: 'gap:' + i.id, group: 'docs', kind: 'gap', way: 'transfer', who: 'review', size: i.id === 'architecture' ? 'M' : 'S', helper: 'doc-writer', data: { std: i.id, name: i.name, path: i.found[0] || i.to || i.check[0] || '', status: i.status, reason: i.reason || '' } });
    }
  }

  if (rules.length) add({ id: 'rules:config', group: 'rules', kind: 'rules', way: 'transfer', who: 'ai', size: 'S', ...(helperOn(root, 'conventions-reader') ? { helper: 'conventions-reader' } : {}), data: { files: rules } });

  // Puzzle-Regeln (lib/puzzle-rules.js): the project's puzzles that do not look as set → one job for the AI
  let pr = { deviations: [] };
  try { pr = require('./puzzle-rules').check(root); } catch { /* no rules */ }
  if (pr.deviations.length) {
    const files = [...new Set(pr.deviations.map(d => d.path))];
    add({ id: 'rules:normalize', group: 'rules', kind: 'normalize', way: 'transfer', who: 'review', size: files.length > 8 ? 'L' : files.length > 2 ? 'M' : 'S', data: { files, rules: [...new Set(pr.deviations.map(d => d.rule))], items: pr.deviations.slice(0, 60) } });
  }

  const instr = instructionFiles(host, all);
  if (instr.length) add({ id: 'foreign:instr', group: 'foreign', kind: 'instr', way: 'refer', who: 'now', size: '', task: false, data: { files: instr } });
  // own agents, skills and rule files: what the import finds (lib/puzzle-import.js), folder agents included; with the
  // helper on, each finding carries the keys its check („Prüfen“) and take go by
  const im = helperOn(root, 'import');
  let own = [];
  try { own = require('./puzzle-import').candidates(root); } catch { own = []; }
  // a puzzle the brain has under the same name is not foreign any more: Prüfen shows it as „Umstellen“ (the person's yes)
  let pending = [];
  try { const pim = require('./puzzle-import'); pending = own.filter(c => pim.brainOf(root, c.kind, pim.targetOf(root, c.name), c.name)); own = own.filter(c => !pending.includes(c)); } catch { /* keep all */ }
  const keys = list => (im ? { keys: list.map(c => c.key) } : {});
  // … but it is not done either while its original in .claude/ or .github/ is no pointer yet: Claude sees both, and the
  // brain version is a draft nobody switched to. One finding for all of them; the way is Prüfen › Umstellen after the yes
  if (pending.length) {
    const names = {};
    for (const c of pending) (names[c.kind] = names[c.kind] || []).push(c.name);
    add({ id: 'foreign:switch', group: 'foreign', kind: 'switch', way: 'transfer', who: 'you', size: pending.length > 12 ? 'L' : pending.length > 3 ? 'M' : 'S', ...(im ? { helper: 'import' } : {}), data: { names, n: pending.length, files: pending.map(c => c.src), ...keys(pending) } });
  }
  for (const c of own.filter(x => x.kind === 'agents')) {
    const a = c.name;
    add({ id: 'foreign:agent:' + a, group: 'foreign', kind: 'agent', way: im ? 'transfer' : 'refer', who: 'review', size: 'S', ...(im ? { helper: 'import' } : {}), data: { name: a, path: c.src, role: /review/i.test(a) ? 'reviewer' : /test/i.test(a) ? 'tester' : /plan/i.test(a) ? 'planner' : '', ...keys([c]) } });
  }
  const sk = own.filter(x => x.kind === 'skills');
  if (sk.length) add({ id: 'foreign:skills', group: 'foreign', kind: 'skills', way: 'transfer', who: 'review', size: sk.length > 8 ? 'L' : sk.length > 1 ? 'M' : 'S', ...(im ? { helper: 'import' } : {}), data: { names: [...new Set(sk.map(c => c.name))], ...keys(sk) } });
  const rl = own.filter(x => x.kind === 'rules' && x.system !== 'cursor');
  if (rl.length) add({ id: 'foreign:rules', group: 'foreign', kind: 'ownrules', way: 'transfer', who: 'review', size: rl.length > 8 ? 'L' : rl.length > 1 ? 'M' : 'S', ...(im ? { helper: 'import' } : {}), data: { names: rl.map(c => c.name), files: rl.map(c => c.src), ...keys(rl) } });
  const cursor = all.filter(f => /^\.cursor\/rules\//.test(f) || f === '.cursorrules');
  const cr = own.filter(x => x.kind === 'rules' && x.system === 'cursor');
  if (cursor.length) add({ id: 'foreign:cursor', group: 'foreign', kind: 'cursor', way: 'transfer', who: 'review', size: 'S', ...(im && cr.length ? { helper: 'import' } : {}), data: { files: cursor, ...(cr.length ? keys(cr) : {}) } });
  const hooks = ownHooks(host);
  if (hooks) add({ id: 'foreign:hooks', group: 'foreign', kind: 'hooks', way: 'refer', who: 'now', size: '', task: false, data: { n: hooks } });
  const mcp = otherMcp(host);
  if (mcp.length) add({ id: 'foreign:mcp', group: 'foreign', kind: 'mcp', way: 'refer', who: 'now', size: '', task: false, data: { names: mcp } });
  if (all.some(f => /everything-claude-code|^\.claude\/commands\/.+\.md$/i.test(f))) add({ id: 'foreign:commands', group: 'foreign', kind: 'commands', way: 'transfer', who: 'review', size: 'M', data: { files: all.filter(f => /^\.claude\/commands\//.test(f)).slice(0, 12) } });

  if (dirs.length && moduleCards(root) < Math.min(dirs.length, 3)) add({ id: 'readable:modules', group: 'readable', kind: 'modules', way: 'transfer', who: 'ai', size: dirs.length > 8 ? 'M' : 'S', data: { dirs: dirs.slice(0, 12).map(d => d.dir) } });

  const td = todos(host, all), un = untested(all, dirs), g = gitFacts(host);
  add({ id: 'info:facts', group: 'info', kind: 'info', way: '', who: '', size: '', task: false, data: { todo: td.n, todoBy: td.by, untested: un, people: g.people, active: g.active, files: all.length } });
  if (td.n) add({ id: 'info:todo', group: 'info', kind: 'todo', way: '', who: 'you', size: td.n > 20 ? 'M' : 'S', task: false, data: td });
  return out;
}

/** The run, merged with what was decided before: ways, picks, tasks (done when in the last step of their flow). */
function merge(root, list0, st) {
  const ways = st.ways || {}, picks = st.picks || {}, tk = st.tasks || {};
  let byId = {}, last = {};
  try { const fl = require('./flows'); for (const f of fl.loadWorkflowConfig(root).flows) last[f.id] = f.steps.length; for (const x of fl.scanAllTasks(root)) byId[x.id] = x; } catch { byId = {}; }
  // done = in the last step of its flow; gone = the task was removed
  const stOf = id => { const x = byId[id]; if (!id) return ''; if (!x) return 'gone'; return x.stepN && x.stepN === last[x.flow] ? 'done' : x.stepN > 1 ? 'doing' : 'open'; };
  const ai = (st.ai || []).map(f => ({ way: '', task: true, who: 'review', size: 'S', ...f, by: 'ai' }));
  const seen = new Set(st.seen || []);
  return [...list0, ...ai].map(f => {
    const way = ways[f.id] !== undefined ? ways[f.id] : f.way;
    const pick = f.kind === 'diff' ? picks[f.data.topic] || '' : '';
    // a task that was removed (its folder is gone) no longer blocks making a new one
    const taskId = tk[f.id] && stOf(tk[f.id]) !== 'gone' ? tk[f.id] : '';
    // a decided difference is the AI's job from then on
    return { ...f, way, pick, who: f.kind === 'diff' && pick ? 'ai' : f.who, taskId, taskState: stOf(taskId), isNew: st.seen ? !seen.has(f.id) : false };
  });
}

function pctOf(root, fs0) {
  let b = { counts: { ok: 0, no: 0 }, items: [] };
  try { b = require('./basis').check(root); } catch { /* no basis */ }
  const bn = b.items.length - (b.counts.no || 0), bok = b.counts.ok || 0;
  // a gap counts once, as its Baseline line; a finding that mirrors another (fill:architecture, fill:conventions via rules:config) too
  const act = fs0.filter(f => f.group !== 'info' && f.kind !== 'gap' && !f.mirror);
  const done = act.filter(f => f.way === 'leave' || (f.kind === 'diff' ? f.pick : f.who === 'now' ? f.way === 'refer' || f.way === 'leave' : f.taskState === 'done')).length;
  const n = bn + act.length;
  return { pct: n ? Math.round(100 * (bok + done) / n) : 100, after: n ? Math.round(100 * (bok + act.length) / n) : 100 };
}

function shape(root, fs0, st, lang) {
  const { pct, after } = pctOf(root, fs0);
  const groups = GROUPS.map(g => ({ group: g, items: fs0.filter(f => f.group === g) })).filter(g => g.items.length);
  // open = not done yet: no task, or its task is not in the last step (a decided difference counts until its task is done)
  const open = fs0.filter(f => f.task && f.way !== 'leave' && f.taskState !== 'done' && (f.kind !== 'diff' || !f.pick || f.taskId));
  const count = w => open.filter(f => f.who === w).length;
  return { ok: true, never: !st.at, at: st.at || '', lang, pct, after, groups, items: fs0, counts: { tasks: open.length, ai: count('ai'), review: count('review'), you: count('you'), diffs: fs0.filter(f => f.kind === 'diff' && !f.pick).length, now: fs0.filter(f => f.who === 'now' && f.way === 'refer').length, empty: fs0.filter(f => f.group === 'fill' && f.way !== 'leave').length }, flow: st.flow || '' };
}

function run(root, { lang, write = false, commit = false } = {}) {
  const t = tr(root);
  const fs0 = findings(root, t);
  const st = state(root);
  if (write) {
    const at = new Date().toISOString(); // one stamp for state and view
    saveState(root, prev => ({ at, seen: fs0.map(f => f.id), diffs: fs0.filter(f => f.kind === 'diff').map(f => ({ topic: f.data.topic, propose: f.data.propose, files: f.data.files.map(x => ({ path: x.path, line: x.line, say: x.say })), labels: f.data.labels })) }));
    const v = shape(root, merge(root, fs0, { ...st, at, seen: st.seen }), { ...st, at }, lang);
    writeReport(root, v);
    const touched = syncPointers(root);
    const c = commit ? commitIt(root, 'bs.run', touched) : {};
    return { ...v, committed: !!c.committed };
  }
  return shape(root, merge(root, fs0, st), st, lang);
}
function view(root, { lang } = {}) { return run(root, { lang }); }

// ── what the findings become ─────────────────────────────────────────────────

/** The words a „fill“ finding's texts take (the page builds the same in ui/app/components/BaselineStocktake.js). */
function fillVars(d) {
  const j = a => (a || []).join(', ');
  return { n: d.n || (d.fields || d.files || d.paths || []).length, fields: j(d.fields), path: d.path || '', files: j(d.files), dirs: j(d.dirs), paths: j(d.paths), kern: j(d.kern), cmd: d.cmd || '', memory: d.memory || '' };
}

/** The names of foreign:switch in one line: per kind, kind by kind (skills, agents, rules). */
const switchNames = d => Object.values(d.names || {}).map(a => a.join(', ')).join(' · ');

/** The title and the job of a finding in the work language. */
function textOf(t, f) {
  const d = f.data || {};
  const j = a => (a || []).join(', ');
  switch (f.kind) {
    case 'diff': return { title: t('bs.t.diff.' + d.topic), job: [t('bs.j.diff', { topic: t('bs.t.diff.' + d.topic) }), ...d.files.map(x => `- ${x.path}:${x.line} → ${d.labels[x.say]}${x.run ? ' (' + t('bs.run.' + x.run) + ')' : ''}`), t('bs.j.diff.ask')].join('\n') };
    case 'doc': return { title: t('bs.t.doc', { path: d.path }), job: '' };
    case 'gap': return { title: t('bs.t.gap', { name: d.name }), job: t(d.status === 'thin' ? 'bs.j.gap.thin' : 'bs.j.gap', { name: d.name, path: d.path }) };
    case 'rules': return { title: t('bs.t.rules', { files: j(d.files) }), job: t('bs.j.rules', { files: j(d.files) }) };
    case 'normalize': return { title: t('bs.t.normalize', { n: d.files.length }), job: [t('bs.j.normalize'), ...d.items.map(x => `- \`${x.path}\`: ${t('pr.r.' + x.rule)} (${t('pr.w.' + x.rule + '.' + x.why, { why: x.why, n: x.n || '' })})`), t('bs.j.normalize.keep')].join('\n') };
    case 'instr': return { title: t('bs.t.instr', { files: j(d.files) }), job: '' };
    case 'agent': return { title: t('bs.t.agent', { name: d.name }), job: t(f.helper ? 'bs.j.agent.im' : 'bs.j.agent', { name: d.name, path: d.path, role: d.role || t('bs.role.any') }) };
    case 'skills': return { title: t('bs.t.skills', { n: d.names.length, names: j(d.names) }), job: t(f.helper ? 'bs.j.skills.im' : 'bs.j.skills', { names: j(d.names) }) };
    case 'move': return { title: t('bs.t.move', { to: d.to, paths: j(d.paths), n: d.n }), job: '' };
    case 'switch': return { title: t('bs.t.switch', { n: d.n }), job: t('bs.j.switch', { names: switchNames(d), files: j(d.files) }) };
    case 'ownrules': return { title: t('bs.t.ownrules', { n: d.names.length, names: j(d.names) }), job: t(f.helper ? 'bs.j.ownrules.im' : 'bs.j.ownrules', { files: j(d.files) }) };
    case 'cursor': return { title: t('bs.t.cursor', { files: j(d.files) }), job: t(f.helper ? 'bs.j.cursor.im' : 'bs.j.cursor', { files: j(d.files) }) };
    case 'commands': return { title: t('bs.t.commands', { n: d.files.length }), job: t('bs.j.commands', { files: j(d.files) }) };
    case 'hooks': return { title: t('bs.t.hooks', { n: d.n }), job: '' };
    case 'mcp': return { title: t('bs.t.mcp', { names: j(d.names) }), job: '' };
    case 'modules': return { title: t('bs.t.modules', { n: d.dirs.length, dirs: j(d.dirs) }), job: t('bs.j.modules', { dirs: j(d.dirs) }) };
    case 'todo': return { title: t('bs.t.todo', { n: d.n }), job: t('bs.j.todo', { n: d.n, dirs: d.by.map(x => x.dir).join(', ') }) };
    case 'info': return { title: t('bs.t.info', { files: d.files, todo: d.todo, people: d.people }), job: '' };
    case 'fill': return { title: t('bs.t.fill.' + d.part, fillVars(d)), job: f.task === false ? '' : t('bs.j.fill.' + d.part + (d.sub ? '.' + d.sub : ''), fillVars(d)) };
    default: return { title: f.title || f.id, job: f.job || '' };
  }
}

/** The flow „Einzug“ (Offen · In Arbeit · Durchsicht · Fertig); made when it is not there. → its id */
function flowId(root) {
  const flows = require('./flows'), t = tr(root);
  const cfg = flows.loadWorkflowConfig(root);
  const known = state(root).flow;
  const have = cfg.flows.find(f => f.id === known) || cfg.flows.find(f => f.id === flows.toTaskSlug(t('bs.flow')));
  if (have) { if (have.id !== known) saveState(root, () => ({ flow: have.id })); return have.id; }
  const steps = ['bs.flow.s1', 'bs.flow.s2', 'bs.flow.s3', 'bs.flow.s4'].map(k => ({ name: t(k) }));
  // never the default: a project without flows gets Trinity's Kanban first, so new everyday tasks do not land in „Einzug“
  const base = cfg.flows.length ? cfg.flows : [flows.kanbanFor(root)];
  const next = { ...cfg, flows: [...base, { name: t('bs.flow'), on: true, default: false, info: t('bs.flow.info'), steps }] };
  flows.storeWorkflowConfig(root, next);
  const id = flows.toTaskSlug(t('bs.flow'));
  saveState(root, () => ({ flow: id }));
  return id;
}

/** One task per finding (that can become one and has none yet). → { made: [{ id, task }], skipped } */
function tasks(root, ids, { lang, commit = false } = {}) {
  const t = tr(root), flows = require('./flows');
  const v = view(root, { lang });
  const want = new Set(Array.isArray(ids) ? ids.map(String) : []);
  const chosen = v.items.filter(f => want.has(f.id) && f.task && !f.taskId && f.way !== 'leave');
  if (!chosen.length) return { made: [], skipped: [...want] };
  const flow = flowId(root), made = [];
  for (const f of chosen) {
    const { title, job } = textOf(t, f);
    const who = f.helper ? t('bs.helper.' + f.helper) : t('bs.who.' + f.who);
    const body = [`**${t('bs.task.who')}:** ${who} · **${t('bs.task.size')}:** ${f.size || 'S'} · **${t('bs.task.from')}:** ${t('bs.task.run')}`, '', `## ${t('bs.task.job')}`, '', job || title, ...(f.helper ? ['', t('bs.j.helper.' + f.helper)] : []), '', t('bs.task.done')].join('\n');
    const task = flows.addNewTask(root, { title, flow, body });
    made.push({ id: f.id, task: task.id, dir: task.dir });
  }
  saveState(root, prev => ({ tasks: { ...(prev.tasks || {}), ...Object.fromEntries(made.map(m => [m.id, m.task])) } }));
  const c = commit ? commitTasks(root, made.map(m => m.dir), 'bs.tasks', { n: made.length }) : {};
  return { made: made.map(({ dir, ...m }) => m), skipped: [...want].filter(id => !made.some(m => m.id === id)), committed: !!c.committed };
}

/** A difference decided: the pick is kept; a task tells the AI exactly which lines to adapt. */
function pick(root, topic, say, { lang, task = true, commit = false } = {}) {
  const t = tr(root), flows = require('./flows');
  const v = view(root, { lang });
  const f = v.items.find(x => x.kind === 'diff' && x.data.topic === topic);
  if (!f) throw new Error(t('bs.err.topic', { topic }));
  if (!f.data.options.includes(say)) throw new Error(t('bs.err.say', { say, options: f.data.options.join(', ') }));
  saveState(root, prev => ({ picks: { ...(prev.picks || {}), [topic]: say } }));
  let made = null, dir = null;
  const changes = f.data.after[say];
  if (task && changes.length) {
    const label = f.data.labels[say];
    // the place by its text, not its number: the Trinity part on top of the file grows and shrinks with the open differences
    const lines = changes.map(c => `- \`${c.path}\`\n  - ${c.del.split('\n').join(' / ')}\n  + ${c.add.split('\n').join(' / ')}${c.prose ? ' ' + t('bs.j.prose') : ''}`);
    const body = [`**${t('bs.task.who')}:** ${t('bs.who.ai')} · **${t('bs.task.size')}:** S · **${t('bs.task.from')}:** ${t('bs.task.run')}`, '', `## ${t('bs.task.job')}`, '', t('bs.j.pick', { topic: t('bs.t.diff.' + topic), label }), '', ...lines, '', t('bs.task.done')].join('\n');
    const created = flows.addNewTask(root, { title: t('bs.t.pick', { topic: t('bs.t.diff.' + topic), label }), flow: flowId(root), body });
    saveState(root, prev => ({ tasks: { ...(prev.tasks || {}), [f.id]: created.id } }));
    made = created.id; dir = created.dir;
  }
  const touched = syncPointers(root);
  const c = commit ? commitTasks(root, dir ? [dir] : [], 'bs.pick', { topic: t('bs.t.diff.' + topic), label: f.data.labels[say] }, touched) : {};
  return { topic, say, task: made, changes, committed: !!c.committed };
}

/** refer · transfer · leave · '' (back to the proposal). refer on a doc: it goes on Memory › Projekt as a linked file. */
function way(root, id, w) {
  const t = tr(root);
  if (w && !WAYS.includes(w)) throw new Error(t('bs.err.way', { ways: WAYS.join(', ') }));
  const v = view(root);
  const f = v.items.find(x => x.id === id);
  if (!f) throw new Error(t('bs.err.id', { id }));
  let linked = null;
  if (w === 'refer' && f.kind === 'doc') {
    const host = projectDir(root).dir, abs = path.join(host, f.data.path);
    const name = path.basename(f.data.path).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
    if (DOC.test(f.data.path)) linked = require('./project-docs').add(root, { kind: 'link', path: slash(path.relative(root, abs)), name: name.charAt(0).toUpperCase() + name.slice(1), ai: true });
  }
  saveState(root, prev => { const ways = { ...(prev.ways || {}) }; if (w) ways[id] = w; else delete ways[id]; return { ways }; });
  return { id, way: w, linked };
}

/** All docs that are proposed for „verweisen“ go onto Memory › Projekt in one go (the setup does this). */
function referAll(root) {
  const v = view(root);
  return v.items.filter(f => f.kind === 'doc' && f.way === 'refer').map(f => way(root, f.id, 'refer'));
}

/** A finding the AI adds (Mit KI tiefer): { group, title, job, paths, who, size } */
function find(root, f = {}) {
  const t = tr(root);
  const group = GROUPS.includes(f.group) ? f.group : 'rules';
  const title = String(f.title || '').trim().slice(0, 200);
  if (!title) throw new Error(t('bs.err.find'));
  const id = 'ai:' + require('./flows').toTaskSlug(title).slice(0, 48);
  const one = { id, group, kind: 'ai', title, job: String(f.job || '').slice(0, 4000), who: WHO.includes(f.who) ? f.who : 'review', size: SIZES.includes(f.size) ? f.size : 'S', way: WAYS.includes(f.way) ? f.way : 'transfer', data: { paths: (Array.isArray(f.paths) ? f.paths : []).map(String).slice(0, 12) } };
  saveState(root, prev => ({ ai: [...(prev.ai || []).filter(x => x.id !== id), one] }));
  return one;
}

/** The differences nobody decided yet: [{ topic, name, files: ['CLAUDE.md:6 → Jest', …] }] */
function openDiffs(root) {
  const st = state(root), picks = st.picks || {};
  const t = tr(root);
  return (st.diffs || []).filter(d => !picks[d.topic]).map(d => ({ topic: d.topic, name: t('bs.t.diff.' + d.topic), files: d.files.map(x => `${x.path}:${x.line} → ${(d.labels || {})[x.say] || x.say}`) }));
}

// ── report and pointers ─────────────────────────────────────────────────────

function writeReport(root, v) {
  const t = tr(root);
  let name = '';
  try { name = require('./overview').project(root).name || ''; } catch { /* plain */ }
  const out = [`# ${t('bs.r.title', { name: name || path.basename(projectDir(root).dir) })}`, '', t('bs.r.head', { pct: v.pct, after: v.after, at: v.at.slice(0, 10) }), '', `<!-- ${t('bs.r.note')} -->`];
  for (const g of v.groups) {
    out.push('', `## ${t('bs.g.' + g.group)}`, '');
    for (const f of g.items) {
      const { title } = textOf(t, f);
      const tail = [f.helper ? t('bs.helper.' + f.helper) : f.who ? t('bs.who.' + f.who) : '', f.size, f.way ? t('bs.way.' + f.way) : '', f.taskId, f.kind === 'diff' && f.pick ? '✓ ' + f.data.labels[f.pick] : ''].filter(Boolean).join(' · ');
      out.push(`- ${title}${tail ? ' · ' + tail : ''}`);
      if (f.kind === 'diff') for (const x of f.data.files) out.push(`  - \`${x.path}:${x.line}\` ${f.data.labels[x.say]}${x.run ? ' (' + t('bs.run.' + x.run) + ')' : ''}`);
    }
  }
  fs.mkdirSync(path.dirname(reportFile(root)), { recursive: true });
  fs.writeFileSync(reportFile(root), out.join('\n') + '\n', 'utf8');
}

/** The pointer block in the instruction files names the open differences. → the files touched */
function syncPointers(root) { try { return require('./core').ready(root) ? require('./pointers').apply(root).touched || [] : []; } catch { return []; } }

/** The new tasks, the flow „Einzug“, basis.json (and with pointers the instruction files that changed). */
function commitTasks(root, dirs, key, vars, pointers = false) {
  const fl = require('./flows');
  const list = [...dirs, basisFile(root), path.join(paths(root).projectDir, 'workflow.json')];
  const id = state(root).flow; if (id) list.push(path.join(paths(root).tasksDir, id));
  if (pointers) list.push(...pointers);
  try { return fl.commitChangedFiles(root, list.filter(p => fs.existsSync(p)), 'trinity: ' + require('./i18n').commitMsg(root, key, vars), false); } catch { return {}; }
}

function commitIt(root, key, more = []) {
  try { return require('./flows').commitChangedFiles(root, [basisFile(root), reportFile(root), ...more].filter(p => fs.existsSync(p)), 'trinity: ' + require('./i18n').commitMsg(root, key), false); } catch { return {}; }
}

module.exports = { run, view, tasks, pick, way, referAll, find, openDiffs, differences, sayings, textOf, fillVars, emptyParts, state, commitIt, reportFile, helperOn, WAYS, WHO, SIZES, GROUPS, HELPERS, DOC_HELP };
