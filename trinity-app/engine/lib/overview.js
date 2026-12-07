'use strict';

/**
 * overview.js — the Übersicht: pages made of blocks, and the numbers behind them.
 *
 * Numbers come from what the project already has: the task folders (created, step, kind,
 * owner) and git (when a task moved, who committed, skill runs). Nothing is counted twice:
 *   created  the task's `created:` field, else the date of its "task: new" commit
 *   done     the date of the commit that moved it into the last step of its flow
 *   person   `owner:` / `assignee:` in the task, else whoever created it
 *
 * Pages: the team's in trinity-memory/overview/pages.json (in git), one's own in
 * .cache/overview-me.json (this machine only). Without any, Trinity shows its simple page.
 * Code blocks: trinity-memory/overview/blocks/<id>/ (team) or .cache/overview-blocks/<id>/
 * (only for me), three parts, each one file: widget.html (the tile; older blocks: block.html),
 * page.html (its own page) and modal.html (a slide in the welcome). block.json holds the
 * title, what it may read and per part its trigger: Hook → Bedingung (lib/channels.js).
 * A block says what it may read; the page gives it nothing else.
 */

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { paths } = require('./paths.js');
const flows = require('./flows.js');

const DAY = 86400000;
const runGit = (root, args) => { try { return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, maxBuffer: 32 * 1024 * 1024 }).toString(); } catch { return ''; } };
// git log reads only the history: its answer stays the same until the next commit (lib/git-head.js); one Übersicht
// asked the task history three times
const tryGit = (root, args) => (args[0] === 'log' ? require('./git-head').sameCommit(root, 'overview:' + args.join('\0'), () => runGit(root, args)) : runGit(root, args));
const dirOf = root => path.join(paths(root).memoryDir, 'overview');
const teamFile = root => path.join(dirOf(root), 'pages.json');
const meFile = root => path.join(root, '.cache', 'overview-me.json');
const blocksTeam = root => path.join(dirOf(root), 'blocks');
const blocksMe = root => path.join(root, '.cache', 'overview-blocks');
const NEEDS = ['tasks', 'commits', 'graph', 'skills', 'ki', 'pipelines', 'pipeline-runs'];
// what a block may change, each only after the person confirms it in the workbench (core/blockframe.js)
const WRITES = ['pipelines'];
const PART_FILES = { widget: 'widget.html', page: 'page.html', modal: 'modal.html' };
// the blocks Trinity brings: in the project's program, else next to this script (tests, older layouts)
const templatesDir = root => [path.join(paths(root).setupDir, 'overview-blocks'), path.join(__dirname, '..', '..', 'setup', 'overview-blocks')].find(d => fs.existsSync(d)) || '';
const SPANS = [3, 4, 6, 8, 9, 12];
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^0-9a-z]+/g, '-').replace(/^-+|-+$/g, '');

// ── who am I ────────────────────────────────────────────────────────────────

// the git name, asked a few times per Übersicht: kept while the repo's config and ~/.gitconfig are unchanged
let meMemo = { root: '', stamp: '', value: null };
function whoAmI(root) {
  const stamp = require('./git-head').configStamp(root);
  if (stamp && meMemo.root === root && meMemo.stamp === stamp) return { ...meMemo.value };
  const value = { name: tryGit(root, ['config', 'user.name']).trim(), email: tryGit(root, ['config', 'user.email']).trim().toLowerCase() };
  meMemo = { root, stamp, value };
  return { ...value };
}

// ── task events from git: "task: <verb> <id>" with date and author ───────────

// the tasks folder and the folders under „Gelesen aus“, for git log
const taskRels = root => [paths(root).tasksDir, ...require('./puzzle-map').readDirs(root, 'tasks')].map(d => path.relative(root, d).replace(/\\/g, '/'));

function taskEvents(root) {
  const raw = tryGit(root, ['log', '--format=%x1e%aI%x1f%an%x1f%ae%x1f%s', '--', ...taskRels(root)]);
  const out = [];
  for (const rec of raw.split('\u001e')) {
    const [at, name, email, subject] = rec.trim().split('\x1f');
    const m = /^task:\s*(\S+)\s+(T-[A-Z0-9]+|\S+)/.exec(subject || '');
    if (m && at) out.push({ at: new Date(at), verb: m[1].toLowerCase(), id: m[2], name, email: (email || '').toLowerCase() });
  }
  return out.reverse();                                                      // oldest first
}

/**
 * When each task's folder or file first came into git, and by whom — one call for all tasks.
 * Fills in tasks that have no `created:` and no "task: new" commit (e.g. moved from the old layout).
 */
function firstAdds(root) {
  const rels = taskRels(root);
  const raw = tryGit(root, ['log', '--diff-filter=A', '--format=%x1e%aI%x1f%an%x1f%ae', '--name-only', '--', ...rels]);
  const lastTouch = {};
  for (const rec of raw.split('\u001e')) {
    const [head, ...files] = rec.trim().split(/\r\n|\n/);
    const [at, name, email] = (head || '').split('\x1f');
    if (!at) continue;
    for (const f of files) {
      // flows: …/T-XXXX/…  — old layout: tasks/<status>/<name>/… or tasks/<status>/<date>_<name>.md
      const rel = rels.find(r => f.startsWith(r + '/')) || rels[0];
      const segs = f.slice(rel.length + 1).split('/');
      const tid = (/(T-[A-Z0-9]{4})(\/|$)/.exec(f) || [])[1];
      const ids = tid ? [tid] : segs.length > 1 ? [segs[1].replace(/\.md$/, ''), segs[1].replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}_/, '')] : [];
      for (const id of ids) lastTouch[id] = { at: new Date(at), name, email: (email || '').toLowerCase() };   // newest first: the oldest add wins
    }
  }
  return lastTouch;
}

/** Every task with created / done dates, its person and whether it is open. */
function tasks(root) {
  const cfg = flows.loadWorkflowConfig(root);
  const lastStep = {};
  for (const f of cfg.flows) { const steps = f.steps.slice().sort((a, b) => a.n - b.n); lastStep[f.id] = steps[steps.length - 1]; }
  const ev = taskEvents(root);
  const adds = firstAdds(root);
  const byId = {};
  for (const e of ev) (byId[e.id] = byId[e.id] || []).push(e);
  return flows.scanAllTasks(root, cfg).map(t => {
    const f = t.fields || {};
    const legacy = f.legacyId || t.legacyId;
    const events = byId[t.id] || (legacy ? byId[legacy] : null) || [];
    const add = adds[t.id] || (legacy ? adds[legacy] : null) || null;
    const created = parseDate(f.created) || (events.find(e => e.verb === 'new') || {}).at || (add && add.at) || (events[0] || {}).at || null;
    const last = lastStep[t.flow];
    const isDone = t.legacy ? /done|erledigt/i.test(t.step || '') : !!last && t.step === flows.stepFolderName(last);
    let done = null;
    if (isDone) {
      const doneVerbs = new Set(['done', last ? flows.toTaskSlug(last.name) : '', last ? flows.stepFolderName(last) : ''].filter(Boolean));
      const hit = [...events].reverse().find(e => doneVerbs.has(e.verb)) || events[events.length - 1];
      done = hit ? hit.at : created;
    }
    const creator = events.find(e => e.verb === 'new') || add || events[0] || {};
    const person = f.owner || f.assignee || f.person || creator.name || '';
    return {
      id: t.id, title: t.title, kind: t.kind || f.kind || 'standard', flow: t.flow || '', flowName: t.flowName || '', step: t.step || '', stepName: t.stepName || '',
      open: !isDone, inProgress: !isDone && t.stepN > 1, created, done, person, personEmail: f.owner || f.assignee ? '' : creator.email || '',
    };
  });
}
function parseDate(v) {
  if (!v) return null;
  const d = new Date(String(v).replace(' ', 'T'));
  return isNaN(d) ? null : d;
}

// ── buckets: 7 days → days; 30 → weeks; 90 → weeks ──────────────────────────

function buckets(range, now = new Date()) {
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  if (range <= 7) return Array.from({ length: 7 }, (_, i) => { const to = new Date(end - (6 - i) * DAY); const from = new Date(to - DAY + 1); return { from, to, kind: 'day' }; });
  const weeks = range <= 30 ? 5 : 13;
  return Array.from({ length: weeks }, (_, i) => { const to = new Date(end - (weeks - 1 - i) * 7 * DAY); const from = new Date(to - 7 * DAY + 1); return { from, to, kind: 'week' }; });
}
const inside = (d, b) => d && d >= b.from && d <= b.to;

/** The numbers for a time range, for the team or for me. */
function stats(root, { range = 30, mine = false, now = new Date() } = {}) {
  const me = whoAmI(root);
  const isMe = t => !!me.name && (t.person === me.name || (t.personEmail && t.personEmail === me.email));
  const all = tasks(root).filter(t => !mine || isMe(t));
  const bs = buckets(range, now);
  const start = bs[0].from, prevStart = new Date(start - (bs[bs.length - 1].to - start));
  const created = bs.map(b => all.filter(t => inside(t.created, b)).length);
  const done = bs.map(b => all.filter(t => inside(t.done, b)).length);
  const openAt = bs.map(b => all.filter(t => t.created && t.created <= b.to && (!t.done || t.done > b.to)).length);
  const doneInRange = all.filter(t => t.done && t.done >= start);
  const lead = doneInRange.filter(t => t.created).map(t => (t.done - t.created) / DAY);
  const mean = a => (a.length ? Math.round(10 * a.reduce((s, x) => s + x, 0) / a.length) / 10 : null);
  const open = all.filter(t => t.open);
  const group = label => {
    const m = {};
    for (const t of all) {
      const k = label(t) || '';                                            // '' = ohne Angabe (the page names it)
      m[k] = m[k] || { name: k, open: 0, done: 0, lead: [] };
      if (t.open) m[k].open++;
      else if (t.done && t.done >= start) { m[k].done++; if (t.created) m[k].lead.push((t.done - t.created) / DAY); }
    }
    return Object.values(m).map(x => ({ name: x.name, open: x.open, done: x.done, lead: mean(x.lead) })).sort((a, b) => b.open + b.done - (a.open + a.done));
  };
  // open by status: the steps before the last one, per flow in order
  const cfg = flows.loadWorkflowConfig(root);
  const bySteps = [];
  for (const f of cfg.flows.filter(fl => fl.on)) {
    const steps = f.steps.slice().sort((a, b) => a.n - b.n).slice(0, -1);
    for (const s of steps) {
      const n = open.filter(t => t.flow === f.id && t.step === flows.stepFolderName(s)).length;
      if (n || f.default) bySteps.push({ name: (cfg.flows.filter(x => x.on).length > 1 ? f.name + ' › ' : '') + s.name, open: n, n: s.n });
    }
  }
  const legacyOpen = open.filter(t => !t.flow).length;
  if (legacyOpen) bySteps.push({ name: 'Bisher', open: legacyOpen });
  const oldest = open.filter(t => t.created).sort((a, b) => a.created - b.created).slice(0, 5)
    .map(t => ({ id: t.id, title: t.title, stepName: t.stepName, days: Math.max(0, Math.floor((now - t.created) / DAY)) }));
  return {
    range, mine, me,
    buckets: bs.map(b => ({ from: b.from.toISOString(), to: b.to.toISOString(), kind: b.kind })),
    created, done, open: openAt,
    kpis: {
      done: done.reduce((s, x) => s + x, 0),
      doneBefore: all.filter(t => t.done && t.done >= prevStart && t.done < start).length,
      created: created.reduce((s, x) => s + x, 0),
      open: open.length,
      inProgress: open.filter(t => t.inProgress).length,
      leadDays: mean(lead),
    },
    bySteps, byKind: group(t => t.kind), byPerson: group(t => t.person), oldest,
    commits: commitsPer(root, bs, mine ? me : null), runs: runsPer(root, bs),
  };
}

function commitsPer(root, bs, me) {
  const since = bs[0].from.toISOString();
  const raw = tryGit(root, ['log', `--since=${since}`, '--format=%aI%x1f%ae']);
  const list = raw.split('\n').filter(Boolean).map(l => { const [at, email] = l.split('\x1f'); return { at: new Date(at), email: (email || '').toLowerCase() }; })
    .filter(c => !me || c.email === me.email);
  return bs.map(b => list.filter(c => inside(c.at, b)).length);
}
function runsPer(root, bs) {
  const since = bs[0].from.toISOString();
  const dates = tryGit(root, ['log', `--since=${since}`, '-E', '--grep=^skill: ', '--format=%aI']).split('\n').filter(Boolean).map(s => new Date(s));
  const out = path.join(paths(root).memoryDir, 'skill-output');
  try {
    for (const d of fs.readdirSync(out, { withFileTypes: true }).filter(e => e.isDirectory())) {
      for (const f of fs.readdirSync(path.join(out, d.name))) { const m = /^(\d{4}-\d{2}-\d{2})/.exec(f); if (m) dates.push(new Date(m[1] + 'T12:00:00')); }
    }
  } catch { /* no runs */ }
  return bs.map(b => dates.filter(d => inside(d, b)).length);
}

// ── what needs attention, what is next ──────────────────────────────────────

function attention(root) {
  const out = [];
  const upstream = tryGit(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim();
  if (upstream) {
    const ahead = Number(tryGit(root, ['rev-list', '--count', '@{u}..HEAD']).trim()) || 0;
    if (ahead) out.push({ kind: 'push', n: ahead, go: 'sharing' });
  }
  try {
    const sources = require('./sources');
    const st = sources.loadSyncState(root);
    for (const s of sources.loadSourcesConfig(root).sources) if (s.on && st[s.id] && st[s.id].error) out.push({ kind: 'source', name: s.name, error: st[s.id].error, at: st[s.id].at, go: 'tasks' });
  } catch { /* no sources */ }
  // Baseline: a Pflicht that is missing
  try { for (const i of require('./basis').checkLater(root, { lang: require('./i18n').resolveLang(root) }).items) if (i.level === 'must' && i.status === 'missing') out.push({ kind: 'baseline', name: i.name, go: 'baseline' }); } catch { /* no standards */ }
  const now = Date.now();
  for (const t of tasks(root)) if (t.inProgress && t.created && (now - t.created) / DAY > 14) out.push({ kind: 'stale', id: t.id, title: t.title, days: Math.floor((now - t.created) / DAY), go: 'tasks' });
  return out.slice(0, 6);
}

/** The one next step: a task in progress for me, else the oldest in progress, else the oldest open. */
function next(root) {
  const me = whoAmI(root);
  const all = tasks(root).filter(t => t.open);
  const pick = all.filter(t => t.inProgress && me.name && t.person === me.name).sort((a, b) => (a.created || 0) - (b.created || 0))[0]
    || all.filter(t => t.inProgress).sort((a, b) => (a.created || 0) - (b.created || 0))[0]
    || all.sort((a, b) => (a.created || 0) - (b.created || 0))[0];
  return pick ? { id: pick.id, title: pick.title, stepName: pick.stepName, mine: !!me.name && pick.person === me.name, since: pick.created } : null;
}

// ── the project: what Trinity keeps about it (memory) ───────────────────────

/** Lines of one "## Heading" section, without blank lines, quotes and comments. */
function section(text, heading) {
  const m = new RegExp('^##\\s+' + heading + '\\b[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))', 'mi').exec(text || '');
  return m ? m[1].split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('>') && !l.startsWith('<!--')) : [];
}
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

/**
 * The project as Trinity knows it: description (config.json), product in short and its
 * modules (PROJECT.md, older projects product.md), the tech stack (system-design.md, only filled lines), what lies in
 * the memory and the brain (modules, specs, conventions) and which file instructs the AI.
 */
function project(root) {
  const p = paths(root);
  const cfg = readJson(p.projectConfigFile, {});
  // the documents of the Projekt tab (engine/lib/project-docs.js): which file stands for what is project config
  const pd = require('./project-docs');
  const docs = pd.list(root);
  const desc = docs.find(d => d.id === 'description');
  const archDoc = docs.find(d => d.id === 'architecture');
  const arch = archDoc ? readOr(path.resolve(root, archDoc.path)) : '';
  // the description's long text: its first filled section
  const long = (() => { try { const one = pd.one(root, 'description'); const t = require('./doc-templates').get(root, one.data.template); const f = t.groups.slice(1).flatMap(g => g.fields).find(x => String(one.data.values[x.id] || '').trim()); return f ? String(one.data.values[f.id]) : ''; } catch { return ''; } })();
  const overviewText = long.replace(/^[-*]\s+/gm, '').replace(/\s+/g, ' ').trim();
  const modulesListed = [];
  // the tech stack: "- Key: value" lines under „Tech Stack“ (older placeholder, English template) or „Technik“ (German)
  const tech = section(arch, '(?:Tech Stack|Technik)').map(l => /^[-*]\s*([^:]+):\s*(.+)$/.exec(l)).filter(Boolean).map(m => ({ key: m[1].trim(), value: m[2].trim() })).filter(x => x.value);
  const modDir = require('./modules').dir(root);
  const list = (d, f) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(f).map(e => e.name); } catch { return []; } };
  const conventions = list(p.conventionsDir, e => e.isFile() && e.name.endsWith('.md'));
  const modules = list(modDir, e => e.isDirectory());
  // a module counts as specified when its MODULE.md has requirements, or (older projects) a spec.md
  const hasReq = m => { try { const v = require('./modules').parse(root, fs.readFileSync(path.join(modDir, m, 'MODULE.md'), 'utf8')).values; return Object.entries(v).some(([k, x]) => /^req/.test(k) && Array.isArray(x) && x.length); } catch { return false; } };
  const specs = modules.filter(m => hasReq(m) || fs.existsSync(path.join(modDir, m, 'spec.md')));
  const instr = flows.listAgentInstructionFiles(root).map(f => path.relative(root, f).replace(/\\/g, '/'));
  // where each text comes from: shown next to it, a link opens the file
  const fileRef = f => ({ rel: path.relative(root, f).replace(/\\/g, '/'), abs: path.resolve(f).replace(/\\/g, '/') });
  return {
    files: { description: fileRef(path.resolve(root, desc.path)), product: fileRef(path.resolve(root, desc.path)), architecture: fileRef(path.resolve(root, archDoc ? archDoc.path : path.relative(root, pd.archFile(pd.dir(root))))) },
    name: cfg.projectName || path.basename(root), description: desc.text,
    product: overviewText.length > 420 ? overviewText.slice(0, 400).replace(/\s+\S*$/, '') + ' …' : overviewText,
    modulesListed, tech, conventions: conventions.length, modules: modules.length, specs: specs.length,
    assistant: cfg.aiAssistant || '', instructions: instr[0] || '',
    filled: { product: !!overviewText, architecture: tech.length > 0 },
  };
}

// ── what a block may change ("writes" in block.json), after the person confirmed it ──

/** Check (dry) or write what a block asked to change; only a key the block declared under writes. */
function write(root, blockId, key, value, { dry = true } = {}) {
  const b = listBlocks(root).find(x => x.id === slug(blockId));
  if (!b) return { ok: false, error: `Den Block „${blockId}“ gibt es nicht.` };
  if (!okWrite(key) || !(b.writes || []).includes(key)) return { ok: false, error: `„${b.title}“ darf „${key}“ nicht ändern (block.json → writes).` };
  if (key === 'pipelines') return require('./pipelines').save(root, value, { write: !dry });
  return { ok: false, error: 'unbekannt' };
}

// ── data for code blocks: plain lists, nothing secret ───────────────────────

function data(root, key) {
  if (key === 'tasks') return tasks(root).map(t => ({ id: t.id, title: t.title, kind: t.kind, flow: t.flow, step: t.stepName, open: t.open, inProgress: t.inProgress, created: t.created, done: t.done, person: t.person }));
  if (key === 'commits') {
    return tryGit(root, ['log', '-300', '--format=%h%x1f%an%x1f%aI%x1f%s']).split('\n').filter(Boolean).map(l => { const [hash, author, date, subject] = l.split('\x1f'); return { hash, author, date, subject }; });
  }
  if (key === 'graph') return require('./channels').gitCommits(root, 40);
  if (key === 'ki') return require('./ai-gets').aiGets(root);
  if (key === 'pipelines') return require('./pipelines').list(root);
  // the last run per pipeline file, from Azure DevOps or GitHub (a promise: asks the server, read only)
  if (key === 'pipeline-runs') return require('./pipeline-runs').runs(root);
  if (key.startsWith('quelle:')) return require('./channels').sourceItems(root, key.slice(7));
  if (key === 'skills') {
    const skills = require('./skills');
    return skills.list(root).map(s => ({ id: s.id, origin: s.origin, author: s.author, version: s.version, description: s.description }));
  }
  throw new Error(`„${key}“ gibt es nicht. Erlaubt: ${NEEDS.join(', ')}, quelle:<id>.`);
}

// ── pages and blocks ─────────────────────────────────────────────────────────

// Git comes with the app as a code block (setup/overview-blocks/git): first, full width;
// „Was die KI bekommt“ (setup/overview-blocks/ki) below the project; the Graph (Brain and Memory) further down, full width
const STANDARD = { id: 'start', name: 'Overview', std: true, items: [{ type: 'code', block: 'git', span: 12 }, { id: 'project' }, { type: 'code', block: 'ki', span: 12 }, { id: 'next' }, { id: 'kpis' }, { id: 'flow' }, { id: 'step' }, { id: 'oldest' }, { id: 'attn' }, { id: 'baseline', span: 12 }, { id: 'brain-graph', span: 12 }, { id: 'news' }, { id: 'usage' }] };

function cleanItems(items) {
  return (Array.isArray(items) ? items : []).map(x => {
    const span = SPANS.includes(+x.span) ? +x.span : undefined;
    if (x.type === 'built') return { type: 'built', title: String(x.title || '').slice(0, 80) || 'Block', src: ['tasks', 'commits', 'runs'].includes(x.src) ? x.src : 'tasks', what: ['done', 'new'].includes(x.what) ? x.what : 'done', by: ['week', 'kind', 'person', 'none'].includes(x.by) ? x.by : 'week', filter: String(x.filter || '').slice(0, 40), view: ['bars', 'line', 'hbars', 'number'].includes(x.view) ? x.view : 'bars', span: span || 6 };
    // part "page": the block's Detail-Seite right on the page instead of its tile
    if (x.type === 'code') return { type: 'code', block: slug(x.block), span: span || 6, ...(x.part === 'page' ? { part: 'page' } : {}) };
    return { id: String(x.id || '').replace(/[^a-z-]/g, ''), ...(span ? { span } : {}) };
  }).filter(x => x.type || x.id);
}
// an own page of the sidebar (section "Eigene Seiten"); brain/memory from the first draft count as own
const NAV = ['own', 'brain', 'memory'];
function cleanPages(pages) {
  const seen = new Set();
  return (Array.isArray(pages) ? pages : []).map(p => {
    let id = slug(p.id || p.name) || 'seite';
    while (seen.has(id)) id += '-2';
    seen.add(id);
    // nav: the page sits in the sidebar under "Eigene Seiten", not among the Übersicht's pages;
    // folder: the own folder it sits in there (design entwicklung/design/eigene-seiten-verwalten.html)
    const nav = NAV.includes(p.nav) && !p.std;
    const folder = nav ? slug(p.folder) : '';
    return { id, name: String(p.name || 'Page').trim().slice(0, 40) || 'Page', ...(p.std ? { std: true } : {}), ...(nav ? { nav: 'own' } : {}), ...(folder ? { folder } : {}), items: cleanItems(p.items) };
  });
}
/** Own folders under "Eigene Seiten": they fold like Brain and Memory; one level, order = list order. */
function cleanFolders(folders) {
  const seen = new Set();
  return (Array.isArray(folders) ? folders : []).map(x => {
    let id = slug(x && (x.id || x.name)) || 'ordner';
    while (seen.has(id)) id += '-2';
    seen.add(id);
    return { id, name: String((x && x.name) || 'Folder').trim().slice(0, 40) || 'Folder' };
  });
}
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** The pages to show: the team's (or Trinity's simple page) and one's own, the own folders, and which pages came from trinity-internal. */
function readPages(root) {
  const team = readJson(teamFile(root), null);
  const me = readJson(meFile(root), null);
  const pages = team && Array.isArray(team.pages) ? cleanPages(team.pages) : [];
  // the Übersicht always has a page: when the team's pages are all in the sidebar (nav), Trinity's simple page comes first
  if (!pages.some(p => !p.nav)) pages.unshift(JSON.parse(JSON.stringify(STANDARD)));
  const folders = { team: cleanFolders(team && team.folders), me: cleanFolders(me && me.folders) };
  const rel = f => path.relative(root, f).split(path.sep).join('/');
  return { team: pages, me: me && Array.isArray(me.pages) ? cleanPages(me.pages) : [], folders, taken: takenPages(root), files: { team: rel(teamFile(root)), me: rel(meFile(root)) }, standard: STANDARD };
}

// pages taken from trinity-internal: page id → { item, version } (from {memory}/project/taken.json, lib/platform-take.js)
const takenFile = root => path.join(paths(root).memoryDir, 'project', 'taken.json');
function takenPages(root) {
  const out = {};
  const items = (readJson(takenFile(root), {}) || {}).items || {};
  for (const [item, v] of Object.entries(items)) for (const key of Object.keys((v && v.parts) || {})) if (key.startsWith('pages/')) out[key.slice(6)] = { item, version: v.version };
  return out;
}
/** Team pages removed: their note in taken.json goes too, so taking one again counts as new. Returns the file when changed. */
function forgetTaken(root, ids) {
  if (!ids.length) return null;
  const file = takenFile(root);
  const data = readJson(file, null);
  if (!data || !data.items) return null;
  let changed = false;
  for (const [item, v] of Object.entries(data.items)) {
    if (!v || !v.parts) continue;
    for (const id of ids) if (v.parts['pages/' + id] !== undefined) { delete v.parts['pages/' + id]; changed = true; if (!Object.keys(v.parts).length) delete data.items[item]; }
  }
  if (!changed) return null;
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return file;
}

/**
 * Save the pages: team → in git (one commit, no push); me → this machine only.
 * folders: the own folders of this list; left out = kept as they are.
 */
function savePages(root, scope, pages, { commit = false, folders } = {}) {
  const clean = cleanPages(pages);
  const file = scope === 'me' ? meFile(root) : teamFile(root);
  const before = readJson(file, null) || {};
  const fold = cleanFolders(folders === undefined ? before.folders : folders);
  const body = { ...(scope === 'me' ? {} : { version: 1 }), pages: clean, ...(fold.length ? { folders: fold } : {}) };
  if (scope === 'me') {
    mkdirp(path.dirname(meFile(root)));
    fs.writeFileSync(meFile(root), JSON.stringify(body, null, 2) + '\n', 'utf8');
    return { pages: clean, folders: fold, committed: false };
  }
  mkdirp(dirOf(root));
  const gone = (Array.isArray(before.pages) ? cleanPages(before.pages) : []).map(p => p.id).filter(id => !clean.some(p => p.id === id));
  fs.writeFileSync(teamFile(root), JSON.stringify(body, null, 2) + '\n', 'utf8');
  const taken = forgetTaken(root, gone);
  const r = commit ? flows.commitChangedFiles(root, [teamFile(root), ...(taken ? [taken] : [])], 'trinity: ' + require('./i18n').commitMsg(root, 'overview'), false) : {};
  return { pages: clean, folders: fold, committed: !!r.committed, error: r.error || null };
}

/**
 * A color written out (hex, rgb(), hsl()) instead of a token: the first one with its line, or null.
 * The same rule as for the app itself (lib/ui-colors.js); blocks must follow the theme too.
 */
function colorLiteral(text) {
  const re = /#[0-9a-fA-F]{3,8}(?![\w-])|\b(?:rgba?|hsla?)\(\s*\d/;
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) { const m = re.exec(lines[i]); if (m) return { line: i + 1, text: m[0] }; }
  return null;
}

/** Code that can take a block's frame to another page (and the data it read along in the address): the first hit with its line, or null. */
const NAV_RE = /\blocation\b|\bwindow\.open\b|<a\b[^>]*\bhref\s*=|<form\b|\.submit\s*\(|<meta\b[^>]*http-equiv|\bdocument\.write(?:ln)?\b/i;
function navLiteral(text) {
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) { const m = NAV_RE.exec(lines[i]); if (m) return { line: i + 1, text: m[0] }; }
  return null;
}

/** May a block read this key? The built-in lists, and what a Quelle brought (quelle:<id>). */
const okNeed = k => NEEDS.includes(k) || /^quelle:[a-z0-9-]+$/.test(k);
const okWrite = k => WRITES.includes(k);

/** A part's trigger: { hook, condition: null | { saved } | { code } }; no hook = no trigger. */
function cleanTriggers(t) {
  const out = {};
  for (const part of Object.keys(PART_FILES)) {
    const x = t && t[part];
    if (!x || !x.hook) continue;
    const c = x.condition || null;
    out[part] = { hook: String(x.hook).slice(0, 80), condition: c && c.saved ? { saved: slug(c.saved) } : c && String(c.code || '').trim() ? { code: String(c.code).slice(0, 4000) } : null };
  }
  return out;
}

function readBlock(dir, n, scope) {
  const meta = readJson(path.join(dir, n, 'block.json'), {});
  const read = f => { try { return fs.readFileSync(path.join(dir, n, f), 'utf8'); } catch { return ''; } };
  const html = read(PART_FILES.widget) || read('block.html');
  if (!html) return null;
  const page = read(PART_FILES.page), modal = read(PART_FILES.modal);
  return {
    id: n, scope, title: meta.title || n, kind: String(meta.kind || '').replace(/[^a-z-]/g, ''), span: SPANS.includes(+meta.span) ? +meta.span : 6, needs: (meta.needs || []).filter(okNeed), writes: (meta.writes || []).filter(okWrite), author: meta.author || '',
    html, page, modal, has: { page: !!page.trim(), modal: !!modal.trim() }, triggers: cleanTriggers(meta.triggers),
  };
}

/**
 * Code blocks: team ones (in git), mine (this machine) and the ones Trinity brings (scope
 * 'app', e.g. Git). Saving an app block keeps its id: the project's copy then wins.
 */
function listBlocks(root) {
  const read = (dir, scope) => {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; }
    return names.map(n => readBlock(dir, n, scope)).filter(Boolean);
  };
  const own = [...read(blocksTeam(root), 'team'), ...read(blocksMe(root), 'me')];
  return [...own, ...templates(root).filter(t => !own.some(b => b.id === t.id))];
}

/**
 * Save a code block: a new one (folder from its title) or, with b.id, an existing one.
 * Parts: html (Übersichts-Widget, required), page (Detail-Seite), modal (Modal); empty = not there.
 */
/**
 * What saving a block would write: { id, scope, base, dir, isNew, parts, meta } — throws with a
 * sentence when it cannot (no widget, too big, a color written out). saveBlock() asks the same.
 */
function planBlock(root, b) {
  const scope = b.scope === 'me' ? 'me' : 'team';
  const base = scope === 'me' ? blocksMe(root) : blocksTeam(root);
  let id = slug(b.id);
  const isNew = !id || !fs.existsSync(path.join(base, id));
  if (isNew) { id = id || slug(b.title) || 'block'; while (fs.existsSync(path.join(base, id))) id += '-2'; }
  const parts = { widget: String(b.html || ''), page: String(b.page || ''), modal: String(b.modal || '') };
  if (!parts.widget.trim()) throw new Error('Der Block hat kein Übersichts-Widget.');
  for (const v of Object.values(parts)) if (v.length > 200000) throw new Error('Ein Teil ist zu groß (höchstens 200 KB).');
  for (const [part, v] of Object.entries(parts)) { const nav = navLiteral(v); if (nav) throw new Error(`${PART_FILES[part]}, Zeile ${nav.line}: „${nav.text}“ kann den Block auf eine andere Seite führen und Daten mitnehmen. Blöcke bleiben auf ihrer Seite: keine Links, Formulare, location oder window.open.`); }
  for (const [part, v] of Object.entries(parts)) { const bad = colorLiteral(v); if (bad) throw new Error(`${PART_FILES[part]}, Zeile ${bad.line}: Farben nur über Tokens wie var(--accent), nicht als „${bad.text}“. So passt der Block zu Hell, Dunkel und jedem Theme.`); }
  const before = isNew ? {} : readJson(path.join(base, id, 'block.json'), {});
  const meta = { title: String(b.title || id).slice(0, 80), ...(b.kind ? { kind: String(b.kind).replace(/[^a-z-]/g, '') } : {}), span: SPANS.includes(+b.span) ? +b.span : 6, needs: (b.needs || []).filter(okNeed), ...((b.writes || []).filter(okWrite).length ? { writes: b.writes.filter(okWrite) } : {}), author: before.author || whoAmI(root).name, triggers: cleanTriggers(b.triggers) };
  return { id, scope, base, dir: path.join(base, id), isNew, parts, meta };
}

function saveBlock(root, b, { commit = false } = {}) {
  const { id, scope, isNew, parts, meta, dir } = planBlock(root, b);
  mkdirp(dir);
  for (const [part, f] of Object.entries(PART_FILES)) {
    if (parts[part].trim()) fs.writeFileSync(path.join(dir, f), parts[part], 'utf8');
    else if (fs.existsSync(path.join(dir, f))) fs.unlinkSync(path.join(dir, f));
  }
  if (fs.existsSync(path.join(dir, 'block.html'))) fs.unlinkSync(path.join(dir, 'block.html'));   // older blocks: now widget.html
  fs.writeFileSync(path.join(dir, 'block.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
  if (scope === 'team') ensureRules(root);
  const touched = [dir, path.join(dirOf(root), 'WIDGETS.md')].filter(f => fs.existsSync(f) || f === dir);
  const r = commit && scope === 'team' ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, isNew ? 'overview.block' : 'overview.block.save', { name: meta.title }), false) : {};
  return { id, scope, ...meta, committed: !!r.committed, error: r.error || null };
}

/** Remove a code block (its folder). */
function removeBlock(root, id, scope, { commit = false } = {}) {
  if (scope === 'app') throw new Error('Diesen Block bringt Trinity mit; er lässt sich nur von der Seite nehmen.');
  const dir = path.join(scope === 'me' ? blocksMe(root) : blocksTeam(root), slug(id));
  if (!slug(id) || !fs.existsSync(dir)) throw new Error(`Den Block „${id}“ gibt es nicht.`);
  fs.rmSync(dir, { force: true, recursive: true });
  const r = commit && scope !== 'me' ? flows.commitChangedFiles(root, [dir], 'trinity: ' + require('./i18n').commitMsg(root, 'overview.block.remove', { name: id }), false) : {};
  return { committed: !!r.committed };
}

/** The rules for whoever writes a block (also the AI): WIDGETS.md next to the blocks, once. */
function ensureRules(root) {
  const to = path.join(dirOf(root), 'WIDGETS.md');
  if (fs.existsSync(to)) return;
  try { fs.mkdirSync(dirOf(root), { recursive: true }); fs.copyFileSync(path.join(templatesDir(root), 'WIDGETS.md'), to); } catch { /* without rules then */ }
}

/** The rules for blocks as text (the project's WIDGETS.md, else Trinity's): context for the chat in Block bauen. */
function rulesText(root) {
  const read = files => { for (const f of files) { try { return fs.readFileSync(f, 'utf8'); } catch { /* next */ } } return ''; };
  // the kit for all own code in a frame (setup/ui-kit/KIT.md), then what holds for blocks
  const kit = read([path.join(paths(root).setupDir, 'ui-kit', 'KIT.md'), path.join(__dirname, '..', '..', 'setup', 'ui-kit', 'KIT.md')]);
  return [kit, read([path.join(dirOf(root), 'WIDGETS.md'), path.join(templatesDir(root), 'WIDGETS.md')])].filter(Boolean).join('\n\n');
}

/** Blocks Trinity brings along (setup/overview-blocks/<id>/): to start from. */
function templates(root) {
  let names = [];
  try { names = fs.readdirSync(templatesDir(root), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; }
  return names.map(n => readBlock(templatesDir(root), n, 'app')).filter(Boolean);
}

/** Where the pages and blocks live, relative to the project (forward slashes): the ChangePanel shows them. */
function files(root) {
  const rel = f => path.relative(root, f).split(path.sep).join('/');
  return { team: rel(teamFile(root)), me: rel(meFile(root)), blocksTeam: rel(blocksTeam(root)), blocksMe: rel(blocksMe(root)) };
}

module.exports = { files, write, WRITES, navLiteral, colorLiteral, rulesText, project, whoAmI, taskEvents, tasks, buckets, stats, attention, next, data, readPages, savePages, listBlocks, planBlock, saveBlock, removeBlock, templates, cleanTriggers, okNeed, cleanPages, cleanFolders, STANDARD, NEEDS, SPANS, PART_FILES, teamFile, meFile };
