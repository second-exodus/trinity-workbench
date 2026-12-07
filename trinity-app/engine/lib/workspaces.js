'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const paths = require('./paths').paths;
const flows = require('./flows.js');
const envFile = require('./env-file');
const gitRemote = require('./git-remote');

/**
 * Workspaces: a task keeps working on GitHub overnight, on its own branch, and opens a draft
 * pull request for the morning review. Step 1 of the team-compute draft (entwicklung/design/
 * team-compute.html) — no platform server, only GitHub Actions:
 *
 *   .github/workflows/trinity-workspace.yml   from setup/workspace/, written by setup()
 *   <task folder>/workspace.json              who started which run with which brief (in git)
 *   branch workspace/T-M2P9                   pushed once by the person (start), then only by the runner
 *
 * The push in start() is the one place besides Einstellungen › Teilen where Trinity pushes, and
 * only because the person pressed "Pushen und starten"; it never touches the current branch on
 * the remote, only refs/heads/<prefix><task>. Merging stays with people.
 *
 * Everything is swappable in config.json "workspaces" (workflow file, branch prefix, token
 * variable, defaults); the GitHub token comes from the environment or .env (GH_TOKEN), else from
 * a signed-in GitHub CLI. It never leaves the engine.
 */

const DEFAULTS = { workflow: 'trinity-workspace.yml', prefix: 'workspace/', tokenVar: 'GH_TOKEN', secret: 'ANTHROPIC_API_KEY', hours: 6, turns: 60 };
const TEMPLATE = path.join(__dirname, '..', '..', 'setup', 'workspace', 'trinity-workspace.yml');
const STATE = 'workspace.json';
const API = 'https://api.github.com';

const git = (cwd, args, env) => execFileSync('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function config(root) {
  let own = {};
  try { own = JSON.parse(fs.readFileSync(paths(root).projectConfigFile, 'utf8')).workspaces || {}; } catch { /* defaults */ }
  const c = { ...DEFAULTS, ...own };
  c.hours = Math.max(1, Math.min(6, parseInt(c.hours, 10) || DEFAULTS.hours));   // GitHub-hosted jobs stop after 6 h
  c.turns = Math.max(1, Math.min(500, parseInt(c.turns, 10) || DEFAULTS.turns));
  return c;
}

/** The top of the git repo (the project may lie in a folder of it). */
function top(root) { return git(root, ['rev-parse', '--show-toplevel']); }
/** A folder's path from the top of the repo, as git names it (no 8.3 or symlink mix-ups). */
function fromTop(dir) { return git(dir, ['rev-parse', '--show-prefix']).replace(/\/$/, ''); }

/** owner/name of a github.com origin, else null. */
function parseRepo(url) {
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(gitRemote.removeUrlCredentials(String(url || '')));
  return m ? { owner: m[1], name: m[2], full: `${m[1]}/${m[2]}` } : null;
}
// as written in the config (git remote get-url would apply url.*.insteadOf rewrites)
function origin(root) { try { return git(root, ['config', '--get', 'remote.origin.url']); } catch { return ''; } }

/** The GitHub token: environment, then .env, then the GitHub CLI. Engine-internal only. */
function token(root, c = config(root)) {
  const v = (process.env[c.tokenVar] || '').trim() || envFile.values(root, [c.tokenVar])[c.tokenVar] || '';
  if (v) return v;
  try { return execFileSync('gh', ['auth', 'token'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; }
}

async function gh(tok, method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'trinity-workbench', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { /* plain */ }
  return { status: res.status, ok: res.ok, data };
}

/** The workflow file in this checkout. */
function workflowFile(root, c = config(root)) { return path.join(top(root), '.github', 'workflows', c.workflow); }

/**
 * Is everything there for a start? Never shows the token, only whether there is one.
 *   { repo, workflowLocal, workflowRemote, token, problems: ['repo'|'workflow'|'pushed'|'token'] }
 */
async function check(root) {
  const c = config(root);
  const out = { repo: null, workflow: c.workflow, prefix: c.prefix, secret: c.secret, tokenVar: c.tokenVar, hours: c.hours, turns: c.turns,
    workflowLocal: false, workflowRemote: false, token: false, problems: [] };
  if (!flows.isGitRepository(root)) { out.problems.push('git'); return out; }
  out.repo = parseRepo(origin(root));
  out.workflowLocal = fs.existsSync(workflowFile(root, c));
  const tok = token(root, c);
  out.token = !!tok;
  if (!out.repo) out.problems.push('repo');
  if (!out.workflowLocal) out.problems.push('workflow');
  if (!tok) out.problems.push('token');
  if (out.repo && tok && out.workflowLocal) {
    // workflow_dispatch only works when the file is on the default branch on GitHub
    const r = await gh(tok, 'GET', `/repos/${out.repo.full}/actions/workflows/${encodeURIComponent(c.workflow)}`).catch(() => ({ ok: false, status: 0 }));
    out.workflowRemote = r.ok;
    if (!r.ok) out.problems.push(r.status === 401 || r.status === 403 ? 'token' : 'pushed');
  }
  return out;
}

/** Write the workflow file from the template and commit only that file (no push). */
function setup(root) {
  const c = config(root);
  if (!flows.isGitRepository(root)) throw new Error('Das Projekt ist kein git-Repository.');
  const file = workflowFile(root, c);
  const rel = '.github/workflows/' + c.workflow;
  if (fs.existsSync(file)) return { file: rel, created: false, committed: false };
  const text = fs.readFileSync(TEMPLATE, 'utf8').split('{{prefix}}').join(c.prefix);
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, text, 'utf-8');
  const t = top(root);
  git(t, ['add', '--', file]);
  git(t, ['commit', '-q', '-m', require('./puzzle-rules').ownCommit(root, 'trinity: Workspace-Workflow ' + c.workflow), '--', file]);
  return { file: rel, created: true, committed: true };
}

function folderOf(task) {
  if (!fs.existsSync(task.dir) || !fs.statSync(task.dir).isDirectory() || path.dirname(task.file) !== task.dir) {
    throw new Error(`${task.id} hat keinen eigenen Ordner; nur Aufgaben mit Ordner können in einen Workspace.`);
  }
  return task.dir;
}

/** What the task's workspace.json holds (null when it never ran). */
function state(root, id) {
  const task = flows.lookupTaskById(root, id);
  return readJson(path.join(task.dir, STATE));
}

/**
 * Start a run: note it in workspace.json (commit), push the branch once if GitHub does not have it
 * yet, then ask GitHub to run the workflow on it.
 *   opts: { agent: 'path/to/agent.md' | '', auftrag, hours, turns }
 */
async function start(root, id, opts = {}) {
  const c = config(root);
  const auftrag = String(opts.auftrag || '').trim();
  if (!auftrag) throw new Error('Ohne Auftrag weiß der Workspace nicht, was er tun soll.');
  if (auftrag.length > 4000) throw new Error('Der Auftrag ist zu lang (höchstens 4000 Zeichen).');
  const chk = await check(root);
  if (chk.problems.length) { const e = new Error('Workspace ist noch nicht bereit: ' + chk.problems.join(', ')); e.problems = chk.problems; throw e; }

  const task = flows.lookupTaskById(root, id);
  const dir = folderOf(task);
  const t = top(root);
  const branch = c.prefix + task.id;
  const hours = Math.max(1, Math.min(6, parseInt(opts.hours, 10) || c.hours));
  const turns = Math.max(1, Math.min(500, parseInt(opts.turns, 10) || c.turns));
  const agent = String(opts.agent || '').trim();
  if (agent && (/[\r\n]/.test(agent) || agent.includes('..'))) throw new Error('Ungültiger Agent.');
  const agentRel = agent ? [fromTop(root), agent.replace(/\\/g, '/')].filter(Boolean).join('/') : '';
  const tok = token(root, c);
  const remote = origin(root);

  // a run of the night before keeps its branch: then there is nothing to push
  const had = await gh(tok, 'GET', `/repos/${chk.repo.full}/branches/${encodeURIComponent(branch)}`);
  let who = '';
  try { who = git(root, ['config', 'user.name']); } catch { /* unknown */ }

  const file = path.join(dir, STATE);
  const s = readJson(file) || { aufgabe: task.id, branch, laeufe: [] };
  s.branch = branch;
  s.laeufe.push({ gestartet: new Date().toISOString(), von: who, agent: agentRel, auftrag, stunden: hours, zuege: turns, workflow: c.workflow, neu: !had.ok });
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n', 'utf8');
  git(t, ['add', '--', file]);
  git(t, ['commit', '-q', '-m', require('./puzzle-rules').ownCommit(root, `workspace: ${task.id} startet`), '--', file]);

  let pushed = false;
  if (!had.ok) {
    try {
      git(t, ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], gitRemote.gitAuthEnv(remote));
      pushed = true;
    } catch (e) { throw new Error('Push des Branches ' + branch + ' fehlgeschlagen: ' + gitRemote.hideSecrets(String(e.stderr || e.message).trim().split('\n').pop())); }
  }

  const runsFolder = require('./storage-location').folder(root, 'runs');
  const r = await gh(tok, 'POST', `/repos/${chk.repo.full}/actions/workflows/${encodeURIComponent(c.workflow)}/dispatches`, {
    ref: branch,
    inputs: { task: task.id, folder: fromTop(dir), ...(runsFolder === 'runs' ? {} : { runs_folder: runsFolder }), auftrag, agent: agentRel, turns: String(turns), hours: String(hours) },
  });
  if (!r.ok) throw new Error(`GitHub hat den Start abgelehnt (${r.status}): ${(r.data && r.data.message) || ''}`.trim());
  return { branch, pushed, actions: `https://github.com/${chk.repo.full}/actions/workflows/${c.workflow}` };
}

/** The latest run on the task's branch and its pull request, straight from GitHub. */
async function status(root, id) {
  const c = config(root);
  const s = state(root, id);
  if (!s) return { state: null };
  const out = { state: s, run: null, pr: null };
  const repo = parseRepo(origin(root));
  const tok = token(root, c);
  if (!repo || !tok) return out;
  const runs = await gh(tok, 'GET', `/repos/${repo.full}/actions/workflows/${encodeURIComponent(c.workflow)}/runs?branch=${encodeURIComponent(s.branch)}&per_page=1`).catch(() => null);
  const run = runs && runs.ok && runs.data && runs.data.workflow_runs && runs.data.workflow_runs[0];
  if (run) out.run = { status: run.status, conclusion: run.conclusion, url: run.html_url, started: run.run_started_at || run.created_at, updated: run.updated_at };
  const prs = await gh(tok, 'GET', `/repos/${repo.full}/pulls?head=${encodeURIComponent(repo.owner + ':' + s.branch)}&state=all&per_page=1`).catch(() => null);
  const pr = prs && prs.ok && Array.isArray(prs.data) && prs.data[0];
  if (pr) out.pr = { number: pr.number, url: pr.html_url, draft: !!pr.draft, state: pr.merged_at ? 'merged' : pr.state };
  return out;
}

/**
 * Review in the morning: fetch the task's branch (read only, nothing is checked out) and say what
 * the night brought — commits, changed files and the newest run summary the runner left in
 * <task>/runs/<date>-workspace.md.
 */
function review(root, id) {
  const s = state(root, id);
  if (!s) throw new Error(`${id} lief noch nie in einem Workspace.`);
  const task = flows.lookupTaskById(root, id);
  const t = top(root);
  const ref = `refs/remotes/origin/${s.branch}`;
  try { git(t, ['fetch', '-q', 'origin', `+refs/heads/${s.branch}:${ref}`], gitRemote.gitAuthEnv(origin(root))); }
  catch (e) { throw new Error('Holen von ' + s.branch + ' fehlgeschlagen: ' + gitRemote.hideSecrets(String(e.stderr || e.message).trim().split('\n').pop())); }
  const base = git(t, ['merge-base', 'HEAD', ref]);
  const commits = git(t, ['log', '--format=%h%x09%s%x09%an%x09%cI', `${base}..${ref}`]).split('\n').filter(Boolean)
    .map(l => { const [hash, subject, author, at] = l.split('\t'); return { hash, subject, author, at }; });
  const files = git(t, ['diff', '--numstat', base, ref]).split('\n').filter(Boolean)
    .map(l => { const [add, del, p] = l.split('\t'); return { path: p, add: add === '-' ? null : Number(add), del: del === '-' ? null : Number(del) }; });
  const folder = fromTop(task.dir);
  const runs = git(t, ['ls-tree', '-r', '--name-only', ref, '--', ...[require('./storage-location').folder(root, 'runs'), 'runs', 'laeufe'].map(name => folder + '/' + name + '/')]).split('\n').filter(f => /-workspace\.md$/.test(f)).sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
  const last = runs[runs.length - 1];
  const summary = last ? { file: last, text: git(t, ['show', `${ref}:${last}`]) } : null;
  return { branch: s.branch, base: base.slice(0, 7), commits, files, summary };
}

module.exports = { DEFAULTS, config, parseRepo, check, setup, start, status, state, review };
