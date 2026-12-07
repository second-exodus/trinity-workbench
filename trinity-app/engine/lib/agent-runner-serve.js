'use strict';

const F = require('./agent-run-files');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const A = require('./agent-runs');

/**
 * A Runner (task T-AL6J S7, contract 1.51 A16, design entwicklung/design/agent-runner.html): a workbench without a
 * window that takes agent runs from the internal's queue and runs them exactly as the workbench does
 * (lib/agent-run-start.js), in its own clone of the project's repository.
 *
 *   node trinity.js runner join <server> --code ABC-123 [--name team-rechner-01] [--owner "Server im Büro"]
 *                               [--mcp mail,azure-devops] [--dir <folder for the clones>]
 *   node trinity.js runner serve          works until stopped (Ctrl+C): heartbeat, take a run, run it, send the result
 *   node trinity.js runner status         who it is, what it can
 *   node trinity.js runner leave          forgets the key here (the admin removes it on the internal)
 *
 * It keeps (TRINITY_HOME, default ~/.trinity):
 *   runner.json   server, name, group, key, dir, mcp (the MCP servers it offers), repos (a project's repo address
 *                 here, when it differs from the one the project reported — a mirror, a local path)
 *   runner.env    its keys, one NAME=value per line. Only their names go to the server; a run gets only the keys its
 *                 agent names.
 *
 * A run: clone or fetch the repo into <dir>/<project>, check out the reported branch (else the remote's head), write
 * the agent's definition into the clone, start it (with the Team-Topf's gateway when the run brings one), follow it:
 * its steps as lines, a question as "ask" (the answer comes with the heartbeat), a stop. At the end its files go to
 * the server (report.md, note.md, playbook.md, timeline.jsonl, run.json, artifact.<name>) and the end. The clone's
 * branch goes; the project's workbench makes the branch from diff.patch. Nothing is pushed.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const confFile = () => path.join(home(), 'runner.json');
const envFileOf = () => path.join(home(), 'runner.env');
const pidFile = () => path.join(home(), 'runner.pid');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readConf = () => A.readJson(confFile()) || null;
// runner.json holds the runner's key: only for its owner
function writeConf(c) { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(confFile(), JSON.stringify(c, null, 2), { mode: 0o600 }); try { fs.chmodSync(confFile(), 0o600); } catch { /* Windows: its ACL */ } }
const enc = encodeURIComponent;
const words = s => String(s || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);

/** The keys in runner.env (name → value). */
function keys() {
  const out = {};
  let text = '';
  try { text = fs.readFileSync(envFileOf(), 'utf8'); } catch { return out; }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    const q = /^(['"])(.*)\1$/.exec(v);
    v = q ? q[2] : v.replace(/\s+#.*$/, '');
    if (v) out[m[1]] = v;
  }
  return out;
}

/** Adds or replaces keys in runner.env (name → value); every other line stays as it was. For runner setup. */
function setKeys(map) {
  const names = Object.keys(map || {});
  if (!names.length) return;
  let lines = [];
  try { lines = fs.readFileSync(envFileOf(), 'utf8').split(/\r?\n/); } catch { /* a new file */ }
  lines = lines.filter(l => { const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l); return !(m && names.includes(m[1])); });
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  for (const [k, v] of Object.entries(map)) lines.push(`${k}=${/[\s#"']/.test(v) ? JSON.stringify(v) : v}`);
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(envFileOf(), lines.join('\n') + '\n', { mode: 0o600 });
  try { fs.chmodSync(envFileOf(), 0o600); } catch { /* Windows: its ACL */ }
}

/** What this runner can: the programs found here, the MCP servers it offers, the names of its keys. */
function can(conf) {
  const S = require('./agent-run-start');
  return { programs: ['claude', 'codex'].filter(p => S.programOf(p)), mcp: (conf && conf.mcp) || [], keys: Object.keys(keys()) };
}

async function call(conf, method, p, body, raw) {
  const headers = { authorization: 'Bearer ' + conf.key, 'x-trinity-workbench': require('./platform').WORKBENCH };
  if (body !== undefined && !raw) headers['content-type'] = 'application/json';
  try {
    const r = await fetch(conf.url + '/api/v1' + p, { method, headers, body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(raw ? 120000 : 15000) });
    const text = await r.text();
    let parsed = null; try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    return { status: r.status, body: parsed };
  } catch { return { status: 0, body: null }; }
}

async function join(server, code, { name = '', owner = '', mcp = '', dir = '' } = {}) {
  const url = require('./platform').normalizeUrl(server);
  if (!url) return { ok: false, error: 'invalid-url' };
  const conf = { mcp: words(mcp) };
  const body = { code: String(code || '').trim(), name: name || os.hostname(), owner, can: can(conf) };
  let r;
  try {
    const res = await fetch(url + '/api/v1/runners/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    r = { status: res.status, body: await res.json().catch(() => null) };
  } catch { return { ok: false, error: 'unreachable' }; }
  if (r.status !== 201) return { ok: false, error: (r.body && r.body.error) || 'server', status: r.status };
  writeConf({ url, id: r.body.id, name: r.body.name, group: r.body.group, key: r.body.key, dir: path.resolve(dir || path.join(home(), 'runner')), mcp: conf.mcp, repos: {} });
  return { ok: true, name: r.body.name, group: r.body.group };
}

function leave() { try { fs.unlinkSync(confFile()); return { ok: true }; } catch { return { ok: false, error: 'not-joined' }; } }

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();

/** The project's clone, on the reported branch (else the remote's head), clean. → { root, base } */
function checkout(conf, job) {
  const repo = (conf.repos || {})[job.project] || job.repo;
  if (!repo) throw new Error('no-repo');
  const dir = path.join(conf.dir, job.project.replace(/[^A-Za-z0-9._-]/g, '-'));
  if (!fs.existsSync(path.join(dir, '.git'))) { fs.mkdirSync(path.dirname(dir), { recursive: true }); git(conf.dir.length ? path.dirname(dir) : process.cwd(), ['clone', '--quiet', repo, dir]); }
  else git(dir, ['fetch', '--quiet', 'origin']);
  let ref = job.branch ? 'origin/' + job.branch : '';
  try { if (ref) git(dir, ['rev-parse', '--verify', ref]); } catch { ref = ''; }
  if (!ref) { try { ref = git(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']); } catch { ref = 'origin/HEAD'; } }
  git(dir, ['checkout', '--quiet', '--force', '--detach', ref]);
  const root = path.join(dir, (job.def && job.def.root) || '');
  const outbox = require('./storage-location').folder(root, 'runOutput');
  git(dir, ['clean', '-fdq', '-e', '.trinity-lauf', '-e', '.trinity-run', '-e', outbox]);
  return { root, base: git(dir, ['rev-parse', 'HEAD']) };
}

/** The agent's definition into the clone (it runs "here" there), without the checks of save (formats may be uncommitted). */
function writeDef(root, job) {
  const def = { ...job.def, id: job.agent, runsOn: { where: 'here' } };
  const f = A.defFile(root, job.agent);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, A.render(def));
  // the role's model, when the clone does not know the role (a role not committed yet): only the name is needed there
  return A.read(root, job.agent);
}

/** One run, from the job to the end. */
async function runJob(conf, job, { log = () => {}, wait = ms => new Promise(r => setTimeout(r, ms)), program = null } = {}) {
  const S = require('./agent-run-start');
  const lines = [];
  const say = t => { lines.push(String(t)); log(t); };
  let root, base;
  try { ({ root, base } = checkout(conf, job)); }
  catch (e) {
    await call(conf, 'POST', `/runner/runs/${enc(job.id)}/status`, { lines: ['checkout: ' + String(e.stderr || e.message || e).trim().slice(0, 300)] });
    return call(conf, 'POST', `/runner/runs/${enc(job.id)}/finish`, { status: 'failed', summary: 'checkout' });
  }
  say(`${job.agent} · ${job.project} @ ${base.slice(0, 8)}`);
  const def = writeDef(root, job);
  if (!def) return call(conf, 'POST', `/runner/runs/${enc(job.id)}/finish`, { status: 'failed', summary: 'definition' });
  // only the keys its agent names; the Team-Topf's gateway when the run brings one
  const all = keys();
  const env = Object.fromEntries((def.keys || []).filter(k => all[k] !== undefined).map(k => [k, all[k]]));
  // 1.53: what the project's team vault gives this runner for this run (only the agent's keys)
  for (const [k, v] of Object.entries(job.secrets || {})) if ((def.keys || []).includes(k)) env[k] = v;
  if (job.ki) Object.assign(env, { ANTHROPIC_BASE_URL: job.ki.base, ANTHROPIC_AUTH_TOKEN: job.ki.key, ANTHROPIC_API_KEY: '' });
  const kind = job.trigger && job.trigger.kind;
  const event = job.input !== undefined ? { at: Date.now(), event: kind === 'webhook' ? 'webhook' : (job.trigger && job.trigger.spec) || kind, vars: typeof job.input === 'object' && job.input && !Array.isArray(job.input) ? job.input : { input: job.input } } : null;
  const trigger = job.test ? 'test' : kind === 'webhook' ? 'source' : kind || 'manual';
  const started = new Date().getTime();
  const r = S.start(root, job.agent, { trigger, test: job.test, event, env, remote: true, by: 'runner ' + conf.name, ...(program ? { program } : {}) });
  if (!r.ok) {
    await call(conf, 'POST', `/runner/runs/${enc(job.id)}/status`, { lines: ['start: ' + r.error] });
    return call(conf, 'POST', `/runner/runs/${enc(job.id)}/finish`, { status: 'failed', summary: 'start: ' + r.error });
  }
  const dir = A.runDirOf(root, job.agent, r.run);
  const asked = new Set();
  let seen = 0, lastBeat = 0;
  for (;;) {
    await wait(2000);
    const lauf = A.readJson(F.readPath(dir, F.names.run)) || {};
    // its steps as lines
    let steps = [];
    try { steps = A.parseLines(fs.readFileSync(F.readPath(dir, F.names.steps), 'utf8')); } catch { /* none yet */ }
    const fresh = steps.slice(seen).map(s => [s.name, s.text].filter(Boolean).join(' · ').slice(0, 500)).filter(Boolean);
    seen = steps.length;
    // a question of the agent
    const open = A.openApprovals(dir, root).find(a => !asked.has(a.id));
    const body = { lines: [...lines.splice(0), ...fresh] };
    if (open) { asked.add(open.id); body.ask = { id: open.id, what: open.tool, detail: open.what }; }
    if (body.lines.length || body.ask) await call(conf, 'POST', `/runner/runs/${enc(job.id)}/status`, body);
    // the heartbeat brings answers and a stop
    if (Date.now() - lastBeat > 10000 || open) {
      lastBeat = Date.now();
      const b = await call(conf, 'POST', '/runner/beat', { can: can(conf) });
      if (b.status === 200) {
        for (const a of b.body.answers || []) if (a.run === job.id) { A.answer(root, job.agent, r.run, a.ask, a.allow ? 'yes' : 'no', a.by); say(`${a.allow ? 'erlaubt' : 'abgelehnt'} von ${a.by}`); }
        if ((b.body.stop || []).includes(job.id)) { S.stop(root, job.agent, r.run); say('angehalten'); }
      }
    }
    // the end: its process is over and lib/agent-run-start.js finish() wrote the last state
    if (!S.isRunning(job.agent, r.run) && !['running', 'waiting'].includes(lauf.status)) return send(conf, job, dir, lauf, Date.now() - started);
  }
}

/**
 * The files of a finished run as [name, file]: its texts, then each artifact as "artifact.<a__b>" — the names the
 * server keeps (A16) and an artifact of GitHub/Azure carries (lib/agent-cloud.js).
 */
function filesOf(dir) {
  const out = F.wire.map(name => [name, F.readPath(dir, name)]).filter(([, file]) => fs.existsSync(file));
  const walk = (d, pre) => { let l = []; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) l = l.concat(e.isDirectory() ? walk(path.join(d, e.name), pre + e.name + '__') : [[pre + e.name, path.join(d, e.name)]]); } catch { /* none */ } return l; };
  for (const [name, file] of walk(path.join(dir, 'artifacts'), '')) if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,110}$/.test(name)) out.push(['artifact.' + name, file]);
  return out;
}
/** How a run ended, for the server or an artifact: status, summary. */
function endOf(dir, lauf) {
  let head = { title: '' };
  try { head = A.reportHead(fs.readFileSync(F.readPath(dir, F.names.report), 'utf8')); } catch { /* none */ }
  const status = lauf.status === 'done' ? 'done' : lauf.status === 'incomplete' ? 'incomplete' : lauf.status === 'stopped' ? 'stopped' : 'failed';
  return { status, summary: (head.title || lauf.reason || '').slice(0, 500) };
}

/** The files of a run and its end to the server. */
async function send(conf, job, dir, lauf, ms) {
  const put = async (name, file) => { try { const buf = fs.readFileSync(file); await call(conf, 'PUT', `/runner/runs/${enc(job.id)}/files/${enc(name)}`, buf, true); } catch { /* not there */ } };
  for (const [name, file] of filesOf(dir)) await put(name, file);
  let head = { title: '' };
  try { head = A.reportHead(fs.readFileSync(F.readPath(dir, F.names.report), 'utf8')); } catch { /* none */ }
  const status = lauf.status === 'done' ? 'done' : lauf.status === 'incomplete' ? 'incomplete' : lauf.status === 'stopped' ? 'stopped' : 'failed';
  return call(conf, 'POST', `/runner/runs/${enc(job.id)}/finish`, { status, summary: (head.title || lauf.reason || '').slice(0, 500), durationMs: ms, ...(lauf.usd != null ? { cost: lauf.usd } : {}) });
}

/** Works until stopped: a heartbeat every 30 s, a look into the queue every 15 s while free. */
async function serve({ log = console.log, once = false, wait = ms => new Promise(r => setTimeout(r, ms)), program = null, stop = null } = {}) {
  const conf = readConf();
  const nap = async ms => { for (let t = 0; t < ms && !(stop && stop.stopped); t += 1000) await wait(Math.min(1000, ms - t)); };
  // one loop per machine (a workbench, the Autostart window, the command): runner.pid; --once (tests) takes no lock
  if (!once) {
    const p = A.readJson(pidFile());
    if (p && p.pid && p.pid !== process.pid && alive(p.pid)) return { ok: false, error: 'running', pid: p.pid };
    fs.mkdirSync(home(), { recursive: true });
    fs.writeFileSync(pidFile(), JSON.stringify({ pid: process.pid, since: new Date().toISOString() }));
  }
  try { return await loopOf(conf, { log, once, wait, program, stop, nap }); }
  finally { if (!once) { const p = A.readJson(pidFile()); if (p && p.pid === process.pid) try { fs.unlinkSync(pidFile()); } catch { /* gone */ } } }
}

async function loopOf(conf, { log, once, wait, program, stop, nap }) {
  if (!conf) return { ok: false, error: 'not-joined' };
  log(`Runner ${conf.name} (Gruppe ${conf.group}) · ${conf.url}`);
  let lastBeat = 0;
  for (;;) {
    // the workbench stops its loop (leave, another mode, closing): between runs, never in the middle of one
    if (stop && stop.stopped) return { ok: true, stopped: true };
    if (Date.now() - lastBeat > 30000) {
      lastBeat = Date.now();
      const b = await call(conf, 'POST', '/runner/beat', { can: can(conf) });
      if (b.status === 401) { log('Der Schlüssel gilt nicht mehr (abgemeldet).'); return { ok: false, error: 'runner-key' }; }
    }
    const n = await call(conf, 'POST', '/runner/next');
    if (n.status === 200) {
      const job = n.body.run;
      log(`Lauf ${job.id}: ${job.project}/${job.agent} (${(job.trigger || {}).kind})`);
      const end = await runJob(conf, job, { log: t => log('  ' + t), wait, program });
      log(`Lauf ${job.id}: ${end && end.body && end.body.run ? end.body.run.status : 'Ende'}`);
      if (once) return { ok: true, run: job.id };
      continue;
    }
    if (once) return { ok: true, run: null };
    await nap(15000);
  }
}

function status() {
  const conf = readConf();
  if (!conf) return { ok: false, error: 'not-joined' };
  return { ok: true, url: conf.url, name: conf.name, group: conf.group, dir: conf.dir, can: can(conf), keysFile: envFileOf() };
}

module.exports = { filesOf, endOf, pidFile, alive, readConf, writeConf, call, join, leave, serve, status, runJob, can, keys, setKeys, checkout, writeDef, confFile, envFileOf };
