'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/**
 * The commit HEAD points to, read from the .git folder without starting git — and a memo for git answers that only
 * change with a new commit (git log over the history). Starting git costs 40–100 ms on Windows; the Übersicht asked
 * the same history several times per call.
 *
 * Only the folders are asked from git, once per root. HEAD itself is read from files on every call, so a commit, a
 * checkout or a reset is seen at once. Where the files cannot be read (a reftable repo, no repo), head() is '' and
 * nothing is kept.
 */

const dirs = new Map();   // root → { git, common } or null

function gitDirs(root) {
  if (dirs.has(root)) return dirs.get(root);
  let v = null;
  try {
    const out = execFileSync('git', ['rev-parse', '--absolute-git-dir', '--git-common-dir'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).toString().trim().split(/\r?\n/);
    if (out.length >= 2 && out[0]) v = { git: out[0], common: path.resolve(root, out[1]) };
  } catch { /* no repo */ }
  dirs.set(root, v);
  return v;
}

const read = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** The commit id of HEAD, or '' when it cannot be read from the files. */
function head(root) {
  const d = gitDirs(root);
  if (!d) return '';
  const h = read(path.join(d.git, 'HEAD'));
  if (SHA.test(h)) return h;                                  // detached
  const m = /^ref:\s*(\S+)$/.exec(h);
  if (!m) return '';
  for (const base of [d.git, d.common]) { const v = read(path.join(base, m[1])); if (SHA.test(v)) return v; }
  const packed = read(path.join(d.common, 'packed-refs'));
  for (const line of packed.split(/\r?\n/)) { const [sha, ref] = line.split(' '); if (ref === m[1] && SHA.test(sha)) return sha; }
  return '';                                                  // unborn branch or another ref store
}

const memo = new Map();   // root|key → { head, value }
const MAX = 200;

/** fn() once per commit: the value is kept while HEAD stays the same. Without a readable HEAD fn() runs every time. */
function sameCommit(root, key, fn) {
  const h = head(root);
  if (!h) return fn();
  const k = root + '|' + key, hit = memo.get(k);
  if (hit && hit.head === h) return hit.value;
  const value = fn();
  if (memo.size >= MAX) memo.delete(memo.keys().next().value);
  memo.set(k, { head: h, value });
  return value;
}

/** A stamp of the git settings (the repo's config and ~/.gitconfig): changes when one of them is written; '' = unknown. */
function configStamp(root) {
  const d = gitDirs(root);
  if (!d) return '';
  const st = f => { try { const s = fs.statSync(f); return s.size + ':' + s.mtimeMs; } catch { return '-'; } };
  return st(path.join(d.common, 'config')) + '|' + st(path.join(require('node:os').homedir(), '.gitconfig'));
}

module.exports = { head, sameCommit, configStamp };
