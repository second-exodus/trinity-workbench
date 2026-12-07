'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const paths = require('./paths').paths;

/**
 * Gewichtung speichern, ohne die Workbench anzuhalten (design entwicklung/design/gewichtung-auswahl.html).
 * The weight itself is written at once (weights.set, in the request). What comes after — the check entries
 * of the AI systems (hooks.apply) and the commit — can take long: a git hook that waits, an antivirus
 * scanner, a signing program that asks for a passphrase. That used to run inside the request, and the
 * server answers one request at a time, so the whole app stood still.
 *
 * Now it runs in its own process, at most LIMIT_MS. The page hears about it as live event „weights“:
 *   { job, key, state: 'running' | 'slow' | 'done' | 'local' | 'fail', error?, seconds? }
 *   done   committed      local   nothing to commit (or no git)      fail   error or LIMIT_MS passed
 * A second save while one runs waits and then runs once for all of them (the last choice wins anyway:
 * the file already holds it).
 *
 *   schedule(root, key, message, emit)   → job id
 *   run(root, key, message)              the work itself, in the child (and in tests)
 */

const LIMIT_MS = 20000;
const SLOW_MS = 8000;

/** The work: check entries, then one commit of the config and the touched hook files. */
function run(root, key, message) {
  const flows = require('./flows.js');
  const a = require('./hooks').apply(root);
  const inside = f => { const x = path.relative(root, f); return !x.startsWith('..') && !path.isAbsolute(x); };
  const files = [paths(root).projectConfigFile, ...a.touched.filter(f => !a.local.includes(f))].filter(inside);
  const msg = message || 'trinity: ' + require('./i18n').commitMsg(root, 'weight.key', { key });
  const c = flows.commitChangedFiles(root, files, msg, false);
  return { committed: !!c.committed, error: c.error || null };
}

/** End a child and whatever it started (git, its hooks). */
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* gone already */ }
    return;
  }
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone already */ } }
}

/** A commit cut off in the middle leaves .git/index.lock behind; only a lock from after our start is ours. */
function dropOwnLock(root, since) {
  try {
    const gitDir = require('node:child_process').execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).toString().trim();
    const lock = path.join(gitDir, 'index.lock');
    if (fs.statSync(lock).mtimeMs >= since - 1000) fs.rmSync(lock, { force: true });
  } catch { /* no lock, or not ours to judge */ }
}

const queue = new Map();   // root → { running, again: { key, message } | null }
let counter = 0;

function schedule(root, key, message, emit, opts = {}) {
  const limit = opts.limitMs || LIMIT_MS, slow = opts.slowMs || SLOW_MS;
  const job = 'w' + Date.now().toString(36) + (++counter);
  const q = queue.get(root) || { running: false, again: null };
  queue.set(root, q);
  if (q.running) { q.again = { key, message, job }; emit({ job, key, state: 'running', queued: true }); return job; }
  start(root, key, message, job, emit, limit, slow);
  return job;
}

function start(root, key, message, job, emit, limit, slow) {
  const q = queue.get(root);
  q.running = true;
  const began = Date.now();
  emit({ job, key, state: 'running' });
  const child = spawn(process.execPath, [__filename, root, key, message || ''], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
  });
  let out = '', err = '', over = false;
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { err += d; });
  const slowTimer = setTimeout(() => emit({ job, key, state: 'slow', seconds: Math.round((Date.now() - began) / 1000) }), slow);
  const endTimer = setTimeout(() => { over = true; killTree(child); }, limit);
  const finish = (result) => {
    clearTimeout(slowTimer); clearTimeout(endTimer);
    emit({ job, key, ...result, seconds: Math.round((Date.now() - began) / 1000) });
    q.running = false;
    if (q.again) { const n = q.again; q.again = null; start(root, n.key, n.message, n.job, emit, limit, slow); }
  };
  child.on('error', e => finish({ state: 'fail', error: e.message }));
  child.on('close', () => {
    if (over) { dropOwnLock(root, began); return finish({ state: 'fail', error: 'timeout', limit: Math.round(limit / 1000) }); }
    let r = null;
    try { r = JSON.parse(out.trim().split('\n').pop()); } catch { /* crashed */ }
    if (!r) return finish({ state: 'fail', error: (err.trim().split('\n').pop() || 'crash').slice(0, 300) });
    if (r.error) return finish({ state: 'fail', error: String(r.error).slice(0, 300) });
    finish({ state: r.committed ? 'done' : 'local' });
  });
}

module.exports = { schedule, run, LIMIT_MS, SLOW_MS };

// the child: node weights-commit.js <root> <key> [message]
if (require.main === module) {
  const [root, key, message] = process.argv.slice(2);
  let r;
  try { r = run(root, key, message); } catch (e) { r = { committed: false, error: (e && (e.stderr ? String(e.stderr) : e.message)) || 'error' }; }
  process.stdout.write(JSON.stringify(r) + '\n');
}
