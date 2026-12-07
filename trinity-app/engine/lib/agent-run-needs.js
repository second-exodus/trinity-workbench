'use strict';

/**
 * „Braucht dich“ (task T-QBSY, plan step 2): everything about agent runs that waits for this person, for the pinned
 * group on the Trinity page, the number at „Trinity“ and the bell.
 *
 *   needs(root, { now, days })   { items, count }
 *     items, most urgent first:
 *       approval  a running run asks: { id, run, agent, approval, tool, what, at }
 *       failed    a run ended badly and was not looked at yet: { id, run, agent, status, at }   (the last `days`, default 14)
 *       missed    schedules that passed while the workbench was closed: { id, n, at }
 *       results   results of a run wait for a decision: { id, run, agent, n, at }
 *       playbook  a role has proposed lessons: { agent, n, at }
 *   markSeen(root, keys)         keys "<id>/<run>": a failed run leaves the list (per person, on this machine)
 *   watch(root, onChange, opts)  every `every` ms (2000): the open approvals of running runs; a change calls
 *                                onChange({ id, run, status }) with status 'waiting' or 'running'. → stop()
 *
 * „Seen“ lives with the schedule state in ~/.trinity/agent-runs/<project>.json (lib/agent-runs.js state), so it is
 * this person's, not the team's.
 */

const fs = require('node:fs');
const path = require('node:path');
const A = require('./agent-runs');
const X = require('./agent-run-index');
const F = require('./agent-run-files');

const FAILED = ['failed', 'loop', 'time', 'incomplete'];
const ORDER = ['approval', 'failed', 'missed', 'results', 'playbook'];
const SEEN_MAX = 500;
const WATCH_NEWEST = 5;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function needs(root, { now = Date.now(), days = 14 } = {}) {
  const rows = X.rows(root);
  const seen = new Set(A.state(root).seen);
  const since = new Date(now - days * 864e5).toISOString();
  const items = [];

  for (const r of rows.filter(x => x.status === 'waiting')) {
    const dir = path.join(A.runsRoot(root), r.id, r.run);
    for (const a of A.openApprovals(dir, root)) {
      items.push({ kind: 'approval', id: r.id, run: r.run, agent: r.agent || r.team, approval: String(a.id || ''), tool: String(a.tool || ''), what: String(a.what || '').slice(0, 300), at: String(a.t || r.start) });
    }
  }
  for (const r of rows.filter(x => FAILED.includes(x.status) && x.updated >= since && !seen.has(x.id + '/' + x.run))) {
    items.push({ kind: 'failed', id: r.id, run: r.run, agent: r.agent || r.team, status: r.status, at: r.updated });
  }
  for (const m of A.missed(root)) {
    const times = m.times.map(x => (typeof x === 'number' ? x : Date.parse(x))).filter(Number.isFinite).sort((a, b) => a - b);
    items.push({ kind: 'missed', id: m.id, n: times.length, at: times.length ? new Date(times[times.length - 1]).toISOString() : '' });
  }
  for (const r of rows.filter(x => x.resultsOpen > 0)) {
    items.push({ kind: 'results', id: r.id, run: r.run, agent: r.agent || r.team, n: r.resultsOpen, at: r.updated });
  }
  const roles = new Set([...A.list(root).map(d => d.agent), ...rows.map(r => r.agent)].filter(Boolean));
  for (const agent of roles) {
    let entries = [];
    try { entries = require('./agent-playbook').view(root, agent).entries.filter(e => e.state === 'proposed'); } catch { entries = []; }
    if (entries.length) items.push({ kind: 'playbook', agent, n: entries.length, at: entries.map(e => String(e.since || '')).sort().pop() || '' });
  }

  items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || String(b.at).localeCompare(String(a.at)));
  return { items, count: items.length };
}

function markSeen(root, keys) {
  const ok = (Array.isArray(keys) ? keys : [keys]).map(String).filter(k => /^[a-z0-9][a-z0-9-]{0,63}\/\d{4}-\d{2}-\d{2}-\d{4}(-\d{2})?$/.test(k));
  if (!ok.length) return { ok: false, error: 'keys' };
  const s = A.state(root);
  s.seen = [...new Set([...s.seen, ...ok])].slice(-SEEN_MAX);
  A.setState(root, s);
  return { ok: true, seen: ok.length };
}

/** The running runs and how many approvals each has open (the newest few runs of each folder; a run is short-lived). */
function openNow(root) {
  const base = A.runsRoot(root);
  const out = new Map();
  let ids = [];
  try { ids = fs.readdirSync(base).filter(n => A.ID.test(n)); } catch { return out; }
  for (const id of ids) {
    let runs = [];
    try { runs = fs.readdirSync(path.join(base, id)).filter(n => A.RUN.test(n)); } catch { continue; }
    for (const run of runs.sort().reverse().slice(0, WATCH_NEWEST)) {
      const dir = path.join(base, id, run);
      const l = readJson(F.readPath(dir, F.names.run));
      if (!l || l.status !== 'running') continue;
      out.set(id + '/' + run, A.openApprovals(dir, root).length);
    }
  }
  return out;
}

function watch(root, onChange, { every = 2000 } = {}) {
  let last = openNow(root);
  const timer = setInterval(() => {
    let now;
    try { now = openNow(root); } catch { return; }
    for (const [key, n] of now) {
      const was = last.has(key) ? last.get(key) : 0;
      if (n !== was) {
        const [id, run] = key.split('/');
        try { onChange({ id, run, status: n ? 'waiting' : 'running' }); } catch { /* the page reloads anyway */ }
      }
    }
    last = now;
  }, every);
  if (timer.unref) timer.unref();
  return () => clearInterval(timer);
}

module.exports = { needs, markSeen, watch, openNow, FAILED };
