'use strict';

/**
 * Updates of Trinity itself (Einstellungen › Updates, docs/updates.md; draft „Updates und Mnemorya“ Fassung 6).
 *
 * An installed workbench is a git clone of the public release repo (engine/pack.js: the box's origin is
 * second-exodus/trinity-workbench, one commit per version „Trinity <version> (<sha>)“). So:
 *   check(root, { force })   which version runs here, which is the newest (GitHub's latest release: version and its
 *                            notes), whether it is newer and whether this copy can take it. Looked at once a day and at
 *                            each start; the answer is kept in .cache/updates.json.
 *   update(root)             git fetch + fast-forward of the program to the release repo's main; when package.json or
 *                            package-lock.json changed, npm ci for the dependencies. → { ok, from, to }
 * Only a clean copy of the release repo updates itself. A copy from the source repo (development, a worktree) or one
 * with own changes says why not (why: source | changed | no-git) and is updated with git as before.
 * Restarting the workbench afterwards is engine/ui.js (POST /api/updates/restart).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PROGRAM = path.resolve(__dirname, '..', '..');   // trinity-app of the running workbench
const REPO = 'second-exodus/trinity-workbench';
// for tests: another API address and another remote count as the release repo
const API = () => process.env.TRINITY_UPDATES_API || `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASE = () => process.env.TRINITY_UPDATES_REMOTE || `github.com/${REPO}`;
const DAY = 24 * 3600e3;
let checkedThisRun = false;

const git = (dir, args, opts = {}) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 120000, ...opts }).trim();
const cacheFile = root => path.join(root, '.cache', 'updates.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const norm = u => String(u || '').replace(/^git@github\.com:/, 'github.com/').replace(/^https?:\/\/(?:[^@/]+@)?/, '').replace(/\.git$/, '').replace(/\/+$/, '').toLowerCase();

/** The version a commit of the release repo names („Trinity 2026.11.26.6 (25f5bbe7)“), or ''. */
const versionOf = subject => (/^Trinity\s+(\d{4}\.\d{1,2}\.\d{1,2}(?:\.\d+)?)\b/.exec(String(subject || '')) || [])[1] || '';
/** 2026.11.26.6 vs 2026.11.26.10: by number, part by part. */
function newer(a, b) {
  const x = String(a || '').split('.').map(Number), y = String(b || '').split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}

/** This copy of the program: { dir, version, sha, release, clean, why }. */
function local(program = PROGRAM) {
  let dir;
  try { dir = git(program, ['rev-parse', '--show-toplevel']); } catch { return { dir: '', version: '', release: false, clean: false, why: 'no-git' }; }
  let subject = '', sha = '', origin = '', clean = false;
  try { subject = git(dir, ['log', '-1', '--format=%s']); sha = git(dir, ['rev-parse', '--short', 'HEAD']); } catch { /* none */ }
  try { origin = git(dir, ['remote', 'get-url', 'origin']); } catch { /* none */ }
  try { clean = git(dir, ['status', '--porcelain', '--untracked-files=no']) === ''; } catch { clean = false; }
  const release = !!origin && norm(origin).endsWith(norm(RELEASE()));
  return { dir, version: versionOf(subject), sha, release, clean, why: !release ? 'source' : !clean ? 'changed' : '' };
}

/** The notes of a release as short lines: the bullets of its text, without the markdown around them. */
function notesOf(body) {
  return String(body || '').split(/\r?\n/).map(l => l.trim()).filter(l => /^[-*]\s+/.test(l))
    .map(l => l.replace(/^[-*]\s+/, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim())
    .filter(Boolean).slice(0, 12);
}

async function latest() {
  const r = await fetch(API(), { headers: { accept: 'application/vnd.github+json', 'user-agent': 'trinity-workbench' }, signal: AbortSignal.timeout(15000) });
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const version = String(j.tag_name || '').replace(/^v/, '') || versionOf(j.name);
  if (!version) throw new Error('no version');
  return { version, notes: notesOf(j.body), url: String(j.html_url || `https://github.com/${REPO}/releases`), at: String(j.published_at || '') };
}

/**
 * { ok, current, latest: { version, notes, url } | null, newer, canUpdate, why, checked } — with force (or on the first
 * look of this run) it asks GitHub, else the answer of the last day is enough.
 */
async function check(root, { force = false, program } = {}) {
  const me = local(program);
  const kept = readJson(cacheFile(root));
  let last = kept && kept.latest, checked = kept && kept.checked, error = '';
  if (force || !checkedThisRun || !kept || Date.now() - Date.parse(checked || 0) > DAY) {
    checkedThisRun = true;
    try {
      last = await latest(); checked = new Date().toISOString();
      fs.mkdirSync(path.dirname(cacheFile(root)), { recursive: true });
      fs.writeFileSync(cacheFile(root), JSON.stringify({ checked, latest: last }, null, 2) + '\n');
    } catch { error = 'unreachable'; }
  }
  const isNewer = !!(last && me.version && newer(last.version, me.version));
  return { ok: !error, error, current: me.version, sha: me.sha, latest: last || null, newer: isNewer, canUpdate: isNewer && me.release && me.clean, why: me.why, checked: checked || '' };
}

/** Bring the program to the release repo's main (fast-forward only); dependencies again when they changed. */
async function update(root, { program } = {}) {
  const me = local(program);
  if (!me.release) return { ok: false, error: me.why || 'source' };
  if (!me.clean) return { ok: false, error: 'changed' };
  const from = me.version;
  try {
    git(me.dir, ['fetch', '--quiet', 'origin', 'main']);
    const before = git(me.dir, ['rev-parse', 'HEAD']);
    git(me.dir, ['merge', '--ff-only', '--quiet', 'FETCH_HEAD']);
    const after = git(me.dir, ['rev-parse', 'HEAD']);
    if (before !== after) {
      const changed = git(me.dir, ['diff', '--name-only', before, after]).split('\n');
      const pkg = changed.find(f => /(^|\/)package(-lock)?\.json$/.test(f) && !f.includes('node_modules'));
      if (pkg) execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'],
        { cwd: path.join(me.dir, path.dirname(pkg)), stdio: 'ignore', windowsHide: true, timeout: 600000, shell: process.platform === 'win32' });
    }
  } catch { return { ok: false, error: 'git' }; }
  const now = local(program);
  try { fs.rmSync(cacheFile(root), { force: true }); } catch { /* next look asks again */ }
  return { ok: true, from, to: now.version };
}

module.exports = { check, update, local, newer, versionOf, notesOf, REPO };
