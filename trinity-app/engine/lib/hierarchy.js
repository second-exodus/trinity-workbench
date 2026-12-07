'use strict';

/**
 * hierarchy.js — tasks under tasks and iterations, like work items (design entwicklung/design/aufgaben-hierarchie.html).
 *
 * A sub-task is a normal task: its own folder, status, fields and runs. What makes it a sub-task is one line in its
 * front matter. Three fields every task can have, whatever its type:
 *
 *   parent: T-7K3Q            the task it belongs to (one; the tree is read from these lines)
 *   iteration: sprint-3       a sprint from trinity-memory/project/iterations.json
 *   links: T-2ABC, T-9XYZ     tasks it is connected to without belonging to them
 *
 * parent and links may name a task in another repo of the company: `trinity-design:T-7K3Q` (lib/task-repos.js). It is
 * checked only when that repo lies on this computer; a repo nobody knows is a problem (repo-unknown).
 *
 * A type may say which types go below it (TYPE.md `contains: feature, bug`; empty = any). A parent is never finished
 * by its children: Trinity only says when all of them are done (allDone).
 *
 * iterations.json:
 *   { "releases": [ { "name": "Release 1", "sprints": [ { "id": "sprint-1", "name": "Sprint 1", "start": "2026-11-16", "end": "2026-11-29" } ] } ] }
 */

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { paths } = require('./paths.js');

const FIELDS = ['parent', 'iteration', 'links'];
const ID_RE = /^T-[A-Z0-9]{4}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const file = root => path.join(paths(root).projectDir, 'iterations.json');
const slug = s => require('./kinds').taskTypeSlug(s);

// ── iterations ───────────────────────────────────────────────────────────────

/** iterations.json in shape: every sprint with an id; a broken file reads as none. */
function readIterations(root) {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(file(root), 'utf8')); } catch { /* none yet */ }
  return clean(raw);
}

function clean(raw) {
  const out = { releases: [] };
  if (raw && raw.note) out.note = String(raw.note);
  const seen = new Set();
  for (const r of Array.isArray(raw && raw.releases) ? raw.releases : []) {
    const rel = { name: String((r && r.name) || '').trim(), sprints: [] };
    for (const s of Array.isArray(r && r.sprints) ? r.sprints : []) {
      const name = String((s && s.name) || '').trim();
      const id = slug((s && s.id) || name);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rel.sprints.push({ id, name: name || id, ...(DAY.test(s.start) ? { start: s.start } : {}), ...(DAY.test(s.end) ? { end: s.end } : {}), ...(s.closed ? { closed: true } : {}) });
    }
    if (rel.name || rel.sprints.length) out.releases.push(rel);
  }
  return out;
}

/** Every sprint in order, with its release. */
function sprints(root, its = readIterations(root)) {
  return its.releases.flatMap(r => r.sprints.map(s => ({ ...s, release: r.name })));
}

const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The sprint a day lies in (today by default), else null. */
function current(root, day = isoDay(new Date()), its = readIterations(root)) {
  const all = sprints(root, its);
  const at = all.findIndex(s => s.start && s.end && s.start <= day && day <= s.end);
  if (at < 0) return null;
  // closed early: the next one that is still open counts
  return all.slice(at).find(s => !s.closed) || null;
}

/** Write iterations.json (the page and the AI alike): cleaned, problems first. */
function planIterations(root, next) {
  const problems = [];
  const ids = new Set();
  for (const r of Array.isArray(next && next.releases) ? next.releases : []) {
    for (const s of Array.isArray(r && r.sprints) ? r.sprints : []) {
      const id = slug((s && s.id) || (s && s.name));
      if (!id) { problems.push({ code: 'iteration-name' }); continue; }
      if (ids.has(id)) problems.push({ code: 'iteration-twice', id });
      ids.add(id);
      if ((s.start && !DAY.test(s.start)) || (s.end && !DAY.test(s.end))) problems.push({ code: 'iteration-date', id });
      else if (s.start && s.end && s.start > s.end) problems.push({ code: 'iteration-order', id });
    }
  }
  const cfg = clean(next);
  return { file: file(root), cfg, text: JSON.stringify(cfg, null, 2) + '\n', problems };
}

function saveIterations(root, next) {
  const p = planIterations(root, next);
  if (p.problems.length) return { ok: false, problems: p.problems };
  mkdirp(path.dirname(p.file));
  fs.writeFileSync(p.file, p.text, 'utf8');
  return { ok: true, file: p.file, iterations: p.cfg };
}

// ── links between tasks ──────────────────────────────────────────────────────

// an id upper case; a reference to another repo as "repo:T-XXXX" (repo lower case)
const upper = s => { const r = require('./task-repos').normRef(s); return r || String(s == null ? '' : s).trim().toUpperCase(); };
const isRef = s => !!require('./task-repos').parseRef(s);
/** "t-2abc, T-9XYZ t-2abc, Trinity-Design:t-7k3q" → ['T-2ABC', 'T-9XYZ', 'trinity-design:T-7K3Q'] */
function idList(raw) {
  const out = [];
  for (const x of (Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/[\s,;]+/))) { const id = upper(x); if (id && !out.includes(id)) out.push(id); }
  return out;
}

/** A value for one of the three fields, as it is written in the front matter. */
function toValue(field, raw) {
  if (field === 'links') return idList(raw).join(', ');
  if (field === 'parent') return upper(raw);
  return slug(raw);
}

/** A reference to another repo: a problem when nobody knows that repo, or when it lies here and has no such task. */
function refProblem(root, field, ref, ctx) {
  const r = require('./task-repos').lookup(root, ref, ctx.repos || (ctx.repos = new Map()));
  if (!r.known) return { field, code: 'repo-unknown', id: r.ref, repo: r.repo };
  if (r.found === false) return { field, code: field === 'parent' ? 'parent-missing' : 'link-missing', id: r.ref };
  return null;
}

/** id → task, id → [child ids], from one scan. */
function index(tasks) {
  const byId = new Map(), kids = new Map();
  for (const t of tasks) if (t.id) byId.set(t.id, t);
  for (const t of tasks) {
    const p = parentOf(t);
    if (p) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(t.id); }
  }
  return { byId, kids };
}
const parentOf = t => upper(t && t.fields && t.fields.parent);

/** The chain above a task, nearest first; stops at a loop. */
function ancestors(tasks, id, ix = index(tasks)) {
  const out = [];
  let at = ix.byId.get(upper(id));
  while (at) {
    const p = parentOf(at);
    if (!p || out.includes(p) || p === upper(id)) break;
    out.push(p);
    at = ix.byId.get(p);
  }
  return out;
}

/** Everything below a task (children, their children, …). */
function descendants(tasks, id, ix = index(tasks)) {
  const out = [], todo = [...(ix.kids.get(upper(id)) || [])];
  while (todo.length) {
    const c = todo.shift();
    if (out.includes(c) || c === upper(id)) continue;
    out.push(c);
    todo.push(...(ix.kids.get(c) || []));
  }
  return out;
}

/** The kinds that may go below a kind (TYPE.md contains:); [] = any. */
function allowedBelow(root, kind) {
  const k = require('./kinds').lookupTaskType(root, kind);
  return (k && k.contains) || [];
}

/**
 * Why values for these fields do not fit (task = the task they are set on, or { id: null, kind } for a new one):
 * [{ field, code, id? }] — parent-missing, parent-self, parent-loop, parent-kind, iteration-unknown, link-missing, link-self.
 * An empty value is fine: it takes the line away.
 */
/** What problems() needs, read once: the index, the sprint ids, contains: per kind. checkAll shares it over all tasks. */
function context(root, tasks) {
  const kinds = require('./kinds').loadAllTaskTypes(root);
  return { ix: index(tasks), sprintIds: sprints(root).map(s => s.id), below: Object.fromEntries(kinds.map(k => [k.id, k.contains || []])), byName: Object.fromEntries(kinds.map(k => [k.name.toLowerCase(), k.id])) };
}

function problems(root, task, values, tasks, ctx = context(root, tasks)) {
  const issues = [];
  const { ix } = ctx;
  const kindId = k => (ctx.below[slug(k)] ? slug(k) : ctx.byName[String(k || '').toLowerCase()] || slug(k));
  const self = task && task.id ? upper(task.id) : '';
  if ('parent' in values) {
    const p = toValue('parent', values.parent);
    if (p && isRef(p)) { const x = refProblem(root, 'parent', p, ctx); if (x) issues.push(x); }
    else if (p) {
      const pt = ix.byId.get(p);
      if (!ID_RE.test(p) || !pt) issues.push({ field: 'parent', code: 'parent-missing', id: p });
      else if (p === self) issues.push({ field: 'parent', code: 'parent-self', id: p });
      // below itself: the chain above the new parent passes through this task
      else if (self && ancestors(tasks, p, ix).includes(self)) issues.push({ field: 'parent', code: 'parent-loop', id: p });
      else {
        const allowed = ctx.below[kindId(pt.kind)] || [];
        const mine = kindId((task && task.kind) || 'standard');
        if (allowed.length && !allowed.includes(mine)) issues.push({ field: 'parent', code: 'parent-kind', id: p, kind: mine, parentKind: kindId(pt.kind), allowed });
      }
    }
  }
  if ('iteration' in values) {
    const it = toValue('iteration', values.iteration);
    if (it && !ctx.sprintIds.includes(it)) issues.push({ field: 'iteration', code: 'iteration-unknown', id: it, known: ctx.sprintIds });
  }
  if ('links' in values) {
    for (const l of idList(values.links)) {
      if (isRef(l)) { const x = refProblem(root, 'links', l, ctx); if (x) issues.push(x); continue; }
      if (l === self) issues.push({ field: 'links', code: 'link-self', id: l });
      else if (!ix.byId.has(l)) issues.push({ field: 'links', code: 'link-missing', id: l });
    }
  }
  return issues;
}

/**
 * Sprint abschließen (decided 2026-11-10: a button with a preview, nothing moves by itself): the open tasks of a
 * sprint go to another one (or to none: to = ''), the done ones stay. planSprint shows what would happen.
 */
function planSprint(root, from, to, { tasks, cfg } = {}) {
  const flows = require('./flows.js');
  cfg = cfg || flows.loadWorkflowConfig(root);
  tasks = tasks || flows.scanAllTasks(root, cfg);
  const its = readIterations(root);
  const ids = sprints(root, its).map(s => s.id);
  const f = slug(from), t = to ? slug(to) : '';
  if (!ids.includes(f)) return { ok: false, error: 'iteration-unknown', id: f, known: ids };
  if (t && (!ids.includes(t) || t === f)) return { ok: false, error: 'iteration-unknown', id: t, known: ids.filter(x => x !== f) };
  const inIt = tasks.filter(x => x.id && x.fields && x.fields.iteration === f);
  const open = inIt.filter(x => !isDone(x, cfg));
  return { ok: true, from: f, to: t, done: inIt.length - open.length, open: open.map(x => ({ id: x.id, title: x.title, kind: x.kind, step: x.stepName, file: x.file })) };
}

/** One line of a task's front matter set (or taken away when empty), the rest of the file as it was. */
function setLine(fileName, name, value) {
  const text = fs.readFileSync(fileName, 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n-{3}/.exec(text);
  if (!m) return false;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = m[1].split(/\r?\n/).filter(l => !new RegExp(`^${name}:`).test(l));
  if (value) lines.push(`${name}: ${value}`);
  fs.writeFileSync(fileName, text.replace(m[0], () => `---${nl}${lines.join(nl)}${nl}---`), 'utf8');
  return true;
}

/** Do it: every open task gets the new iteration, the sprint is marked closed; one commit. */
function closeSprint(root, from, to, { commit = false, push = false } = {}) {
  const flows = require('./flows.js');
  const p = planSprint(root, from, to);
  if (!p.ok) return p;
  const files = [];
  // the target was checked once above: each file gets its line directly (a whole check per task took 0.4 s each)
  for (const x of p.open) { setLine(x.file, 'iteration', p.to); files.push(x.file); }
  // the sprint is closed: shown with ✓, „Aktuell“ skips it
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(file(root), 'utf8')); } catch { /* none */ }
  for (const r of raw.releases || []) for (const s of r.sprints || []) if (slug(s.id || s.name) === p.from) s.closed = true;
  fs.writeFileSync(file(root), JSON.stringify(clean(raw), null, 2) + '\n', 'utf8');
  files.push(file(root));
  const res = commit ? flows.commitChangedFiles(root, files, `task: sprint ${p.from}${p.to ? ' → ' + p.to : ''} (${p.open.length})`, push) : {};
  return { ...p, open: p.open.map(({ file: _f, ...x }) => x), moved: p.open.length, ...res };
}

/** Save iterations.json; with commit one commit. */
function saveIterationsCommitted(root, next, { commit = false, push = false } = {}) {
  const r = saveIterations(root, next);
  if (!r.ok || !commit) return r;
  return { ...r, ...require('./flows').commitChangedFiles(root, [r.file], 'trinity: iterations', push) };
}

/** A problem as one sentence in the work language (texts hier.err.<code>). */
function message(root, p) {
  const t = require('./i18n').forProject(root);
  return t('hier.err.' + p.code, { id: p.id || '', task: p.task || '', kind: p.kind || '', parent: p.parentKind || '', allowed: (p.allowed || []).join(', '), known: (p.known || []).join(', ') || '–', repo: p.repo || '' });
}

/** Every task's lines checked against the others: what `task check` and the board report. */
function checkAll(root, tasks) {
  const rows = [];
  const ctx = context(root, tasks);
  for (const t of tasks) {
    if (!t.id) continue;
    const v = {};
    for (const f of FIELDS) if (String((t.fields || {})[f] || '').trim()) v[f] = t.fields[f];
    if (!Object.keys(v).length) continue;
    for (const p of problems(root, t, v, tasks, ctx)) {
      // a loop shows on every task in it; name it once, at the smallest id of the loop
      if (p.code === 'parent-loop') {
        const loop = descendants(tasks, t.id, ctx.ix).filter(d => ancestors(tasks, t.id, ctx.ix).includes(d));
        if (loop.some(d => d < t.id)) continue;
      }
      rows.push({ task: t.id, ...p });
    }
  }
  return rows;
}

/** Done = in the last step of its flow, as in flows.openTasks. */
function isDone(t, cfg) {
  if (t.legacy) return t.step === 'done';
  const flow = cfg && cfg.flows ? cfg.flows.find(f => f.id === t.flow) : null;
  if (flow) return t.step === require('./flows').stepFolderName(flow.steps[flow.steps.length - 1]);
  return !!t.flow && /erledigt|done|fertig|behoben/i.test(t.stepName || '');
}

/** The children of a task with their state, and whether all are done (only a note: the parent stays as it is). */
function childrenOf(root, id, { tasks, cfg } = {}) {
  const flows = require('./flows.js');
  cfg = cfg || flows.loadWorkflowConfig(root);
  tasks = tasks || flows.scanAllTasks(root, cfg);
  const ix = index(tasks);
  const list = (ix.kids.get(upper(id)) || []).map(c => ix.byId.get(c)).filter(Boolean)
    .map(t => ({ id: t.id, title: t.title, kind: t.kind, step: t.stepName, done: isDone(t, cfg), children: (ix.kids.get(t.id) || []).length }));
  return { children: list, done: list.filter(c => c.done).length, allDone: list.length > 0 && list.every(c => c.done) };
}

/** The tree for a list: roots (no parent, or a parent that is gone) with their children, depth first. */
function tree(tasks, { rootId = '' } = {}) {
  const ix = index(tasks);
  const rows = [];
  const walk = (id, depth, seen) => {
    const t = ix.byId.get(id);
    if (!t || seen.has(id)) return;
    seen.add(id);
    rows.push({ depth, task: t });
    for (const c of ix.kids.get(id) || []) walk(c, depth + 1, seen);
  };
  const seen = new Set();
  if (rootId) walk(upper(rootId), 0, seen);
  else for (const t of tasks) if (t.id && (!parentOf(t) || !ix.byId.has(parentOf(t)))) walk(t.id, 0, seen);
  // tasks only reachable through a loop still show, at the top
  if (!rootId) for (const t of tasks) if (t.id && !seen.has(t.id)) walk(t.id, 0, seen);
  return rows;
}

/** For a task as the AI reads it: its parent chain, children and links. */
function about(root, id, { tasks, cfg } = {}) {
  const flows = require('./flows.js');
  cfg = cfg || flows.loadWorkflowConfig(root);
  tasks = tasks || flows.scanAllTasks(root, cfg);
  const ix = index(tasks);
  const t = ix.byId.get(upper(id));
  if (!t) return null;
  // a task in another repo: its repo, its title when that repo lies here, missing only when it is here and has none
  const repos = new Map();
  const short = x => {
    if (isRef(x)) { const r = require('./task-repos').lookup(root, x, repos); return { id: r.ref, repo: r.repo, title: r.title, path: r.rel, ...(r.found === false || !r.known ? { missing: true } : {}), ...(r.here ? {} : { away: true }) }; }
    return ix.byId.get(x) ? { id: x, title: ix.byId.get(x).title, kind: ix.byId.get(x).kind } : { id: x, missing: true };
  };
  const it = toValue('iteration', t.fields && t.fields.iteration);
  const sprint = it ? sprints(root).find(s => s.id === it) : null;
  const linked = idList(t.fields && t.fields.links);
  // links count both ways: a task that names this one shows here too
  const back = tasks.filter(x => x.id && x.id !== t.id && idList(x.fields && x.fields.links).includes(t.id)).map(x => x.id);
  return {
    parents: ancestors(tasks, t.id, ix).map(short),
    ...childrenOf(root, t.id, { tasks, cfg }),
    ...(it ? { iteration: sprint ? { id: sprint.id, name: sprint.name, release: sprint.release, start: sprint.start, end: sprint.end } : { id: it, missing: true } } : {}),
    links: [...new Set([...linked, ...back])].map(short),
  };
}

module.exports = { FIELDS, file, readIterations, sprints, current, planIterations, saveIterations, saveIterationsCommitted, planSprint, closeSprint, idList, toValue, index, message, ancestors, descendants, allowedBelow, problems, checkAll, childrenOf, tree, about, isDone };
