'use strict';
/**
 * pipeline-runs.js — the last run of each pipeline file, for the Pipeline-Baukasten ("Letzter Lauf",
 * design entwicklung/design/seiten-pipeline.html). Read only.
 *
 * Where from: the project's git remote decides, nothing a block sends. Azure DevOps (dev.azure.com,
 * *.visualstudio.com): the build definition whose YAML file is this file, its newest build, the build's
 * timeline (stages, jobs). GitHub: the workflow of this file, its newest run, the run's jobs.
 * Access: AZURE_DEVOPS_TOKEN / GH_TOKEN from the .env, else (Azure) the login git already has for
 * dev.azure.com (git credential). The token never leaves this process: a block gets names, results and times.
 * Answers are kept 60 s so opening the page again does not ask the server again.
 */
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const sources = require('./sources');

const KEEP = 60000;
const cache = new Map();   // root → { at, value }
const asking = new Map();  // root → the request under way: a second call waits for it

/** The first remote that is Azure DevOps or GitHub: { kind, org, project, repo } / { kind, owner, repo } (no user, no token). */
function remoteOf(dir) {
  let urls = [];
  try { urls = execFileSync('git', ['remote', '-v'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n').map(l => l.split(/\s+/)[1]).filter(Boolean); } catch { return null; }
  for (const raw of urls) {
    const u = raw.replace(/^[a-z]+:\/\/[^@/]*@/i, m => m.replace(/\/\/[^@/]*@/, '//'));   // drop user:token@
    let m = /dev\.azure\.com[/:](?:v3\/)?([^/]+)\/([^/]+)\/(?:_git\/)?([^/?#]+)/i.exec(u);
    if (m) return { kind: 'azure', base: 'https://dev.azure.com/' + m[1], org: decodeURIComponent(m[1]), project: decodeURIComponent(m[2]), repo: decodeURIComponent(m[3]).replace(/\.git$/, '') };
    m = /([^/.@:]+)\.visualstudio\.com[/:](?:v3\/[^/]+\/)?(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+)/i.exec(u);
    if (m) return { kind: 'azure', base: 'https://dev.azure.com/' + m[1], org: m[1], project: decodeURIComponent(m[2]), repo: decodeURIComponent(m[3]) };
    m = /github\.com[/:]([^/]+)\/([^/?#]+?)(?:\.git)?$/i.exec(u);
    if (m) return { kind: 'github', owner: m[1], repo: m[2] };
  }
  return null;
}

const stateOf = (result, status) => {
  const r = String(result || '').toLowerCase(), s = String(status || '').toLowerCase();
  if (/succeeded|success/.test(r) && !/partially/.test(r)) return 'ok';
  if (/partially|failed|failure|timed_out|startup_failure/.test(r)) return 'err';
  if (/cancel|skipped|neutral/.test(r)) return 'skip';
  if (/inprogress|in_progress|running/.test(s)) return 'go';
  if (/pending|queued|notstarted|waiting|requested/.test(s)) return 'wait';
  return r || s ? 'skip' : 'none';
};

async function azure(root, rem, files) {
  const token = sources.lookupEnvVariable(root, 'AZURE_DEVOPS_TOKEN');
  const auth = sources.sourceAuthHeader(root, { type: 'azure-devops', connect: {}, auth: token ? { mode: 'token', tokenVar: 'AZURE_DEVOPS_TOKEN' } : { mode: 'browser' } });
  // no access: Azure answers with its sign-in page instead of JSON
  if (!auth) return files.map(f => ({ path: f.path, provider: 'azure', error: 'kein-zugang' }));
  const base = rem.base + '/' + encodeURIComponent(rem.project) + '/_apis/build';
  let defs;
  try { defs = (await sources.httpRequest('GET', `${base}/definitions?includeAllProperties=true&api-version=7.0`, auth)).json.value || []; }
  catch (e) { if (/kein JSON|Anmeldung abgelehnt/.test(e.message)) return files.map(f => ({ path: f.path, provider: 'azure', error: 'kein-zugang' })); throw e; }
  const out = [];
  for (const f of files) {
    const want = '/' + f.path;
    const d = defs.find(x => x.process && x.process.yamlFilename && ('/' + String(x.process.yamlFilename).replace(/^\/+/, '')).endsWith(want)
      && (!x.repository || !x.repository.name || x.repository.name === rem.repo));
    if (!d) { out.push({ path: f.path, provider: 'azure', error: 'keine-pipeline' }); continue; }
    const b = ((await sources.httpRequest('GET', `${base}/builds?definitions=${d.id}&$top=1&queryOrder=queueTimeDescending&api-version=7.0`, auth)).json.value || [])[0];
    if (!b) { out.push({ path: f.path, provider: 'azure', pipeline: d.name, error: 'kein-lauf' }); continue; }
    const recs = (await sources.httpRequest('GET', `${base}/builds/${b.id}/timeline?api-version=7.0`, auth)).json.records || [];
    const byId = Object.fromEntries(recs.map(r => [r.id, r]));
    const stageOf = r => { for (let x = r; x; x = byId[x.parentId]) if (x.type === 'Stage') return x.identifier || x.name; return ''; };
    out.push({
      path: f.path, provider: 'azure', pipeline: d.name,
      run: { number: b.buildNumber, state: stateOf(b.result, b.status), branch: String(b.sourceBranch || '').replace(/^refs\/heads\//, ''), at: b.finishTime || b.startTime || b.queueTime, url: b._links && b._links.web && b._links.web.href },
      stages: recs.filter(r => r.type === 'Stage').map(r => ({ id: r.identifier || r.name, name: r.name, state: stateOf(r.result, r.state) })),
      jobs: recs.filter(r => r.type === 'Job').map(r => ({ id: r.identifier || '', name: r.name, stage: stageOf(r), state: stateOf(r.result, r.state) })),
    });
  }
  return out;
}

async function github(root, rem, files) {
  const token = sources.lookupEnvVariable(root, 'GH_TOKEN');
  const auth = token ? 'Bearer ' + token : '';
  const api = `https://api.github.com/repos/${encodeURIComponent(rem.owner)}/${encodeURIComponent(rem.repo)}/actions`;
  const out = [];
  for (const f of files) {
    if (!/^\.github\/workflows\//.test(f.path)) { out.push({ path: f.path, provider: 'github', error: 'keine-pipeline' }); continue; }
    const r = ((await sources.httpRequest('GET', `${api}/workflows/${encodeURIComponent(path.posix.basename(f.path))}/runs?per_page=1`, auth)).json.workflow_runs || [])[0];
    if (!r) { out.push({ path: f.path, provider: 'github', error: 'kein-lauf' }); continue; }
    const jobs = (await sources.httpRequest('GET', `${api}/runs/${r.id}/jobs?per_page=100`, auth)).json.jobs || [];
    out.push({
      path: f.path, provider: 'github', pipeline: r.name,
      run: { number: '#' + r.run_number, state: stateOf(r.conclusion, r.status), branch: r.head_branch, at: r.updated_at || r.created_at, url: r.html_url },
      stages: [], jobs: jobs.map(j => ({ id: '', name: j.name, stage: '', state: stateOf(j.conclusion, j.status) })),
    });
  }
  return out;
}

/** The last run of every pipeline file: a list like pipelines.list, with run, stages, jobs (or error). */
function runs(root, { fresh = false } = {}) {
  const hit = cache.get(root);
  if (!fresh && hit && Date.now() - hit.at < KEEP) return Promise.resolve(hit.value);
  if (!fresh && asking.has(root)) return asking.get(root);
  const p = ask(root).finally(() => asking.delete(root));
  asking.set(root, p);
  return p;
}

async function ask(root) {
  const pl = require('./pipelines');
  const host = (() => { try { return require('./paths').hostOf(root); } catch { return root; } })();
  const files = pl.list(root).slice(0, 10);
  const rem = remoteOf(host);
  let value;
  if (!rem) value = files.map(f => ({ path: f.path, provider: '', error: 'kein-remote' }));
  else {
    try { value = rem.kind === 'azure' ? await azure(root, rem, files) : await github(root, rem, files); }
    catch (e) { value = files.map(f => ({ path: f.path, provider: rem.kind, error: e.message })); }
  }
  cache.set(root, { at: Date.now(), value });
  return value;
}

module.exports = { runs, remoteOf, stateOf };
