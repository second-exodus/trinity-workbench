'use strict';

/**
 * Setup v3, step 1b: is this project already one of the company's? (Firma fragen, task T-SFH1)
 *
 * After the detection (setup-detect.js, files only) and before the questions: a folder that is not set up yet
 * (leer, nurki, bestehend) asks trinity-internal whether the company has the project already. The company's
 * projects carry the address of their git repository, and that repository holds the project's Trinity
 * (trinity-brain/ with the skills, agents and rules, trinity-memory/ with docs and tasks). So a known project
 * is fetched, not set up a second time; what stays per person is joining the team (the way „join“).
 *
 *   check(root, { state? })   { ok, connected, signedIn, url, here, match, projects, way, error? }
 *                             way: pull (this folder is a clone of a company project) · clone (the folder has no
 *                             repository of its own yet: choose one of projects) · none (nothing to fetch)
 *   holen(root, { id, url?, switch? })
 *                             fetches the project into the project folder: { ok, steps, branch, aside, state }
 *
 * Nothing is lost: files of the folder that lie where the repository has a file (the pointers and the skeleton a
 * fresh Trinity wrote, or anything else) move to <root>/.cache/vor-dem-holen/<time>/ first. A working copy with
 * changes of its own, or one whose history went another way, is never touched: the answer says why.
 * Git asks for access the way it is set up on this machine (credential helper, SSH); it never prompts in a terminal.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const platform = require('./platform');
const { projectDir, detect } = require('./setup-detect');

// the states of a folder that is not set up yet: only these ask the company
const ASKS = ['leer', 'nurki', 'bestehend'];
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' };
const NET_TIMEOUT = 30 * 60 * 1000;   // a large repository over a slow line

const lexists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };
const isDirReal = f => { try { return fs.lstatSync(f).isDirectory(); } catch { return false; } };
const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** git in dir, async (a fetch can take minutes; the workbench must keep answering). Never rejects. */
function git(dir, args, { timeout = 60000 } = {}) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: dir, env: GIT_ENV, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() });
    });
  });
}
const gitOut = async (dir, args) => { const r = await git(dir, args); return r.ok ? r.out : ''; };
const lastLine = s => String(s || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).pop() || '';

/** owner/name of a web address (https://github.com/second-exodus/mnemorya → second-exodus/mnemorya), lower case. */
function repoPath(web) {
  const m = /^https?:\/\/[^/]+\/(.+)$/.exec(String(web || ''));
  if (!m) return '';
  const parts = m[1].replace(/\/_git\//, '/').split('/').filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join('/').toLowerCase() : '';
}

/**
 * The company project whose repository this is: the same address, else (an SSH host alias such as github-work in
 * ~/.ssh/config gives another host) the same owner/name when exactly one project has it.
 */
function findMatch(projects, repo) {
  const web = String(repo || '').toLowerCase();
  if (!web) return null;
  const same = projects.find(p => String(p.repo || '').toLowerCase() === web);
  if (same) return same;
  const key = repoPath(web);
  const byPath = key ? projects.filter(p => repoPath(p.repo) === key) : [];
  return byPath.length === 1 ? byPath[0] : null;
}

/** What the project folder is in git terms: its own repository? with commits? a remote? local changes? */
async function here(host) {
  const top = await gitOut(host, ['rev-parse', '--show-toplevel']);
  const own = !!top && real(top) === real(host);
  if (!own) return { git: false, above: !!top, commits: false, repo: '', remote: '', branch: '', clean: true };
  const remote = await gitOut(host, ['config', '--get', 'remote.origin.url']);
  const commits = (await git(host, ['rev-parse', '--verify', '-q', 'HEAD'])).ok;
  const branch = commits ? await gitOut(host, ['rev-parse', '--abbrev-ref', 'HEAD']) : '';
  const changed = commits ? await gitOut(host, ['status', '--porcelain', '--untracked-files=no']) : '';
  return { git: true, above: false, commits, repo: platform.repoWeb(remote), remote, branch, clean: !changed };
}

const brief = p => ({ id: p.id, name: p.name || p.id, sentence: p.sentence || '', repo: p.repo || '', branch: p.branch || '', host: p.host || platform.hostOf(p.repo || '') });

/** The company's projects as this person may see them, without reporting this folder (it is not set up). */
async function companyProjects(root) {
  const { url, person } = platform.connection(root);
  if (!url) return { connected: false, signedIn: false, url: '', projects: [] };
  const r = await platform.callAs(root, 'GET', '/projects');
  if (r.status === 401) return { connected: true, signedIn: false, url, projects: [], error: 'sign-in' };
  if (r.status !== 200 || !r.body || !Array.isArray(r.body.projects)) return { connected: true, signedIn: !!person, url, projects: [], error: r.status ? 'server' : 'unreachable' };
  return { connected: true, signedIn: true, url, projects: r.body.projects.filter(p => p && p.id && p.repo) };
}

async function check(root, { state } = {}) {
  root = path.resolve(root);
  const host = projectDir(root).dir;
  const st = state || detect(root).state;
  const h = await here(host);
  const base = { ok: true, state: st, here: { git: h.git, commits: h.commits, repo: h.repo, branch: h.branch, clean: h.clean } };
  // set up already, or a folder the detection asks about first (unklar, oben, halb …): the company is not asked
  if (!ASKS.includes(st) || h.above) return { ...base, connected: !!platform.connection(root).url, signedIn: false, url: platform.connection(root).url, match: null, projects: [], way: 'none' };
  const co = await companyProjects(root);
  const out = { ...base, connected: co.connected, signedIn: co.signedIn, url: co.url, ...(co.error ? { error: co.error } : {}) };
  if (!co.signedIn) return { ...out, match: null, projects: [], way: 'none' };
  const match = h.repo ? findMatch(co.projects, h.repo) : null;
  if (match) return { ...out, match: brief(match), projects: [], way: 'pull' };
  // a folder with a repository of its own (another address, or commits without one) is a project of its own
  if (h.repo || h.commits) return { ...out, match: null, projects: [], way: 'none' };
  return { ...out, match: null, projects: co.projects.map(brief), way: co.projects.length ? 'clone' : 'none' };
}

// ── holen ──

/** The branch to fetch: the remote's default branch, else the one the company names, else main or master. */
async function targetBranch(host, named) {
  const sym = await git(host, ['ls-remote', '--symref', 'origin', 'HEAD'], { timeout: NET_TIMEOUT });
  const m = /^ref:\s+refs\/heads\/(\S+)\s+HEAD/m.exec(sym.out);
  const has = async b => b && (await git(host, ['rev-parse', '--verify', '-q', 'refs/remotes/origin/' + b])).ok;
  for (const b of [m && m[1], named, 'main', 'master']) if (await has(b)) return b;
  return '';
}

/**
 * The files of the folder in the way of the target commit: a path the commit has, which is here but not tracked
 * (or a file where the commit needs a folder). Tracked files are git's own business (the working copy is clean).
 */
async function inTheWay(host, ref, tracked) {
  const r = await git(host, ['ls-tree', '-r', '-z', '--name-only', ref], { timeout: 120000 });
  const want = r.out.split('\0').filter(Boolean);
  const out = new Set();
  const dirsSeen = new Set();
  for (const rel of want) {
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (dirsSeen.has(dir)) continue;
      dirsSeen.add(dir);
      const f = path.join(host, dir);
      if (lexists(f) && !isDirReal(f) && !tracked.has(dir)) out.add(dir);
    }
    if (!tracked.has(rel) && lexists(path.join(host, rel))) out.add(rel);
  }
  // a path below one already moved goes with it
  return [...out].sort().filter((rel, i, all) => !all.slice(0, i).some(a => rel.startsWith(a + '/')));
}

/** Move the paths aside into <root>/.cache/vor-dem-holen/<time>/, keeping their place below the project folder. */
function moveAside(root, host, rels) {
  if (!rels.length) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(root, '.cache', 'vor-dem-holen', stamp);
  for (const rel of rels) {
    const from = path.join(host, rel);
    const to = path.join(dir, rel);
    fs.mkdirSync(path.join(to, '..'), { recursive: true });
    fs.renameSync(from, to);
  }
  return { dir, count: rels.length, files: rels.slice(0, 50) };
}

/** Put what moveAside moved back where it was (a checkout that failed after it). */
function putBack(host, aside, rels) {
  if (!aside) return;
  for (const rel of rels) {
    const from = path.join(aside.dir, rel), to = path.join(host, rel);
    if (!lexists(from) || lexists(to)) continue;
    fs.mkdirSync(path.join(to, '..'), { recursive: true });
    fs.renameSync(from, to);
  }
}

/** The backup folder must never land in the project's git: ignored there, else this clone's own exclude list. */
async function keepOutOfGit(host, root) {
  const rel = path.relative(host, path.join(root, '.cache')).split(path.sep).join('/');
  if ((await git(host, ['check-ignore', '-q', '--', rel + '/vor-dem-holen'])).ok) return;
  const ex = await gitOut(host, ['rev-parse', '--git-path', 'info/exclude']);
  if (!ex) return;
  const file = path.resolve(host, ex);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* none yet */ }
  const line = '/' + rel + '/vor-dem-holen/';
  if (!text.split(/\r?\n/).includes(line)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, (text && !text.endsWith('\n') ? '\n' : '') + line + '\n'); }
}

/** Whether a commit carries a Trinity (in its own folder, or spread over the project by an older install). */
async function carriesTrinity(host, ref) {
  for (const f of ['trinity-workbench/trinity.config.json', 'trinity.config.json']) if ((await git(host, ['cat-file', '-e', ref + ':' + f])).ok) return true;
  return false;
}

async function holen(root, { id = '', url = '', switch: switchTo = false, run } = {}) {
  root = path.resolve(root);
  const host = projectDir(root).dir;
  const steps = [];
  // what this call made in the folder: a failed fetch takes it back, so the folder is as it was (and the next try
  // does not take a half-made repository for a clone of the company's project)
  const made = { git: false, remote: false };
  const undo = async () => {
    if (made.git) fs.rmSync(path.join(host, '.git'), { recursive: true, force: true });
    else if (made.remote) await git(host, ['remote', 'remove', 'origin']);
  };
  const fail = async (step, error, extra = {}) => {
    if (step !== 'checkout' || !extra.aside) await undo();
    steps.push({ step, state: 'fail', error, ...extra });
    return { ok: false, steps, error };
  };
  const ok = (step, extra = {}) => steps.push({ step, state: 'ok', ...extra });

  // 1 · the project, as the company knows it
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id))) return fail('project', 'missing');
  const r = await platform.callAs(root, 'GET', '/projects/' + id);
  if (r.status === 401) return fail('project', 'sign-in');
  if (r.status === 404) return fail('project', 'missing');
  if (r.status !== 200 || !r.body) return fail('project', r.status ? 'server' : 'unreachable');
  const p = r.body;
  if (!p.repo && !url) return fail('project', 'no-repo');
  ok('project', { id: p.id, name: p.name || p.id, repo: p.repo });

  // 2 · the repository here: a clone of it, or a folder without one (made into one)
  const h = await here(host);
  if (h.above) return fail('remote', 'git-above');
  const address = String(url || '').trim() || p.repo.replace(/\/+$/, '') + '.git';
  if (h.git && h.remote) {
    const mine = platform.repoWeb(h.remote).toLowerCase();
    const same = mine === String(p.repo || '').toLowerCase() || (repoPath(mine) && repoPath(mine) === repoPath(p.repo));
    if (!same) return fail('remote', 'other-remote', { remote: platform.repoWeb(h.remote) });
    ok('remote', { how: 'there' });
  } else {
    if (h.commits) return fail('remote', 'own-history');
    if (!h.git) { const i = await git(host, ['init', '-q']); if (!i.ok) return fail('remote', 'git', { detail: lastLine(i.err) }); made.git = true; }
    const a = await git(host, ['remote', 'add', 'origin', address]);
    if (!a.ok) return fail('remote', 'git', { detail: lastLine(a.err) });
    made.remote = true;
    ok('remote', { how: 'added', address });
  }
  if (h.commits && !h.clean) return fail('remote', 'changes');

  // 3 · fetch (access as git has it on this machine)
  const f = await git(host, ['fetch', '--no-progress', 'origin'], { timeout: NET_TIMEOUT });
  if (!f.ok) return fail('fetch', /auth|permission|denied|not found|could not read|403|401/i.test(f.err) ? 'access' : 'fetch', { detail: lastLine(f.err) });
  const branch = await targetBranch(host, p.branch);
  if (!branch) return fail('fetch', 'no-branch');
  const target = 'refs/remotes/origin/' + branch;
  const trinity = await carriesTrinity(host, target);
  ok('fetch', { branch, trinity });

  // 4 · bring the working copy to it
  let aside = null;
  if (!h.commits) {
    const rels = await inTheWay(host, target, new Set());
    aside = moveAside(root, host, rels);
    const c = await git(host, ['checkout', '-q', '-B', branch, '--track', 'origin/' + branch], { timeout: 600000 });
    // nothing came: the folder goes back to how it was (its files, no repository)
    if (!c.ok) { putBack(host, aside, rels); return fail('checkout', 'git', { detail: lastLine(c.err) }); }
    ok('checkout', { how: 'new', branch, aside });
  } else {
    let cur = h.branch;
    if (cur !== branch) {
      if (!switchTo) return fail('checkout', 'other-branch', { current: cur, branch, trinity });
      const tracked = new Set((await gitOut(host, ['ls-files', '-z'])).split('\0').filter(Boolean));
      aside = moveAside(root, host, await inTheWay(host, target, tracked));
      const exists = (await git(host, ['rev-parse', '--verify', '-q', 'refs/heads/' + branch])).ok;
      const s = await git(host, exists ? ['switch', '-q', branch] : ['switch', '-q', '-c', branch, '--track', 'origin/' + branch], { timeout: 600000 });
      if (!s.ok) return fail('checkout', 'git', { detail: lastLine(s.err), aside });
      cur = branch;
    }
    const behind = (await git(host, ['merge-base', '--is-ancestor', 'HEAD', target])).ok;
    const ahead = (await git(host, ['merge-base', '--is-ancestor', target, 'HEAD'])).ok;
    if (ahead) ok('checkout', { how: 'current', branch: cur, aside });
    else if (!behind) return fail('checkout', 'diverged', { branch: cur, aside });
    else {
      const tracked = new Set((await gitOut(host, ['ls-files', '-z'])).split('\0').filter(Boolean));
      const more = moveAside(root, host, await inTheWay(host, target, tracked));
      if (more) aside = aside ? { ...aside, count: aside.count + more.count, files: [...aside.files, ...more.files].slice(0, 50), dirs: [aside.dir, more.dir] } : more;
      const m = await git(host, ['merge', '--ff-only', '-q', target], { timeout: 600000 });
      if (!m.ok) return fail('checkout', 'git', { detail: lastLine(m.err), aside });
      ok('checkout', { how: 'pulled', branch: cur, aside });
    }
  }
  if (aside) await keepOutOfGit(host, root);

  // 5 · the skills where the assistant looks for them (what bootstrap does; idempotent)
  if (trinity && typeof run === 'function') {
    // run(name) as orchestrate.runScript: resolves { code, output }
    const s = await run('sync-skills');
    const fine = !!s && (s.ok === true || s.code === 0);
    steps.push({ step: 'skills', state: fine ? 'ok' : 'fail', ...(fine ? {} : { error: 'skills' }) });
  }
  return { ok: true, steps, branch, trinity, aside, state: detect(root).state };
}

module.exports = { check, holen, findMatch, repoPath, inTheWay, ASKS };
