'use strict';

const F = require('./agent-run-files');

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const A = require('./agent-runs');

/**
 * The workbench's side of the Runner (task T-AL6J S7, contract 1.51 A16, design entwicklung/design/agent-runner.html).
 *
 * An agent with "runs-on: runner …" does not run here. Its definition is registered on the internal (the server keeps
 * it: its schedules fire there, its webhook lands there, also while no workbench is open); a start by hand, a test, or
 * a Quelle/event the workbench saw puts a run in the queue there. A Runner of the group takes it.
 *
 * The run still has its folder here, as every run (runs/agents/<agent>/<run>/ with run.json, remote: { id }): it
 * shows "wartet" while queued and follows the run on every sync — the lines of its Ablauf, a question ("fragt vorher")
 * as a Freigabe here (answered here, it goes to the server), and at the end report, artifacts, notiz, playbook. Then
 * this workbench does what a run does at its end (lib/agent-run-start.js after): the playbook, the memory, the
 * delivery, and the branch agent/<agent>/<run> made from diff.patch — nothing is pushed.
 *
 *   register(root, id) · unregister(root, id)     PUT / DELETE /projects/{id}/runner-agents/{agent}
 *   start(root, id, { trigger, test, by, event })  POST /projects/{id}/agent-runs → the run's folder here
 *   sync(root)                                     every open run: state, lines, questions, the end
 *   stop(root, id, run) · info(root)               stop; groups, runners and registered agents for the page
 */

const plat = () => require('./platform');
const projectOf = root => plat().projectId(plat().local(root).repo);
const connected = root => { const c = plat().connection(root); return !!(c.url && c.person); };
const cacheFile = root => path.join(root, '.cache', 'agent-runner.json');
const readCache = root => ({ runs: {}, webhooks: {}, ...(A.readJson(cacheFile(root)) || {}) });
function writeCache(root, c) { fs.mkdirSync(path.dirname(cacheFile(root)), { recursive: true }); fs.writeFileSync(cacheFile(root), JSON.stringify(c, null, 2)); }
const enc = encodeURIComponent;
const slash = p => String(p).split(path.sep).join('/');

/** The project's place inside its repository (the runner's clone has it at the same place). */
function rootInRepo(root) {
  try { const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim(); return slash(path.relative(top, path.resolve(root))); } catch { return ''; }
}

/** What the server keeps of a definition: all of it, plus the project's place in the repo and the role's text. */
function payload(root, def) {
  const roleFile = (() => { try { return require('./workflows').agents(root).find(a => a.name === def.agent); } catch { return null; } })();
  const schedules = def.triggers.filter(t => t.kind === 'schedule').map(t => t.spec);
  const webhook = def.triggers.some(t => t.kind === 'webhook');
  return { def: { ...def, file: undefined, root: rootInRepo(root), role: roleFile ? { name: roleFile.name, model: roleFile.model || '' } : null },
    ...(def.runsOn.runner ? { runner: def.runsOn.runner } : { group: def.runsOn.group }), pool: def.runsOn.pool, schedules, webhook,
    keepDays: (() => { try { return require('./agent-storages').keepOnInternal(root, def).days; } catch { return 0; } })(),
    // 1.53: which of its secrets in the team vault a runner may get for a run (Memory › Secrets → „Darf genutzt werden von“)
    secretGrants: (() => { try { const S = require('./secrets'); const g = {}; for (const k of def.keys) { const s = S.read(root, k); if (s && s.vault === 'team') { const l = s.allow.filter(a => a.startsWith('runner:')).map(a => a.slice(7)); if (l.length) g[k] = l; } } return g; } catch { return {}; } })() };
}

async function register(root, id) {
  const def = A.read(root, id);
  if (!def || def.runsOn.where !== 'runner') return unregister(root, id);
  if (!connected(root)) return { ok: false, error: 'not-connected' };
  const r = await plat().callAs(root, 'PUT', `/projects/${enc(projectOf(root))}/runner-agents/${enc(id)}`, payload(root, def));
  if (r.status !== 200) return { ok: false, error: (r.body && r.body.error) || 'server', status: r.status };
  if (r.body.webhookUrl) { const c = readCache(root); c.webhooks[id] = { url: r.body.webhookUrl, since: new Date().toISOString() }; writeCache(root, c); }
  return { ok: true, agent: r.body.agent, webhookUrl: r.body.webhookUrl || '' };
}
async function unregister(root, id) {
  if (!connected(root)) return { ok: false, error: 'not-connected' };
  const r = await plat().callAs(root, 'DELETE', `/projects/${enc(projectOf(root))}/runner-agents/${enc(id)}`);
  const c = readCache(root); delete c.webhooks[id]; writeCache(root, c);
  return { ok: r.status === 204 || r.status === 404 };
}

const stampOf = d => require('./agent-run-start').stampOf(d);

/** The run's folder here for a run on a runner. */
function localRun(root, def, remote, { trigger, test, by }) {
  const now = new Date(remote.created || Date.now());
  let run = stampOf(now);
  if (fs.existsSync(A.runDirOf(root, def.id, run))) run += '-' + String(now.getSeconds()).padStart(2, '0');
  const dir = A.runDirOf(root, def.id, run);
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'approvals'), { recursive: true });
  const lauf = { agent: def.agent, ai: def.ai, model: def.model, trigger: test ? 'test' : trigger || 'manual', test: !!test, event: '', by: String(by || ''),
    deliver: def.deliver, artifactsWanted: def.artifacts.map(a => ({ name: a.name, kind: a.kind, required: a.required, format: a.format })),
    start: now.toISOString(), end: '', status: 'queued', reason: '', branch: '', base: '', tokens: { in: 0, out: 0 }, usd: null, minutes: 0,
    limits: { minutes: def.minutes, usd: def.usd }, loop: { warned: false, stopped: false }, files: 0, diff: null, notes: [],
    remote: { id: remote.id, project: remote.project, target: remote.target || {}, ranOn: '' } };
  fs.writeFileSync(path.join(dir, F.names.run), JSON.stringify(lauf, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'def.json'), JSON.stringify(def, null, 2));
  const c = readCache(root); c.runs[remote.id] = { id: def.id, run, done: false, lines: 0 }; writeCache(root, c);
  return { run, dir };
}

/** A run on a runner: in the queue on the server, its folder here. */
async function start(root, id, { trigger = 'manual', test = false, by = '', event = null } = {}) {
  const def = A.read(root, id);
  if (!def) return { ok: false, error: 'missing' };
  if (!connected(root)) return { ok: false, error: 'not-connected' };
  const kind = ['source', 'event', 'message'].includes(trigger) ? trigger : 'manual';
  const body = { agent: id, test: !!test, trigger: { kind, ...(event && event.event ? { spec: event.event } : {}) }, ...(event && event.vars ? { input: event.vars } : {}) };
  let r = await plat().callAs(root, 'POST', `/projects/${enc(projectOf(root))}/agent-runs`, body);
  // not registered yet (a definition saved while the server was away): register, then once more
  if (r.status === 404 && r.body && r.body.error === 'agent-missing') { const g = await register(root, id); if (g.ok) r = await plat().callAs(root, 'POST', `/projects/${enc(projectOf(root))}/agent-runs`, body); }
  if (r.status !== 201) return { ok: false, error: (r.body && r.body.error) || 'server', status: r.status };
  const { run } = localRun(root, def, r.body.run, { trigger, test, by });
  return { ok: true, id, run, remote: r.body.run.id };
}

async function fetchFile(root, rid, name) {
  const pe = require('./sharing').loadPersonalSettings(root);
  try {
    const res = await fetch(`${pe.platformUrl}/api/v1/agent-runs/${enc(rid)}/files/${enc(name)}`, { headers: plat().headers(pe.platformKey), signal: AbortSignal.timeout(60000) });
    return res.status === 200 ? Buffer.from(await res.arrayBuffer()) : null;
  } catch { return null; }
}

const STATUS = { queued: 'queued', running: 'running', ask: 'running', done: 'done', incomplete: 'incomplete', failed: 'failed', stopped: 'stopped' };
const FINAL = ['done', 'incomplete', 'failed', 'stopped'];

/** Follows the open runs on runners. → the runs that changed. */
async function sync(root) {
  if (!connected(root)) return [];
  const c = readCache(root);
  const changed = [];
  // runs the internal started itself (schedule, webhook) or another workbench of the team: a folder here too
  const since = c.since || new Date(Date.now() - 2 * 86400000).toISOString();
  const all = await plat().callAs(root, 'GET', `/projects/${enc(projectOf(root))}/agent-runs?since=${enc(since)}`);
  if (all.status === 200) {
    for (const run of all.body.runs || []) {
      if (c.runs[run.id]) continue;
      const def = A.read(root, run.agent);
      if (!def) continue;
      localRun(root, def, run, { trigger: run.trigger.kind === 'webhook' ? 'source' : run.trigger.kind, test: run.test, by: run.by.name });
      Object.assign(c, readCache(root));
      if (run.trigger.kind === 'webhook') { const m = c.runs[run.id]; const l = A.readJson(path.join(A.runDirOf(root, m.id, m.run), F.names.run)); l.trigger = 'webhook'; write(A.runDirOf(root, m.id, m.run), l); }
    }
    const newest = (all.body.runs || []).map(r => r.created).sort().pop();
    if (newest && newest > since) c.since = newest;
  }
  for (const [rid, m] of Object.entries(c.runs)) {
    if (m.done) continue;
    const dir = A.runDirOf(root, m.id, m.run);
    const lauf = A.readJson(path.join(dir, F.names.run));
    if (!lauf) { m.done = true; continue; }
    const r = await plat().callAs(root, 'GET', `/agent-runs/${enc(rid)}`);
    if (r.status === 404) { lauf.status = 'failed'; lauf.reason = 'remote-missing'; lauf.end = new Date().toISOString(); write(dir, lauf); m.done = true; changed.push(m); continue; }
    if (r.status !== 200) continue;
    const run = r.body.run;
    let touched = false;
    // the person answered a question here → to the server
    for (const f of fs.readdirSync(path.join(dir, 'approvals')).filter(x => x.endsWith('.json'))) {
      const a = A.readJson(path.join(dir, 'approvals', f));
      if (!a || !a.remote || a.sent || a.state === 'open' || a.state === 'gone') continue;
      const s = await plat().callAs(root, 'POST', `/agent-runs/${enc(rid)}/answer`, { ask: a.id, allow: a.state === 'yes' });
      a.sent = true; fs.writeFileSync(path.join(dir, 'approvals', f), JSON.stringify(a, null, 2));
      if (s.status === 200) touched = true;
    }
    // a question of the agent → a Freigabe here
    if (run.ask && !fs.existsSync(path.join(dir, 'approvals', safeId(run.ask.id) + '.json'))) {
      fs.writeFileSync(path.join(dir, 'approvals', safeId(run.ask.id) + '.json'), JSON.stringify({ id: safeId(run.ask.id), t: run.ask.at, tool: run.ask.what, kind: 'remote', what: run.ask.detail, state: 'open', remote: true }, null, 2));
      touched = true;
    }
    // the lines of its Ablauf
    const lines = run.lines || [];
    if (lines.length > (m.lines || 0)) {
      const add = lines.slice(m.lines || 0).map(t => JSON.stringify({ t: new Date().toISOString(), src: 'runner', ev: 'runner', name: run.ranOn || 'Runner', result: 'ok', text: t }));
      fs.appendFileSync(path.join(dir, F.names.steps), add.join('\n') + '\n');
      m.lines = lines.length; touched = true;
    }
    const st = STATUS[run.status] || 'running';
    if (lauf.status !== st || lauf.remote.ranOn !== (run.ranOn || '')) { lauf.status = FINAL.includes(st) ? lauf.status : st; lauf.remote.ranOn = run.ranOn || ''; touched = true; }
    if (FINAL.includes(run.status)) { await finish(root, m, dir, lauf, run); m.done = true; touched = true; }
    else write(dir, lauf);
    if (touched) changed.push({ id: m.id, run: m.run });
  }
  writeCache(root, c);
  return changed;
}
const safeId = s => String(s || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 60) || 'frage';
function write(dir, lauf) { fs.writeFileSync(path.join(dir, F.names.run), JSON.stringify(lauf, null, 2) + '\n'); }

/**
 * The end: files into the folder, then what a run does at its end here (playbook, memory, delivery, branch).
 * get(name) brings a file: from the server, or from the artifact of a run on GitHub/Azure (lib/agent-cloud.js, run.cloud).
 */
async function finish(root, m, dir, lauf, run, get = name => fetchFile(root, run.id, name)) {
  const def = A.readJson(path.join(dir, 'def.json')) || A.read(root, m.id);
  let fromRunner = {};
  const files = new Set((run.files || []).map(f => f.name));
  for (const name of new Set([...files].map(F.canonical))) {
    let buf;
    for (const candidate of F.candidates(name)) {
      if (files.has(candidate) && (buf = await get(candidate))) break;
    }
    if (!buf) continue;
    if (name === F.names.run) { try { fromRunner = JSON.parse(buf.toString('utf8')); } catch { /* none */ } continue; }
    if (F.wire.includes(name) || name === F.names.steps) { fs.writeFileSync(path.join(dir, name), buf); continue; }
    if (name.startsWith('artifact.')) {
      const rel = name.slice('artifact.'.length).split('__').filter(x => x && x !== '..' && x !== '.').join('/');
      if (!rel) continue;
      const to = path.join(dir, 'artifacts', rel);
      if (!path.resolve(to).startsWith(path.resolve(dir, 'artifacts') + path.sep)) continue;
      fs.mkdirSync(path.join(to, '..'), { recursive: true });
      fs.writeFileSync(to, buf);
    }
  }
  // the runner's own lines join this folder's steps
  if (!fs.existsSync(path.join(dir, F.names.timeline))) { try { fs.copyFileSync(path.join(dir, F.names.steps), path.join(dir, F.names.timeline)); } catch { /* none */ } }
  for (const k of ['model', 'tokens', 'usd', 'diff', 'artifactsCheck', 'loop', 'reason', 'session', 'files', 'base']) if (fromRunner[k] !== undefined) lauf[k] = fromRunner[k];
  lauf.status = run.status === 'done' && fromRunner.status === 'incomplete' ? 'incomplete' : run.status;
  lauf.end = run.finished || new Date().toISOString();
  lauf.minutes = Math.round((Date.parse(lauf.end) - Date.parse(lauf.start)) / 6000) / 10;
  if (run.cost !== undefined && lauf.usd == null) lauf.usd = run.cost;
  if (!lauf.reason && run.summary && run.status === 'failed') lauf.reason = run.summary;
  for (const a of A.openApprovals(dir, root)) { a.state = 'gone'; try { fs.writeFileSync(path.join(A.approvalsDir(root, dir), a.id + '.json'), JSON.stringify(a, null, 2)); } catch { /* left */ } }

  // the branch from diff.patch: only when wanted, not for a test, and when the base is here
  const patch = path.join(dir, 'artifacts', 'diff.patch');
  if (def && require('./agent-storages').wantsBranch(root, def) && !lauf.test && fs.existsSync(patch) && lauf.base) {
    const b = branchFrom(root, `agent/${m.id}/${m.run}`, lauf.base, patch, `agent ${m.id}: Lauf ${m.run} (${run.ranOn || 'Runner'})`);
    if (b.ok) lauf.branch = b.branch; else lauf.notes = [...(lauf.notes || []), 'branch: ' + b.error];
  }
  // playbook, memory, delivery — as after a run here
  try {
    const pf = path.join(dir, F.names.playbook);
    if (fs.existsSync(pf)) lauf.playbook = require('./agent-playbook').apply(root, def.agent, m.run, fs.readFileSync(pf, 'utf8'));
  } catch (e) { lauf.notes = [...(lauf.notes || []), 'playbook: ' + String(e.message || e).slice(0, 200)]; }
  const note = path.join(dir, F.names.note);
  if (def && def.memory && fs.existsSync(note)) {
    const text = fs.readFileSync(note, 'utf8').trim();
    if (text) fs.appendFileSync(A.notesFile(root, m.id), `## ${m.run}\n\n${text}\n\n`);
  }
  if (lauf.status === 'done' && !lauf.test && def) lauf.delivered = require('./agent-run-start').deliver(root, { def, lauf, dir, id: m.id, run: m.run });
  // into the agent's storages; without "team" the internal was only the way and its copy goes
  if (def && !lauf.test) { write(dir, lauf); lauf.stored = await require('./agent-storages').place(root, { def, lauf, dir, id: m.id, run: m.run, ...(run.cloud ? {} : { remoteId: run.id }) }); }
  write(dir, lauf);
}

/** A branch from a patch, without touching the working tree: a temporary index on the base, the patch, a commit. */
function branchFrom(root, branch, base, patch, message) {
  const g = (args, env) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try { g(['cat-file', '-e', base + '^{commit}']); } catch { return { ok: false, error: 'base-missing' }; }
  const idx = path.join(require('node:os').tmpdir(), 'trinity-runner-' + process.pid + '-' + Date.now() + '.index');
  try {
    const env = { GIT_INDEX_FILE: idx };
    g(['read-tree', base], env);
    g(['apply', '--cached', '--whitespace=nowarn', path.resolve(patch)], env);
    const tree = g(['write-tree'], env);
    const commit = g(['commit-tree', tree, '-p', base, '-m', message, '-m', 'Trinity, Agent-Lauf auf einem Runner (T-AL6J)']);
    g(['update-ref', 'refs/heads/' + branch, commit]);
    return { ok: true, branch, commit };
  } catch (e) { return { ok: false, error: String(e.stderr || e.message || e).trim().slice(0, 200) }; }
  finally { try { fs.unlinkSync(idx); } catch { /* gone */ } }
}

async function stop(root, id, run) {
  const lauf = A.readJson(path.join(A.runDirOf(root, id, run), F.names.run));
  if (!lauf || !lauf.remote) return { ok: false, error: 'missing' };
  const r = await plat().callAs(root, 'POST', `/agent-runs/${enc(lauf.remote.id)}/stop`);
  return r.status === 200 || r.status === 202 ? { ok: true } : { ok: false, error: (r.body && r.body.error) || 'server' };
}

/** For the page: connected?, groups and runners (with what they can), the registered agents, webhook addresses. */
async function info(root) {
  if (!connected(root)) return { connected: false, groups: [], runners: [], agents: [], webhooks: {} };
  const [ov, ag] = await Promise.all([plat().callAs(root, 'GET', '/runners'), plat().callAs(root, 'GET', `/projects/${enc(projectOf(root))}/runner-agents`)]);
  const webhooks = Object.fromEntries(Object.entries(readCache(root).webhooks).map(([k, v]) => [k, v.url]));
  return { connected: true, reachable: ov.status === 200, groups: (ov.body && ov.body.groups) || [], runners: (ov.body && ov.body.runners) || [],
    agents: (ag.body && ag.body.agents) || [], webhooks, admin: !!(ov.body && ov.body.admin) };
}

/** The runs of a remote agent's run folder that are still open here (the workbench's sweep leaves them alone). */
const isRemote = lauf => !!(lauf && lauf.remote);

/** The webhook address of an agent for the page (GitHub/Azure register through lib/agent-cloud.js). */
function keepWebhook(root, id, url) { const c = readCache(root); if (url) c.webhooks[id] = { url, since: new Date().toISOString() }; else delete c.webhooks[id]; writeCache(root, c); }
/** The webhook address this workbench knows for an agent ('' = none here: the server shows a key only once). */
const webhookOf = (root, id) => ((readCache(root).webhooks || {})[id] || {}).url || '';

module.exports = { keepWebhook, webhookOf, finish, register, unregister, start, sync, stop, info, branchFrom, payload, rootInRepo, isRemote, projectOf };
