'use strict';

const fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');

/**
 * Eigener Arbeitsstand for a console (Konsolen-Board, entwicklung/design/konsolen-board.html): a git worktree
 * on its own branch, so consoles working side by side do not change each other's files or share one index.
 *
 *   where   templates.json → worktrees.dir ("{repo}-wt": a folder beside the git repository), config.json → tools.worktrees
 *   branch  what the person typed (default prefix templates.json → worktrees.prefix, "trinity/")
 *   remove  only the folder (git worktree remove) and only when nothing is uncommitted; the branch stays.
 *
 * Trinity never merges or pushes here.
 */

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 30000 }).trim();
const slugOf = b => String(b).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'konsole';

function cfg(root) {
  const T = require('./tools');
  const d = T.templates(root).worktrees || {};
  let own = '';
  try { own = String((JSON.parse(fs.readFileSync(require('./paths').paths(root).projectConfigFile, 'utf8')).tools || {}).worktrees || ''); } catch { /* none */ }
  return { dir: own || d.dir || '{repo}-wt', prefix: d.prefix ?? 'trinity/' };
}

/**
 * The folder all of the project's Arbeitsstände go into: {repo} is the git repository's top folder (Trinity may
 * live in a sub-folder of it — the Arbeitsstände must not land inside the repository), {project} Trinity's folder.
 */
function baseDir(root) {
  let repo = root;
  try { repo = path.resolve(git(root, ['rev-parse', '--show-toplevel'])); } catch { /* no git: beside the project */ }
  const d = cfg(root).dir.replace(/\{repo\}/g, repo).replace(/\{project\}/g, root);
  return path.resolve(root, d);
}

/** Is it a branch name git accepts? */
function okBranch(root, b) {
  b = String(b || '').trim();
  if (!b || b.length > 120 || /\s/.test(b)) return false;
  try { git(root, ['check-ref-format', '--branch', b]); return true; } catch { return false; }
}

/** A git worktree for the branch (made when missing, the same one again when it is there): { ok, dir, branch } */
function add(root, branch, from = '') {
  branch = String(branch || '').trim();
  try { git(root, ['rev-parse', '--is-inside-work-tree']); } catch { return { ok: false, error: 'git' }; }
  if (!okBranch(root, branch)) return { ok: false, error: 'branch' };
  const dir = path.join(baseDir(root), slugOf(branch));
  if (fs.existsSync(path.join(dir, '.git'))) {
    try { if (git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) === branch) return { ok: true, dir, branch, again: true }; } catch { /* not ours */ }
    return { ok: false, error: 'taken', dir };
  }
  let has = false;
  try { git(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch]); has = true; } catch { /* new branch */ }
  try {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    git(root, has ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '-b', branch, dir, ...(from ? [from] : [])]);
  } catch (e) { return { ok: false, error: 'wt', detail: String(e.stderr || e.message || e).trim().slice(0, 300) }; }
  return { ok: true, dir, branch };
}

/** What is not committed in the folder (git status --porcelain, paths only). */
function dirty(dir) {
  try { return git(dir, ['status', '--porcelain']).split('\n').filter(Boolean).map(l => l.slice(3)); } catch { return []; }
}

/** Remove the folder of an Arbeitsstand; not when something is uncommitted. The branch stays. */
function remove(root, dir) {
  dir = path.resolve(String(dir || ''));
  const base = baseDir(root);
  if (!dir.startsWith(base + path.sep)) return { ok: false, error: 'outside' };
  if (!fs.existsSync(dir)) { try { git(root, ['worktree', 'prune']); } catch { /* nothing to prune */ } return { ok: true }; }
  const files = dirty(dir);
  if (files.length) return { ok: false, error: 'dirty', files: files.slice(0, 50) };
  try { git(root, ['worktree', 'remove', dir]); } catch (e) { return { ok: false, error: 'wt', detail: String(e.stderr || e.message || e).trim().slice(0, 300) }; }
  return { ok: true };
}

module.exports = { add, remove, dirty, baseDir, okBranch, cfg, slugOf };
