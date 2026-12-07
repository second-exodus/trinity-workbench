'use strict';

/**
 * Übergabe annehmen, the local half (entwicklung/design/workbench-luecken.html, part C).
 * After the person accepts on trinity-internal (platform.js decideHandover), this machine:
 *   1. fetches the branch from the hand-over's repo (the remote here whose address is the same, else origin
 *      when the hand-over names none) into a local branch of the same name, never checking it out
 *      (switching changes the person's working copy: that stays their click, switchTo below);
 *   2. puts the task into the project: new in the first step of its flow with the same id, or,
 *      when the id is there already, only the note goes into its log;
 *   3. commits the task file alone (flows.saved), never pushes.
 * Every step reports { step, state: 'ok' | 'skip' | 'fail', ... } for the list under „Angenommen“.
 */
const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const flows = require('./flows.js');

function git(root, argv) {
  return execFileSync('git', argv, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
// fetching never asks for a password (no prompt, no credential window): what the stored access allows, or a clear failure
const QUIET = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' };
function fetch(root, args) {
  return execFileSync('git', ['-c', 'credential.interactive=false', 'fetch', '--no-progress', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: QUIET, timeout: 90 * 1000, windowsHide: true }).trim();
}
const gitOk = (root, args) => { try { git(root, args); return true; } catch { return false; } };
const short = e => String((e && (e.stderr || e.message)) || e).trim().split(/\r?\n/).filter(Boolean).pop() || '';

/** A branch name git accepts, else ''. */
function cleanBranch(root, b) {
  const name = String(b || '').trim();
  if (!name || name.startsWith('-')) return '';
  try { return git(root, ['check-ref-format', '--branch', name]); } catch { return ''; }
}

const current = root => { try { return git(root, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch { return ''; } };

/**
 * The remote that holds the hand-over's repo: the one whose address (as a web address, platform.repoWeb) is the
 * same. Without a repo in the hand-over: origin. '' when there is none; null when the repo is not a remote here.
 */
function remoteFor(root, repo) {
  let names = [];
  try { names = git(root, ['remote']).split(/\r?\n/).filter(Boolean); } catch { return ''; }
  const want = String(repo || '').trim();
  if (!want) return names.includes('origin') ? 'origin' : '';
  if (!names.length) return '';
  const web = require('./platform').repoWeb;
  const key = u => web(String(u || '').replace(/\\/g, '/').toLowerCase());
  // the address as configured (not after url.<x>.insteadOf): the same one the giver's project reported
  const same = n => { try { return key(git(root, ['config', '--get', `remote.${n}.url`])) === key(want); } catch { return false; } };
  // origin first, then the others in git's order
  return ['origin', ...names.filter(n => n !== 'origin')].filter(n => names.includes(n)).find(same) || null;
}

/** Step 1: the branch of the hand-over's repo into the local branch of the same name (fast-forward only). */
function fetchBranch(root, branch, repo = '') {
  if (!branch) return { step: 'branch', state: 'skip' };
  const name = cleanBranch(root, branch);
  if (!name) return { step: 'branch', state: 'fail', branch, error: 'invalid' };
  const remote = remoteFor(root, repo);
  if (remote === null) return { step: 'branch', state: 'fail', branch: name, error: 'other-repo', detail: String(repo) };
  if (!remote) return { step: 'branch', state: 'fail', branch: name, error: 'no-remote' };
  const had = gitOk(root, ['rev-parse', '--verify', '-q', 'refs/heads/' + name]);
  // the branch checked out here: git does not fetch into it; the remote side is fetched, switching stays the person's
  if (had && current(root) === name) {
    try { fetch(root, [remote, name]); return { step: 'branch', state: 'ok', branch: name, how: 'current', ...(remote !== 'origin' ? { remote } : {}) }; }
    catch (e) { return { step: 'branch', state: 'fail', branch: name, error: 'fetch', detail: short(e) }; }
  }
  try { fetch(root, [remote, `refs/heads/${name}:refs/heads/${name}`]); }
  catch (e) {
    const d = short(e);
    return { step: 'branch', state: 'fail', branch: name, error: /non-fast-forward|rejected/i.test(d) ? 'diverged' : /couldn't find|not found/i.test(d) ? 'missing' : 'fetch', detail: d };
  }
  return { step: 'branch', state: 'ok', branch: name, how: had ? 'updated' : 'new', ...(remote !== 'origin' ? { remote } : {}) };
}

function stamp(d = new Date()) {
  const two = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The log line, in the project's work language. */
function logLine(root, h) {
  const t = require('./i18n').forProject(root);
  const note = String(h.note || '').replace(/\s*\r?\n\s*/g, ' ').trim();
  return `- ${stamp()}: ${t(h.branch ? 'ho.log' : 'ho.log.nobranch', { from: (h.from && h.from.name) || '?', branch: h.branch || '', note: note || '–' })}`;
}

/** Add a line under "## Log" (made at the end when the file has none). */
function addLog(file, line) {
  let text = fs.readFileSync(file, 'utf-8');
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const m = /^## Log[ \t]*\r?$/m.exec(text);
  if (!m) text = text.replace(/\s*$/, '') + eol + eol + '## Log' + eol + line + eol;
  else {
    // after the last entry of the log section (up to the next heading)
    const start = m.index + m[0].length;
    const next = text.slice(start).search(/^#{1,2} /m);
    const end = next < 0 ? text.length : start + next;
    const head = text.slice(0, end).replace(/\s*$/, '');
    text = head + eol + line + eol + (next < 0 ? '' : eol + text.slice(end));
  }
  fs.writeFileSync(file, text, 'utf-8');
}

/** Step 2: the task in this project. */
function placeTask(root, h) {
  const id = String((h.task && h.task.id) || '').toUpperCase();
  const title = String((h.task && h.task.title) || '').replace(/\r?\n/g, ' ').trim() || id;
  if (!flows.ID_RE.test(id)) return { step: 'task', state: 'fail', error: 'invalid' };
  const line = logLine(root, h);
  let have = null;
  try { have = flows.lookupTaskById(root, id); } catch { /* not here yet */ }
  if (have) {
    if (!have.file) return { step: 'task', state: 'fail', id, error: 'file' };
    addLog(have.file, line);
    return { step: 'task', state: 'ok', id, how: 'noted', column: have.stepName || '', file: have.file, dir: have.dir };
  }
  let plan;
  try { plan = flows.planTask(root, { title }); } catch (e) { return { step: 'task', state: 'fail', id, error: 'plan', detail: short(e) }; }
  const dir = path.join(path.dirname(plan.dir), id);
  mkdirp(dir);
  const fm = ['---', `id: ${id}`, `title: ${title}`];
  if (plan.flow) fm.push(`status: ${plan.flow.steps[0].name}`);
  fm.push(`created: ${stamp().replace(' ', 'T')}`, '---', '', `# ${title}`, '', '## Log', line);
  const file = path.join(dir, 'task.md');
  fs.writeFileSync(file, fm.join('\n') + '\n', 'utf8');
  const made = flows.lookupTaskById(root, id);
  return { step: 'task', state: 'ok', id, how: 'new', column: made.stepName || '', file, dir };
}

/** Everything after „Annehmen“; never throws. */
function take(root, h, { commit = true } = {}) {
  const steps = [];
  try { steps.push(fetchBranch(root, h.branch, h.repo)); } catch (e) { steps.push({ step: 'branch', state: 'fail', error: 'fetch', detail: short(e) }); }
  let task;
  try { task = placeTask(root, h); } catch (e) { task = { step: 'task', state: 'fail', error: 'write', detail: short(e) }; }
  if (task.state === 'ok' && commit && flows.isGitRepository(root)) {
    try {
      const r = flows.saved(root, true, [task.how === 'new' ? task.dir : task.file], `task: ${task.how === 'new' ? 'new' : 'note'} ${task.id} (Übergabe)`);
      task.committed = !!r.committed;
      if (r.error) task.commitError = r.error;
    } catch (e) { task.commitError = short(e); }
  }
  const { dir, file, ...shown } = task;
  steps.push({ ...shown, ...(file ? { file: path.relative(root, file).split(path.sep).join('/') } : {}) });
  return steps;
}

/** „Auf den Branch wechseln“: only on the person's click; git refuses when local changes would be lost. */
function switchTo(root, branch) {
  const name = cleanBranch(root, branch);
  if (!name) return { ok: false, error: 'invalid' };
  try { git(root, ['switch', name]); return { ok: true, branch: name }; }
  catch (e) { return { ok: false, error: 'switch', detail: short(e) }; }
}

module.exports = { take, fetchBranch, remoteFor, placeTask, switchTo, addLog, cleanBranch };
