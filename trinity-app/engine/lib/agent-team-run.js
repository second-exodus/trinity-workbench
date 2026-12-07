'use strict';

/**
 * An agent team without consoles (task T-QBSY, plan step 7): the roles of a team (agents/workflows/<id>.md) one after
 * the other, each as a run without a person (lib/agent-run-start.js, `claude -p` / `codex exec`). The next role starts on
 * the commit the role before left (opts.base) and gets its report as the handoff, so the team works on one line of
 * commits; the last role's branch is the team's result. Approvals, messages, Loop-Guard and limits are the runs' own.
 *
 *   start(root, { team, prompt, task, store, job, trigger, by, onChange, env, program })   → { ok, id: team, run }
 *   stop(root, team, run)          stops the role that works now; the roles after it do not start
 *   sweep(root)                    a team run of an earlier workbench that still says running is interrupted
 *   order(wf)                      the roles in their order along 'next' (lib/workflows.js plan; parallel steps one after
 *                                  the other; a loop runs once, its edge is noted)
 *   consoleOn(root, wf, consoles)  a team switched on as consoles on the board (lib/workflow-start.js on): a team run
 *                                  with mode 'console', its roles 'console' while they run there; no report, no cost
 *   consoleOff(root, team)         switched off: that run ends (done)
 *
 * The team run lies in runs/agents/<team>/<run>/ with run.json:
 *   { kind: 'team', team, name, job, mode: 'headless', trigger, start, end, status, reason, roles: [{ node, agent, state,
 *     id, run, start, end }], branch, base, minutes, usd, loops, store }
 * Each role's own run carries partOf: '<team>/<run>' (it shows inside the team, not alone in the lists).
 */

const fs = require('node:fs');
const path = require('node:path');
const A = require('./agent-runs');
const F = require('./agent-run-files');
const S = require('./agent-run-start');
const W = require('./workflows');

const STARTED = Date.now();
const live = new Map();   // '<team>/<run>' → { stop, current: { id, run } }

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const write = (dir, l) => fs.writeFileSync(path.join(dir, F.names.run), JSON.stringify(l, null, 2) + '\n');
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

function order(wf) {
  const byId = new Map(wf.nodes.map(n => [n.id, n]));
  const p = W.plan(wf);
  return { roles: p.steps.flat().filter(id => byId.has(id)).map(id => ({ node: id, agent: byId.get(id).agent })), loops: p.loops.length };
}

/** The text a role gets: the team's task, where it stands in the team, and the handoff of the role before. */
function roleTask(wf, roles, i, prompt, task, handoff) {
  const parts = [`You work in the agent team "${wf.name}" as role ${i + 1} of ${roles.length}: ${roles.map(r => r.agent).join(' → ')}.`,
    'The task of the team:\n\n' + prompt];
  if (task) parts.push('Task on the board: ' + task);
  if (handoff) parts.push(`Handoff from the role before (${handoff.agent}), its report:\n\n` + (handoff.report.trim() || '(no report)'));
  parts.push(i + 1 < roles.length ? `Your report is the handoff for ${roles[i + 1].agent}: say what you did and what is left for it.`
    : 'You are the last role: your report is the team\'s result.');
  return parts.join('\n\n');
}

function waitEnd(id, run) {
  return new Promise(resolve => {
    const t = setInterval(() => { if (!S.isRunning(id, run)) { clearInterval(t); resolve(); } }, 300);
  });
}

function start(root, a = {}) {
  const team = String(a.team || '').trim();
  const wf = W.list(root).find(w => w.id === team);
  if (!wf || !A.ID.test(team)) return { ok: false, error: 'team' };
  const { roles, loops } = order(wf);
  if (!roles.length) return { ok: false, error: 'team-empty' };
  const known = new Set(W.agents(root).map(x => x.name));
  const missing = roles.map(r => r.agent).filter(x => !known.has(x));
  if (missing.length) return { ok: false, error: 'agent-missing', agents: missing };
  const prompt = String(a.prompt || '').replace(/\r\n/g, '\n').trim();
  if (!prompt) return { ok: false, error: 'prompt' };
  const task = String(a.task || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let store = Array.isArray(a.store) ? a.store.filter(x => A.ID.test(String(x))) : [];
  if (!store.length) { try { store = require('./agent-storages').defaultOf(root); } catch { store = ['projekt']; } }

  const now = new Date();
  let run = S.stampOf(now);
  if (fs.existsSync(path.join(A.runsRoot(root), team, run))) run += '-' + String(now.getSeconds()).padStart(2, '0');
  const dir = A.runDirOf(root, team, run);
  fs.mkdirSync(dir, { recursive: true });
  const key = team + '/' + run;
  const lauf = { kind: 'team', team, name: wf.name, job: a.job || null, mode: 'headless', agent: '', trigger: a.trigger || 'manual', by: String(a.by || ''),
    start: now.toISOString(), end: '', status: 'running', reason: '', roles: roles.map(r => ({ ...r, state: 'waiting', id: '', run: '', start: '', end: '' })),
    branch: '', base: '', minutes: 0, usd: null, loops, store };
  write(dir, lauf);
  fs.writeFileSync(path.join(dir, 'def.json'), JSON.stringify({ task: prompt + (task ? '\n\nTask on the board: ' + task : ''), store, team }, null, 2));
  const changed = () => { try { a.onChange && a.onChange(team, run); } catch { /* the page reloads anyway */ } };
  const ctl = { stop: false, current: null };
  live.set(key, ctl);

  (async () => {
    let base = '', handoff = null;
    const reports = [];
    for (let i = 0; i < roles.length; i++) {
      const role = lauf.roles[i];
      if (ctl.stop) { role.state = 'skipped'; continue; }
      const def = { agent: role.agent, on: true, triggers: [], store, memory: false, task: roleTask(wf, roles, i, prompt, task, handoff) };
      const r = S.start(root, role.agent, { def, base: base || undefined, partOf: key, trigger: lauf.trigger, by: lauf.by, env: a.env, program: a.program,
        onChange: (id, rr) => { if (a.onChange) a.onChange(id, rr); } });
      if (!r.ok) { Object.assign(role, { state: 'failed' }); lauf.status = 'failed'; lauf.reason = role.agent + ': ' + r.error; break; }
      Object.assign(role, { state: 'running', id: r.id, run: r.run, start: new Date().toISOString() });
      ctl.current = { id: r.id, run: r.run };
      write(dir, lauf); changed();
      await waitEnd(r.id, r.run);
      const rd = A.runDirOf(root, r.id, r.run);
      const rl = readJson(path.join(rd, F.names.run)) || {};
      Object.assign(role, { state: rl.status || 'failed', end: rl.end || new Date().toISOString() });
      if (!lauf.base) lauf.base = rl.base || '';
      base = (rl.diff && rl.diff.head) || rl.base || base;
      if (rl.branch) lauf.branch = rl.branch;
      lauf.minutes = Math.round((lauf.minutes + (rl.minutes || 0)) * 10) / 10;
      if (typeof rl.usd === 'number') lauf.usd = Math.round(((lauf.usd || 0) + rl.usd) * 10000) / 10000;
      const report = readText(path.join(rd, F.names.report));
      reports.push(`## ${i + 1}. ${role.agent}\n\n` + (report.replace(/^#\s+/m, '### ').trim() || '_(kein Bericht)_'));
      handoff = { agent: role.agent, report };
      write(dir, lauf); changed();
      if (rl.status !== 'done') { lauf.status = rl.status === 'stopped' ? 'stopped' : 'failed'; lauf.reason = role.agent + ': ' + (rl.reason || rl.status || ''); ctl.stop = true; }
    }
    for (const role of lauf.roles) if (role.state === 'waiting') role.state = 'skipped';
    if (lauf.status === 'running') lauf.status = ctl.stop ? 'stopped' : 'done';
    lauf.end = new Date().toISOString();
    fs.writeFileSync(path.join(dir, F.names.report), `# ${wf.name}\n\n${lauf.roles.map(r => r.agent + ': ' + r.state).join(' · ')}\n\n` + reports.join('\n\n') + '\n');
    write(dir, lauf);
    live.delete(key);
    changed();
  })().catch(e => {
    lauf.status = 'failed'; lauf.reason = String(e && e.message || e).slice(0, 300); lauf.end = new Date().toISOString();
    try { write(dir, lauf); } catch { /* left */ }
    live.delete(key); changed();
  });
  return { ok: true, id: team, run };
}

function stop(root, team, run) {
  const ctl = live.get(team + '/' + run);
  if (!ctl) return { ok: false, error: 'running' };
  ctl.stop = true;
  if (ctl.current) S.stop(root, ctl.current.id, ctl.current.run);
  return { ok: true };
}

function sweep(root) {
  let n = 0;
  let ids = [];
  try { ids = fs.readdirSync(A.runsRoot(root)).filter(x => A.ID.test(x)); } catch { return 0; }
  for (const id of ids) {
    let runs = [];
    try { runs = fs.readdirSync(path.join(A.runsRoot(root), id)).filter(x => A.RUN.test(x)).sort().reverse().slice(0, 5); } catch { continue; }
    for (const run of runs) {
      const dir = path.join(A.runsRoot(root), id, run);
      const l = readJson(path.join(dir, F.names.run));
      if (!l || l.kind !== 'team' || l.mode !== 'headless' || l.status !== 'running' || live.has(id + '/' + run)) continue;
      if (Date.parse(l.start) >= STARTED) continue;   // this workbench started it (the chain may be between two roles)
      l.status = 'failed'; l.reason = 'interrupted'; l.end = l.end || new Date().toISOString();
      write(dir, l); n++;
    }
  }
  return n;
}

function consoleOn(root, wf, consoles = {}) {
  if (!wf || !A.ID.test(wf.id) || !Object.keys(consoles).length) return null;
  const now = new Date();
  let run = S.stampOf(now);
  if (fs.existsSync(path.join(A.runsRoot(root), wf.id, run))) run += '-' + String(now.getSeconds()).padStart(2, '0');
  const dir = A.runDirOf(root, wf.id, run);
  fs.mkdirSync(dir, { recursive: true });
  const { roles } = order(wf);
  write(dir, { kind: 'team', team: wf.id, name: wf.name, job: null, mode: 'console', agent: '', trigger: 'manual', start: now.toISOString(), end: '', status: 'running', reason: '',
    roles: roles.map(r => ({ ...r, state: consoles[r.node] ? 'console' : 'skipped', console: consoles[r.node] || '', id: '', run: '' })), branch: '', base: '', minutes: 0, usd: null });
  return { id: wf.id, run };
}

function consoleOff(root, team) {
  if (!A.ID.test(String(team || ''))) return null;
  let runs = [];
  try { runs = fs.readdirSync(path.join(A.runsRoot(root), team)).filter(x => A.RUN.test(x)).sort().reverse().slice(0, 10); } catch { return null; }
  for (const run of runs) {
    const dir = path.join(A.runsRoot(root), team, run);
    const l = readJson(path.join(dir, F.names.run));
    if (!l || l.kind !== 'team' || l.mode !== 'console' || l.status !== 'running') continue;
    l.end = new Date().toISOString();
    l.minutes = Math.round((Date.parse(l.end) - Date.parse(l.start)) / 6000) / 10;
    l.status = 'done';
    for (const r of l.roles || []) if (r.state === 'console') r.state = 'done';
    write(dir, l);
    return { id: team, run };
  }
  return null;
}

const isLive = (team, run) => live.has(team + '/' + run);

module.exports = { start, stop, sweep, order, isLive, consoleOn, consoleOff };
