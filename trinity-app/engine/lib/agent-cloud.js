'use strict';

const F = require('./agent-run-files');

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const A = require('./agent-runs');
const { paths } = require('./paths.js');

/**
 * Agents on GitHub Actions and Azure Pipelines (task T-AL6J step D, design entwicklung/design/secrets.html, „Läuft
 * auf“ = one dropdown, below it the module of the place). Like a Runner, without a machine of the team:
 *
 *   workflow(root, place)      the file from setup/agent-cloud/ (.github/workflows/trinity-agents.yml ·
 *                              azure-pipelines.trinity.yml): secrets only those Memory › Secrets lets the place use,
 *                              schedules of the agents on that place, the Trinity engine (from the repo, or its git)
 *   setup(root, place)         writes and commits that file — pushing stays with the person (Einstellungen › Teilen)
 *   check(root, def)           repo, access, file here/committed/there, the agent's secrets there or missing
 *   start(root, id, opts)      a run: workflow_dispatch / Pipelines API; its folder here (lauf.remote.place)
 *   sync(root)                 open runs; at the end the artifact "trinity-run" → agent-runner-remote.finish
 *                              (playbook, memory, delivery, branch from diff.patch); runs of a schedule found too
 *   transfer(root, place, n)   a secret's value to the place on the person's click: Azure into the variable group,
 *                              GitHub by the GitHub CLI (it seals the value with the repo's key)
 *
 * The access to a place is a secret (runsOn.access, default GH_TOKEN / AZDO_TOKEN) — its value only here, never in
 * a file or the AI. The AI on GitHub: the Team-Topf by OIDC (runsOn.pool; lib/runners.js /ci/ki on the server) or
 * the agent's own key. Everything swappable in config.json "agentCloud".
 */

const PLACES = ['github', 'azure'];
const DEFAULTS = {
  github: { api: 'https://api.github.com', workflow: 'trinity-agents.yml', runsOn: 'ubuntu-latest', access: 'GH_TOKEN', seal: 'api' },
  azure: { api: 'https://dev.azure.com', pipeline: 'azure-pipelines.trinity.yml', name: 'trinity-agents', runsOn: 'ubuntu-latest', access: 'AZDO_TOKEN', group: '' },
  engine: '', audience: 'trinity-plattform',
  packages: { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' },
};
const TEMPLATES = path.join(__dirname, '..', '..', 'setup', 'agent-cloud');
const enc = encodeURIComponent;
const slash = p => String(p).split(path.sep).join('/');

function config(root) {
  let own = {};
  try { own = JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).agentCloud || {}; } catch { /* defaults */ }
  return { ...DEFAULTS, ...own, github: { ...DEFAULTS.github, ...(own.github || {}) }, azure: { ...DEFAULTS.azure, ...(own.azure || {}) }, packages: { ...DEFAULTS.packages, ...(own.packages || {}) } };
}

const git = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const tryGit = (cwd, args) => { try { return git(cwd, args); } catch { return ''; } };
const topOf = root => tryGit(root, ['rev-parse', '--show-toplevel']);

/** The repo of a place, from origin as written in the config. */
function repoOf(root, place) {
  const url = tryGit(root, ['config', '--get', 'remote.origin.url']);
  const branch = (tryGit(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '')) || tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'main';
  let m;
  if (place === 'github' && (m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url))) return { place, owner: m[1], name: m[2], full: `${m[1]}/${m[2]}`, branch, url };
  if (place === 'azure') {
    const d = s => decodeURIComponent(s);
    if ((m = /dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+?)(?:\.git)?\/?$/i.exec(url))) return { place, org: d(m[1]), project: d(m[2]), repo: d(m[3]), full: `${d(m[1])}/${d(m[2])}`, branch, url };
    if ((m = /ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/([^/]+?)\/?$/i.exec(url))) return { place, org: d(m[1]), project: d(m[2]), repo: d(m[3]), full: `${d(m[1])}/${d(m[2])}`, branch, url };
    if ((m = /([^./@]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/]+?)\/?$/i.exec(url))) return { place, org: d(m[1]), project: d(m[2]), repo: d(m[3]), full: `${d(m[1])}/${d(m[2])}`, branch, url };
  }
  return null;
}

/** Where the run finds Trinity's engine: "repo:<path>" when it is in the project's repo, else "<git url>@<commit>". */
function engineOf(root, c = config(root)) {
  if (c.engine) return c.engine;
  const app = path.resolve(__dirname, '..', '..');
  const top = topOf(root);
  if (top) {
    const rel = slash(path.relative(top, app));
    if (!rel.startsWith('..') && tryGit(top, ['ls-files', '--', rel + '/engine/agent-cloud-job.js'])) return 'repo:' + rel;
  }
  const own = topOf(app);
  const url = own ? tryGit(own, ['config', '--get', 'remote.origin.url']) : '';
  const ref = own ? tryGit(own, ['rev-parse', 'HEAD']) : '';
  if (!/^https:\/\//.test(url) || !ref) return '';
  const sub = slash(path.relative(own, app));
  return sub === 'trinity-app' ? `${url}@${ref}` : '';
}

/** Secrets this place may use (Memory › Secrets, „Darf genutzt werden von“). */
function allowed(root, place) {
  try { return require('./secrets').list(root).filter(s => (s.allow || []).includes(place)).map(s => s.name); } catch { return []; }
}

/** schedule "daily 08:00" (local) → cron in UTC; null when it has none. */
function cronOf(spec, offsetMin = new Date().getTimezoneOffset()) {
  let m;
  const at = (h, min) => { const t = ((h * 60 + min + offsetMin) % 1440 + 1440) % 1440; return [t % 60, Math.floor(t / 60)]; };
  if ((m = /^(daily|weekdays)\s+(\d{1,2}):(\d{2})$/.exec(String(spec).trim()))) { const [mi, h] = at(+m[2], +m[3]); return `${mi} ${h} * * ${m[1] === 'weekdays' ? '1-5' : '*'}`; }
  if ((m = /^every\s+(\d{1,5})$/.exec(String(spec).trim()))) { const n = +m[1]; if (n >= 5 && n < 60 && 60 % n === 0) return `*/${n} * * * *`; if (n >= 60 && n % 60 === 0 && n <= 1440) return `0 */${n / 60} * * *`; }
  return null;
}

/** The workflow / pipeline file for a place. → { rel, file, text, schedules, secrets, engine } */
function workflow(root, place, c = config(root)) {
  const top = topOf(root) || root;
  const rel = place === 'github' ? `.github/workflows/${c.github.workflow}` : c.azure.pipeline;
  const tpl = fs.readFileSync(path.join(c.templates || TEMPLATES, place === 'github' ? 'trinity-agents.yml' : 'azure-pipelines.trinity.yml'), 'utf8').replace(/\r\n/g, '\n');
  const rootInRepo = slash(path.relative(top, path.resolve(root)));
  const map = {};
  for (const d of A.list(root).filter(x => x.runsOn && x.runsOn.where === place && x.on !== false)) {
    for (const t of d.triggers.filter(x => x.kind === 'schedule')) {
      const cron = cronOf(t.spec);
      if (cron && !map[cron]) map[cron] = { agent: d.id, root: rootInRepo };
    }
  }
  const secrets = allowed(root, place);
  const engine = engineOf(root, c);
  const crons = Object.entries(map);
  const schedule = place === 'github'
    ? (crons.length ? '  # times in UTC\n  schedule:\n' + crons.map(([cr]) => `    - cron: '${cr}'`).join('\n') + '\n' : '')
    : (crons.length ? 'schedules:\n' + crons.map(([cr, x]) => `  - cron: '${cr}'\n    displayName: ${x.agent}\n    branches:\n      include:\n        - ${repoOf(root, 'azure')?.branch || 'main'}\n    always: true`).join('\n') + '\n' : '');
  const group = c.azure.group || `trinity-${(repoOf(root, 'azure') || {}).repo || path.basename(top)}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  const env = place === 'github' ? secrets.map(n => `          ${n}: \${{ secrets.${n} }}`).join('\n') : secrets.map(n => `      ${n}: $(${n})`).join('\n');
  const text = tpl.split('{{ENGINE}}').join(engine)
    .split('{{SCHEDULE}}').join(schedule)
    .split('{{SCHEDULES_JSON}}').join(JSON.stringify(map).replace(/'/g, "''"))
    .split('{{AUDIENCE}}').join(c.audience)
    .split('{{RUNS_ON}}').join(place === 'github' ? c.github.runsOn : c.azure.runsOn)
    .split('{{VARIABLES}}').join(secrets.length ? `variables:\n  - group: ${group}\n` : '')
    .split('{{SECRETS_ENV}}\n').join(env ? env + '\n' : '');
  return { rel, file: path.join(top, rel), top, text, schedules: map, secrets, engine, group };
}

/** Writes the file and commits only it (the person pushes). */
function setup(root, place) {
  if (!PLACES.includes(place)) return { ok: false, error: 'place' };
  const w = workflow(root, place);
  if (!w.engine) return { ok: false, error: 'engine' };
  let before = null; try { before = fs.readFileSync(w.file, 'utf8').replace(/\r\n/g, '\n'); } catch { /* new */ }
  if (before === w.text && !tryGit(w.top, ['status', '--porcelain', '--', w.rel])) return { ok: true, file: w.rel, unchanged: true };
  fs.mkdirSync(path.dirname(w.file), { recursive: true });
  fs.writeFileSync(w.file, w.text);
  try {
    git(w.top, ['add', '--', w.rel]);
    git(w.top, ['commit', '-q', '-m', place === 'github' ? 'Trinity: Agent-Läufe auf GitHub Actions' : 'Trinity: Agent-Läufe auf Azure Pipelines', '-m', 'Geschrieben von Trinity (Agent › Läuft auf). Pushen über Einstellungen › Teilen.', '--', w.rel]);
    return { ok: true, file: w.rel, commit: tryGit(w.top, ['rev-parse', '--short', 'HEAD']) };
  } catch (e) { return { ok: false, error: 'commit', detail: String(e.stderr || e.message || e).trim().slice(0, 200), file: w.rel }; }
}

// ── the places' APIs ──

async function tokenOf(root, place, def) {
  const name = (def && def.runsOn && def.runsOn.access) || config(root)[place].access;
  let v = '';
  try { v = (await require('./secrets').values(root, [name]))[name] || ''; } catch { /* none */ }
  if (!v && place === 'github') { try { v = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* no CLI */ } }
  return { name, value: v };
}

async function api(root, place, tok, method, url, body) {
  const c = config(root)[place];
  const headers = place === 'github'
    ? { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'trinity-workbench' }
    : { Authorization: 'Basic ' + Buffer.from(':' + tok).toString('base64'), Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  let res;
  try { res = await fetch(/^https?:/.test(url) ? url : c.api + url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) }); }
  catch { return { status: 0, ok: false, data: null }; }
  const buf = Buffer.from(await res.arrayBuffer());
  let data = null;
  if (/json/.test(res.headers.get('content-type') || '')) { try { data = JSON.parse(buf.toString('utf8')); } catch { /* plain */ } }
  return { status: res.status, ok: res.ok, data, buf, location: res.headers.get('location') };
}
const AZ = 'api-version=7.1';
const azBase = r => `/${enc(r.org)}/${enc(r.project)}`;

/** Names of the secrets there (GitHub repo secrets · Azure variable group). null: not readable. */
async function secretsThere(root, place, r, tok) {
  if (place === 'github') {
    const x = await api(root, place, tok, 'GET', `/repos/${r.full}/actions/secrets?per_page=100`);
    return x.ok ? (x.data.secrets || []).map(s => s.name) : null;
  }
  const g = await groupOf(root, r, tok);
  return g === undefined ? null : g ? Object.keys(g.variables || {}) : [];
}
async function groupOf(root, r, tok) {
  const name = workflow(root, 'azure').group;
  const x = await api(root, 'azure', tok, 'GET', `${azBase(r)}/_apis/distributedtask/variablegroups?groupName=${enc(name)}&${AZ}`);
  if (!x.ok) return undefined;
  return (x.data.value || [])[0] || null;
}

/** Everything the module of the place shows. */
async function check(root, def, place = def && def.runsOn && def.runsOn.where) {
  const out = { place, repo: null, access: '', accessSet: false, engine: '', file: '', local: false, current: false, committed: false, remote: null,
    keys: [], there: null, missing: [], notAllowed: [], pool: !!(def && def.runsOn && def.runsOn.pool), problems: [] };
  if (!PLACES.includes(place)) { out.problems.push('place'); return out; }
  const r = repoOf(root, place);
  out.repo = r ? { full: r.full, branch: r.branch, ...(place === 'azure' ? { repo: r.repo } : {}) } : null;
  if (!r) out.problems.push('repo');
  const w = workflow(root, place);
  out.file = w.rel; out.engine = w.engine; out.group = place === 'azure' ? w.group : '';
  if (!w.engine) out.problems.push('engine');
  let now = null; try { now = fs.readFileSync(w.file, 'utf8').replace(/\r\n/g, '\n'); } catch { /* none */ }
  out.local = now !== null; out.current = now === w.text;
  out.committed = out.local && !!tryGit(w.top, ['ls-files', '--', w.rel]) && !tryGit(w.top, ['status', '--porcelain', '--', w.rel]);
  if (!out.current) out.problems.push('workflow');
  const t = await tokenOf(root, place, def);
  out.access = t.name; out.accessSet = !!t.value;
  // where the access lies: the webhook needs it in the team vault (the internal starts the run with it)
  try { const s = require('./secrets').read(root, t.name); out.accessVault = s ? s.vault : t.value ? 'rechner' : ''; } catch { out.accessVault = ''; }
  out.webhook = !!(def && def.triggers && def.triggers.some(x => x.kind === 'webhook'));
  if (out.webhook && out.accessVault !== 'team') out.problems.push('access-not-team');
  if (!t.value) out.problems.push('access');
  const ok = allowed(root, place);
  out.keys = (def && def.keys) || [];
  out.notAllowed = out.keys.filter(k => !ok.includes(k));
  if (out.notAllowed.length) out.problems.push('not-allowed');
  if (r && t.value) {
    const f = place === 'github'
      ? await api(root, place, t.value, 'GET', `/repos/${r.full}/contents/${w.rel.split('/').map(enc).join('/')}?ref=${enc(r.branch)}`)
      : await api(root, place, t.value, 'GET', `${azBase(r)}/_apis/git/repositories/${enc(r.repo)}/items?path=${enc('/' + w.rel)}&versionDescriptor.version=${enc(r.branch)}&${AZ}`);
    out.remote = f.status === 200 ? true : f.status === 404 ? false : null;
    if (out.remote === false) out.problems.push('pushed');
    if (f.status === 401 || f.status === 403) out.problems.push('access-denied');
    out.there = await secretsThere(root, place, r, t.value);
    if (out.there) { out.missing = out.keys.filter(k => ok.includes(k) && !out.there.includes(k)); if (out.missing.length) out.problems.push('secrets'); }
  }
  if (place === 'github' && out.pool) {
    const c = require('./platform').connection(root);
    if (!(c.url && c.person)) out.problems.push('not-connected');
  }
  if (place === 'azure' && out.pool) out.problems.push('pool-azure');
  return out;
}

// ── runs ──

const cacheFile = root => path.join(root, '.cache', 'agent-cloud.json');
const readCache = root => ({ runs: {}, listed: {}, ...(A.readJson(cacheFile(root)) || {}) });
function writeCache(root, c) { fs.mkdirSync(path.dirname(cacheFile(root)), { recursive: true }); fs.writeFileSync(cacheFile(root), JSON.stringify(c, null, 2)); }
const NAMES = { github: 'GitHub Actions', azure: 'Azure Pipelines' };

/** The run's folder here (like a run on a Runner: lauf.remote; the workbench's sweep leaves it alone). */
function localRun(root, def, place, remote, { trigger, test, by, at }) {
  const now = new Date(at || Date.now());
  const stampOf = require('./agent-run-start').stampOf;
  let run = stampOf(now);
  if (fs.existsSync(A.runDirOf(root, def.id, run))) run += '-' + String(now.getSeconds()).padStart(2, '0');
  const dir = A.runDirOf(root, def.id, run);
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  fs.mkdirSync(A.approvalsDir(root, dir), { recursive: true });
  const lauf = { agent: def.agent, ai: def.ai, model: def.model, trigger: test ? 'test' : trigger || 'manual', test: !!test, event: '', by: String(by || ''),
    deliver: def.deliver, artifactsWanted: def.artifacts.map(a => ({ name: a.name, kind: a.kind, required: a.required, format: a.format })),
    start: now.toISOString(), end: '', status: 'queued', reason: '', branch: '', base: '', tokens: { in: 0, out: 0 }, usd: null, minutes: 0,
    limits: { minutes: def.minutes, usd: def.usd }, loop: { warned: false, stopped: false }, files: 0, diff: null, notes: [],
    remote: { id: remote.id, place, url: remote.url || '', target: { place }, ranOn: NAMES[place] } };
  fs.writeFileSync(path.join(dir, F.names.run), JSON.stringify(lauf, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'def.json'), JSON.stringify(def, null, 2));
  return { run, dir };
}

/**
 * Registers an agent of GitHub/Azure on the internal: its Team-Topf (/ci/ki) and its webhook (1.56: the internal starts the
 * run there with the access from the team vault). The webhook's address goes where the page finds it (as for a Runner).
 */
async function register(root, def) {
  const plat = require('./platform');
  const conn = plat.connection(root);
  if (!(conn.url && conn.person)) return { ok: false, error: 'not-connected' };
  const remote = require('./agent-runner-remote');
  const p = remote.payload(root, { ...def, runsOn: { ...def.runsOn, group: '', runner: '' } });
  const place = def.runsOn.where, r0 = repoOf(root, place), c = config(root);
  const hook = def.triggers.some(t => t.kind === 'webhook');
  const cloud = r0 ? { repo: r0.full, org: r0.org || '', azProject: r0.project || '', branch: r0.branch, workflow: place === 'github' ? c.github.workflow : c.azure.name,
    access: def.runsOn.access || c[place].access, engine: engineOf(root, c), package: c.packages[def.ai] || '', ki: place === 'github' && def.runsOn.pool ? 'pool' : '',
    platform: plat.connection(root).url, project: remote.projectOf(root) } : null;
  const r = await plat.callAs(root, 'PUT', `/projects/${enc(remote.projectOf(root))}/runner-agents/${enc(def.id)}`, { ...p, place, pool: def.runsOn.pool || '', schedules: [], webhook: hook ? (remote.webhookOf(root, def.id) ? true : 'new') : false, ...(cloud ? { cloud } : {}) });
  if (r.status !== 200) return { ok: false, error: 'server', status: r.status };
  // a new key comes back once; without a webhook the address here goes
  if (r.body && r.body.webhookUrl) remote.keepWebhook(root, def.id, r.body.webhookUrl);
  else if (!hook) remote.keepWebhook(root, def.id, '');
  return { ok: true, webhookUrl: remote.webhookOf(root, def.id) };
}

/** A run now: dispatch on the place, the folder here. */
async function start(root, id, { trigger = 'manual', test = false, by = '', event = null } = {}) {
  const def = A.read(root, id);
  if (!def) return { ok: false, error: 'missing' };
  const place = def.runsOn.where;
  if (!PLACES.includes(place)) return { ok: false, error: 'place' };
  const c = config(root);
  const r = repoOf(root, place);
  if (!r) return { ok: false, error: 'repo' };
  const t = await tokenOf(root, place, def);
  if (!t.value) return { ok: false, error: 'access-missing', name: t.name };
  const engine = engineOf(root, c);
  if (!engine) return { ok: false, error: 'engine' };
  const pkg = c.packages[def.ai];
  if (!pkg) return { ok: false, error: 'program', ai: def.ai };
  const remote = require('./agent-runner-remote');
  let ki = '', platform = '', project = '';
  if (place === 'github' && def.runsOn.pool) {
    const g = await register(root, def);
    if (!g.ok) return { ok: false, error: g.error };
    ki = 'pool'; platform = require('./platform').connection(root).url; project = remote.projectOf(root);
  }
  const payload = Buffer.from(JSON.stringify({ ...def, file: undefined, root: remote.rootInRepo(root) })).toString('base64');
  const kind = ['source', 'event', 'message'].includes(trigger) ? trigger : 'manual';
  const input = event && event.vars ? JSON.stringify(event.vars) : '';
  const t0 = Date.now();
  let started = null;
  if (place === 'github') {
    const inputs = { agent: id, def: payload, trigger: kind, test: String(!!test), input, ki, platform, project, engine, package: pkg };
    const d = await api(root, place, t.value, 'POST', `/repos/${r.full}/actions/workflows/${enc(c.github.workflow)}/dispatches`, { ref: r.branch, inputs, return_run_details: true });
    if (!d.ok) return { ok: false, error: d.status === 404 ? 'workflow-missing' : d.status === 401 || d.status === 403 ? 'access-denied' : 'dispatch', status: d.status };
    if (d.data && d.data.workflow_run_id) started = { id: String(d.data.workflow_run_id), url: d.data.html_url || '' };
    for (let i = 0; !started && i < 5; i++) {
      await new Promise(res => setTimeout(res, 1500));
      const l = await api(root, place, t.value, 'GET', `/repos/${r.full}/actions/workflows/${enc(c.github.workflow)}/runs?event=workflow_dispatch&per_page=5`);
      const hit = l.ok && (l.data.workflow_runs || []).find(x => Date.parse(x.created_at) >= t0 - 10000);
      if (hit) started = { id: String(hit.id), url: hit.html_url };
    }
    if (!started) return { ok: false, error: 'dispatch' };
  } else {
    const pid = await pipelineOf(root, r, t.value, { create: true });
    if (!pid.ok) return pid;
    const d = await api(root, place, t.value, 'POST', `${azBase(r)}/_apis/pipelines/${pid.id}/runs?${AZ}`,
      { templateParameters: { agent: id, def: payload, trigger: kind, test: String(!!test), input: input || ' ', engine, package: pkg }, resources: { repositories: { self: { refName: 'refs/heads/' + r.branch } } } });
    if (!d.ok) return { ok: false, error: d.status === 401 || d.status === 403 ? 'access-denied' : 'dispatch', status: d.status };
    started = { id: String(d.data.id), url: (d.data._links && d.data._links.web && d.data._links.web.href) || '', pipeline: pid.id };
  }
  const { run } = localRun(root, def, place, started, { trigger, test, by, at: t0 });
  const cache = readCache(root);
  cache.runs[place + ':' + started.id] = { place, rid: started.id, pipeline: started.pipeline || null, id, run, done: false };
  writeCache(root, cache);
  return { ok: true, id, run, remote: started.id, url: started.url };
}

/** The Azure pipeline of the file (created once, after the file is pushed). */
async function pipelineOf(root, r, tok, { create = false } = {}) {
  const c = config(root).azure;
  const l = await api(root, 'azure', tok, 'GET', `${azBase(r)}/_apis/pipelines?${AZ}&$top=200`);
  if (!l.ok) return { ok: false, error: l.status === 401 || l.status === 403 ? 'access-denied' : 'pipeline', status: l.status };
  const hit = (l.data.value || []).find(p => p.name === c.name);
  if (hit) return { ok: true, id: hit.id };
  if (!create) return { ok: false, error: 'pipeline-missing' };
  const rep = await api(root, 'azure', tok, 'GET', `${azBase(r)}/_apis/git/repositories/${enc(r.repo)}?${AZ}`);
  if (!rep.ok) return { ok: false, error: 'repo' };
  const p = await api(root, 'azure', tok, 'POST', `${azBase(r)}/_apis/pipelines?${AZ}`,
    { name: c.name, folder: '\\', configuration: { type: 'yaml', path: '/' + c.pipeline, repository: { id: rep.data.id, type: 'azureReposGit' } } });
  return p.ok ? { ok: true, id: p.data.id, created: true } : { ok: false, error: 'pushed', status: p.status };
}

/** The artifact "trinity-run" of a finished run → { name → Buffer } or null. */
async function artifactOf(root, place, r, tok, m) {
  let zip = null;
  if (place === 'github') {
    const l = await api(root, place, tok, 'GET', `/repos/${r.full}/actions/runs/${m.rid}/artifacts?name=trinity-run`);
    const a = l.ok && (l.data.artifacts || []).find(x => x.name === 'trinity-run' && !x.expired);
    if (!a) return null;
    const z = await api(root, place, tok, 'GET', a.archive_download_url);
    zip = z.ok ? z.buf : null;
  } else {
    const l = await api(root, place, tok, 'GET', `${azBase(r)}/_apis/build/builds/${m.rid}/artifacts?artifactName=trinity-run&${AZ}`);
    const url = l.ok && l.data && l.data.resource && l.data.resource.downloadUrl;
    if (!url) return null;
    const z = await api(root, place, tok, 'GET', url);
    zip = z.ok ? z.buf : null;
  }
  if (!zip) return null;
  const files = {};
  for (const e of require('./unzip').entries(zip)) files[e.name.split('/').pop()] = e.data;
  return files;
}

const DONE = { success: 'done', succeeded: 'done', failure: 'failed', failed: 'failed', cancelled: 'stopped', canceled: 'stopped', timed_out: 'failed', partiallySucceeded: 'incomplete' };

/** Follows the open runs; at the end the artifact into the folder. Runs of a schedule (no folder yet) too. → changed */
async function sync(root, { listEveryMs = 5 * 60000 } = {}) {
  const cache = readCache(root);
  const changed = [];
  const places = PLACES.filter(p => A.list(root).some(d => d.runsOn && d.runsOn.where === p) || Object.values(cache.runs).some(m => m.place === p && !m.done));
  for (const place of places) {
    const r = repoOf(root, place);
    if (!r) continue;
    const tok = (await tokenOf(root, place, null)).value;
    if (!tok) continue;
    // a schedule started runs there: learn them (the agent comes with the artifact)
    if (Date.now() - Date.parse(cache.listed[place] || 0) > listEveryMs) {
      const since = cache.listed[place] || new Date(Date.now() - 86400000).toISOString();
      if (place === 'github') {
        // runs of a schedule, and runs others started there (a webhook through the internal, a colleague's workbench)
        const l = await api(root, place, tok, 'GET', `/repos/${r.full}/actions/workflows/${enc(config(root).github.workflow)}/runs?per_page=30&created=${enc('>=' + since)}`);
        for (const x of (l.ok && l.data.workflow_runs) || []) if (!cache.runs[place + ':' + x.id]) cache.runs[place + ':' + x.id] = { place, rid: String(x.id), id: '', run: '', done: false, schedule: x.event === 'schedule', at: x.created_at };
      } else {
        const pid = await pipelineOf(root, r, tok);
        if (pid.ok) {
          const l = await api(root, place, tok, 'GET', `${azBase(r)}/_apis/build/builds?definitions=${pid.id}&minTime=${enc(since)}&${AZ}`);
          for (const x of (l.ok && l.data.value) || []) if (!cache.runs[place + ':' + x.id]) cache.runs[place + ':' + x.id] = { place, rid: String(x.id), pipeline: pid.id, id: '', run: '', done: false, schedule: x.reason === 'schedule', at: x.queueTime };
        }
      }
      cache.listed[place] = new Date().toISOString();
    }
    for (const m of Object.values(cache.runs).filter(x => x.place === place && !x.done)) {
      let state = '', result = '', ended = '';
      if (place === 'github') {
        const x = await api(root, place, tok, 'GET', `/repos/${r.full}/actions/runs/${m.rid}`);
        if (x.status === 404) { m.done = true; continue; }
        if (!x.ok) continue;
        state = x.data.status === 'completed' ? 'completed' : x.data.status === 'in_progress' ? 'running' : 'queued';
        result = x.data.conclusion || ''; ended = x.data.updated_at;
      } else {
        const x = await api(root, place, tok, 'GET', `${azBase(r)}/_apis/build/builds/${m.rid}?${AZ}`);
        if (x.status === 404) { m.done = true; continue; }
        if (!x.ok) continue;
        state = x.data.status === 'completed' ? 'completed' : x.data.status === 'inProgress' ? 'running' : 'queued';
        result = x.data.result || ''; ended = x.data.finishTime;
      }
      if (state !== 'completed') {
        if (m.run) {
          const dir = A.runDirOf(root, m.id, m.run), f = path.join(dir, F.names.run), lauf = A.readJson(f);
          if (lauf && lauf.status !== state) { lauf.status = state; fs.writeFileSync(f, JSON.stringify(lauf, null, 2) + '\n'); changed.push({ id: m.id, run: m.run }); }
        }
        continue;
      }
      const files = await artifactOf(root, place, r, tok, m).catch(() => null);
      let st = {};
      try { st = files && files['status.json'] ? JSON.parse(files['status.json'].toString('utf8')) : {}; } catch { /* none */ }
      if (!m.run) {
        const def = st.agent && A.read(root, st.agent);
        if (!def) { m.done = true; continue; }
        const lr = localRun(root, def, place, { id: m.rid, url: '' }, { trigger: m.schedule ? 'schedule' : st.trigger === 'webhook' ? 'source' : 'manual', by: NAMES[place], at: m.at });
        if (!m.schedule && st.trigger === 'webhook') { const f = path.join(A.runDirOf(root, def.id, lr.run), F.names.run), l = A.readJson(f); if (l) { l.trigger = 'webhook'; fs.writeFileSync(f, JSON.stringify(l, null, 2) + '\n'); } }
        m.id = def.id; m.run = lr.run;
      }
      const dir = A.runDirOf(root, m.id, m.run);
      const lauf = A.readJson(path.join(dir, F.names.run));
      if (!lauf) { m.done = true; continue; }
      const status = st.status || DONE[result] || 'failed';
      const run = { id: m.place + ':' + m.rid, cloud: true, status, ranOn: NAMES[place], finished: ended || new Date().toISOString(), summary: st.summary || (files ? '' : 'artifact-missing'),
        ...(st.cost !== undefined ? { cost: st.cost } : {}), files: files ? Object.keys(files).filter(n => n !== 'status.json').map(name => ({ name })) : [] };
      await require('./agent-runner-remote').finish(root, { id: m.id, run: m.run }, dir, lauf, run, async name => (files && files[name]) || null);
      m.done = true;
      changed.push({ id: m.id, run: m.run });
    }
  }
  writeCache(root, cache);
  return changed;
}

/** Stop a run there. */
async function stop(root, id, run) {
  const lauf = A.readJson(path.join(A.runDirOf(root, id, run), F.names.run));
  if (!lauf || !lauf.remote || !PLACES.includes(lauf.remote.place)) return { ok: false, error: 'missing' };
  const place = lauf.remote.place, r = repoOf(root, place), tok = (await tokenOf(root, place, null)).value;
  if (!r || !tok) return { ok: false, error: 'access-missing' };
  const x = place === 'github'
    ? await api(root, place, tok, 'POST', `/repos/${r.full}/actions/runs/${lauf.remote.id}/cancel`)
    : await api(root, place, tok, 'PATCH', `${azBase(r)}/_apis/build/builds/${lauf.remote.id}?${AZ}`, { status: 'cancelling' });
  return x.ok ? { ok: true } : { ok: false, error: 'stop', status: x.status };
}

// ── GitHub / Azure Repos as storage: the run's branch as a pull request, on the person's click ──

/**
 * Pushes only the run's branch (agent/<agent>/<run>) and opens a pull request as a draft — GitHub or Azure Repos,
 * from origin. Called only from the run's page (a person's „ja“); never by the AI, never by itself.
 */
async function pullRequest(root, id, run) {
  const dir = A.runDirOf(root, id, run);
  const f = path.join(dir, F.names.run);
  const lauf = A.readJson(f);
  if (!lauf || !lauf.branch) return { ok: false, error: 'no-branch' };
  if (lauf.pr && lauf.pr.url) return { ok: true, url: lauf.pr.url, already: true };
  const place = repoOf(root, 'github') ? 'github' : repoOf(root, 'azure') ? 'azure' : '';
  if (!place) return { ok: false, error: 'repo' };
  const r = repoOf(root, place);
  const def = A.read(root, id);
  const t = await tokenOf(root, place, def && def.runsOn && def.runsOn.where === place ? def : null);
  if (!t.value) return { ok: false, error: 'access-missing', name: t.name };
  try { git(root, ['push', '--quiet', 'origin', `refs/heads/${lauf.branch}:refs/heads/${lauf.branch}`]); }
  catch (e) { return { ok: false, error: 'push', detail: String(e.stderr || e.message || e).trim().slice(0, 200) }; }
  let report = '';
  try { report = fs.readFileSync(F.readPath(dir, F.names.report), 'utf8'); } catch { /* none */ }
  const title = (A.reportHead(report).title || `agent ${id}: Lauf ${run}`).slice(0, 200);
  let url = '';
  if (place === 'github') {
    const x = await api(root, place, t.value, 'POST', `/repos/${r.full}/pulls`, { title, head: lauf.branch, base: r.branch, body: report.slice(0, 60000), draft: true });
    if (!x.ok) return { ok: false, error: x.status === 401 || x.status === 403 ? 'access-denied' : 'pr', status: x.status };
    url = x.data.html_url;
  } else {
    const x = await api(root, place, t.value, 'POST', `${azBase(r)}/_apis/git/repositories/${enc(r.repo)}/pullrequests?${AZ}`,
      { sourceRefName: 'refs/heads/' + lauf.branch, targetRefName: 'refs/heads/' + r.branch, title, description: report.slice(0, 4000), isDraft: true });
    if (!x.ok) return { ok: false, error: x.status === 401 || x.status === 403 ? 'access-denied' : 'pr', status: x.status };
    url = `${config(root).azure.api}${azBase(r)}/_git/${enc(r.repo)}/pullrequest/${x.data.pullRequestId}`;
  }
  lauf.pr = { url, place, at: new Date().toISOString() };
  fs.writeFileSync(f, JSON.stringify(lauf, null, 2) + '\n');
  return { ok: true, url };
}

// ── a secret's value to the place, on the person's click ──

async function transfer(root, place, name, { sealer = null } = {}) {
  if (!PLACES.includes(place)) return { ok: false, error: 'place' };
  const S = require('./secrets');
  const s = S.read(root, name);
  if (!s) return { ok: false, error: 'secret-missing' };
  if (!(s.allow || []).includes(place)) return { ok: false, error: 'not-allowed' };
  const value = (await S.values(root, [name]))[name];
  if (!value) return { ok: false, error: 'value-missing' };
  const r = repoOf(root, place);
  if (!r) return { ok: false, error: 'repo' };
  const t = await tokenOf(root, place, null);
  if (!t.value) return { ok: false, error: 'access-missing', name: t.name };
  if (place === 'github') {
    // sealed with the repo's public key (crypto_box_seal): here, through the API (seal: api, the default; tweetnacl and
    // lib/sealed-box.js) — or by the GitHub CLI (seal: gh or a path to it), or a sealer given
    if (sealer) { const x = await sealer({ repo: r.full, name, value, token: t.value }); return x && x.ok ? { ok: true } : { ok: false, error: 'seal' }; }
    const cmd = config(root).github.seal;
    if (cmd === 'api') {
      const k = await api(root, place, t.value, 'GET', `/repos/${r.full}/actions/secrets/public-key`);
      if (!k.ok || !k.data || !k.data.key) return { ok: false, error: k.status === 401 || k.status === 403 || k.status === 404 ? 'access-denied' : 'seal', status: k.status };
      let sealed;
      try { sealed = require('./sealed-box').seal(Buffer.from(String(value), 'utf8'), Buffer.from(k.data.key, 'base64')).toString('base64'); }
      catch { return { ok: false, error: 'seal' }; }
      const put = await api(root, place, t.value, 'PUT', `/repos/${r.full}/actions/secrets/${encodeURIComponent(name)}`, { encrypted_value: sealed, key_id: k.data.key_id });
      return put.ok ? { ok: true } : { ok: false, error: put.status === 401 || put.status === 403 ? 'access-denied' : 'transfer', status: put.status };
    }
    try {
      execFileSync(cmd, ['secret', 'set', name, '--repo', r.full], { input: value, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, GH_TOKEN: t.value } });
      return { ok: true };
    } catch (e) { return { ok: false, error: e.code === 'ENOENT' ? 'gh-missing' : 'seal', detail: String(e.stderr || '').trim().slice(0, 200) }; }
  }
  const g = await groupOf(root, r, t.value);
  if (g === undefined) return { ok: false, error: 'access-denied' };
  const gname = workflow(root, 'azure').group;
  const vars = { ...((g && g.variables) || {}), [name]: { value, isSecret: true } };
  const body = { name: gname, type: 'Vsts', description: 'Trinity: Secrets für die Agent-Läufe (Memory › Secrets)', variables: vars,
    variableGroupProjectReferences: (g && g.variableGroupProjectReferences) || [{ name: gname, projectReference: { name: r.project } }] };
  const x = g
    ? await api(root, place, t.value, 'PUT', `/${enc(r.org)}/_apis/distributedtask/variablegroups/${g.id}?${AZ}`, body)
    : await api(root, place, t.value, 'POST', `/${enc(r.org)}/_apis/distributedtask/variablegroups?${AZ}`, body);
  return x.ok ? { ok: true, group: gname } : { ok: false, error: x.status === 401 || x.status === 403 ? 'access-denied' : 'transfer', status: x.status };
}

module.exports = { PLACES, DEFAULTS, config, repoOf, engineOf, allowed, cronOf, workflow, setup, check, start, sync, stop, transfer, register, pullRequest };
