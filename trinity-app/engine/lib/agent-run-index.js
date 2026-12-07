'use strict';

/**
 * The index of all agent runs (task T-QBSY, plan step 1). One light row per run, across every folder under the runs
 * root: also runs whose job was deleted, and runs without a job (an agent started by hand, `job: null` in run.json).
 * Reads run.json, the run's def.json, the open approvals and the open results; the report only for its title (first
 * 4 KB). Never the artifacts, the steps or the stream, so a table over many runs stays cheap.
 *
 *   rows(root)                 every row, newest first (at most PER_FOLDER runs per folder)
 *   query(root, filter)        { rows, total, more, next }
 *       filter: agent, kind, status, trigger, where, job, from, to, q, limit (default 50, at most 500), before, parts
 *       ('1': also the runs that are roles of a team run; without it they show only inside their team)
 *       agent, kind, status, trigger, where may be lists ("failed,stopped" or an array)
 *       before: the `next` of the page before (an opaque cursor: start|folder|run of its last row)
 *   row(root, id, run)         one row or null
 *
 * A row: { id, run, job, kind, agent, team, ai, title, task, status, start, end, updated, minutes, usd, trigger,
 *          where, branch, approvalsOpen, resultsOpen, partOf, roles }
 *   partOf   '<team>/<run>' when the run is a role of a team run (the lists show it inside the team, not alone)
 *   roles    a team run's roles: [{ agent, state, id, run }] (lib/agent-team-run.js)
 *   id       the folder under the runs root (the job's id, or the agent's name for a run by hand)
 *   job      the job's id, '' for a run without a job. Runs from before T-QBSY have no `job`: their folder is the job.
 *   kind     'agent' or 'team'
 *   status   as in run.json, 'waiting' while running with an open approval
 *   where    'here' (project folder) · 'worktree' · 'runner' · 'github' · 'azure' (remote.place)
 */

const fs = require('node:fs');
const path = require('node:path');
const A = require('./agent-runs');
const F = require('./agent-run-files');

const PER_FOLDER = 300;
const MAX_LIMIT = 500;
const LIST_FIELDS = ['agent', 'kind', 'status', 'trigger', 'where', 'job'];

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function readHead(file, bytes = 4096) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch { return ''; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}

function whereOf(l) {
  const place = l.remote && l.remote.place;
  if (place) return String(place);
  return l.worktree ? 'worktree' : 'here';
}

function minutesOf(l) {
  if (typeof l.minutes === 'number') return l.minutes;
  const s = Date.parse(l.start), e = Date.parse(l.end);
  return Number.isFinite(s) && Number.isFinite(e) && e >= s ? Math.round((e - s) / 6e4 * 10) / 10 : null;
}

function rowOf(root, id, run, dir, l, opens) {
  const def = readJson(path.join(dir, 'def.json')) || {};
  let approvals = l.status === 'running' ? A.openApprovals(dir, root).length : 0;
  // a team run waits when the role that works now asks
  const roles = l.kind === 'team' && Array.isArray(l.roles) ? l.roles.map(r => ({ agent: String(r.agent || ''), state: String(r.state || ''), id: String(r.id || ''), run: String(r.run || '') })) : null;
  if (roles && l.status === 'running') {
    const cur = roles.find(r => r.state === 'running' && A.ID.test(r.id) && A.RUN.test(r.run));
    if (cur) approvals = A.openApprovals(path.join(A.runsRoot(root), cur.id, cur.run), root).length;
  }
  const head = A.reportHead(readHead(F.readPath(dir, F.names.report)));
  const kind = l.kind === 'team' ? 'team' : 'agent';
  const job = l.job === null ? '' : (typeof l.job === 'string' ? l.job : id);
  return {
    id, run, job, kind,
    agent: String(l.agent || def.agent || (job ? '' : id)),
    team: kind === 'team' ? String(l.team || def.team || '') : '',
    ai: String(l.ai || def.ai || ''),
    title: head.title || (l.kind === 'team' ? String(l.name || '') : ''),
    task: String(def.task || l.task || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    status: approvals && l.status === 'running' ? 'waiting' : String(l.status || ''),
    start: String(l.start || ''),
    end: String(l.end || ''),
    updated: String(l.end || l.start || ''),
    minutes: minutesOf(l),
    usd: typeof l.usd === 'number' ? l.usd : null,
    trigger: String(l.trigger || def.trigger || 'manual'),
    where: whereOf(l),
    branch: String(l.branch || ''),
    approvalsOpen: approvals,
    resultsOpen: opens[id + '/' + run] || 0,
    partOf: String(l.partOf || ''),
    ...(roles ? { roles } : {}),
  };
}

// the order of the index and the paging cursor: start, then folder, then run (all descending)
const keyOf = r => r.start + '|' + r.id + '|' + r.run;

function folders(root) {
  try { return fs.readdirSync(A.runsRoot(root)).filter(n => A.ID.test(n)); } catch { return []; }
}

function rows(root) {
  const base = A.runsRoot(root);
  let opens = {};
  try { opens = require('./agent-results').counts(root).runs || {}; } catch { opens = {}; }
  const out = [];
  for (const id of folders(root)) {
    let runs = [];
    try { runs = fs.readdirSync(path.join(base, id)).filter(n => A.RUN.test(n)); } catch { continue; }
    for (const run of runs.sort().reverse().slice(0, PER_FOLDER)) {
      const dir = path.join(base, id, run);
      const l = readJson(F.readPath(dir, F.names.run));
      if (!l || typeof l !== 'object') continue;
      out.push(rowOf(root, id, run, dir, l, opens));
    }
  }
  return out.sort((a, b) => keyOf(b).localeCompare(keyOf(a)));
}

function row(root, id, run) {
  if (!A.ID.test(String(id || '')) || !A.RUN.test(String(run || ''))) return null;
  const dir = path.join(A.runsRoot(root), id, run);
  const l = readJson(F.readPath(dir, F.names.run));
  if (!l || typeof l !== 'object') return null;
  let opens = {};
  try { opens = require('./agent-results').counts(root).runs || {}; } catch { opens = {}; }
  return rowOf(root, id, run, dir, l, opens);
}

const listOf = v => (Array.isArray(v) ? v : String(v ?? '').split(',')).map(s => String(s).trim()).filter(Boolean);

function matches(r, f) {
  for (const k of LIST_FIELDS) {
    const want = f[k];
    if (!want.length) continue;
    // agent matches the role and, for a team run, the team too; every other field is exact
    const have = k === 'agent' ? [r.agent, r.team].filter(Boolean) : [r[k]];
    if (!have.some(h => want.includes(h))) return false;
  }
  if (f.from && r.start < f.from) return false;
  if (f.to && r.start > f.to) return false;
  if (f.q) {
    const hay = [r.id, r.job, r.agent, r.team, r.title, r.task, r.branch, r.run].join(' ').toLowerCase();
    if (!f.q.every(w => hay.includes(w))) return false;
  }
  return true;
}

function query(root, filter = {}) {
  const f = {};
  for (const k of LIST_FIELDS) f[k] = listOf(filter[k]);
  f.from = String(filter.from || '');
  f.to = String(filter.to || '');
  f.q = String(filter.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const limit = Math.max(1, Math.min(MAX_LIMIT, Number(filter.limit) || 50));
  const before = String(filter.before || '');
  // the roles of a team run show inside it (parts: '1' lists them too)
  const parts = String(filter.parts || '') === '1';
  const all = rows(root).filter(r => (parts || !r.partOf) && matches(r, f));
  const after = before ? all.filter(r => keyOf(r) < before) : all;
  const page = after.slice(0, limit);
  const more = after.length > limit;
  return { rows: page, total: all.length, more, next: more && page.length ? keyOf(page[page.length - 1]) : '' };
}

module.exports = { rows, row, query, PER_FOLDER, MAX_LIMIT };
