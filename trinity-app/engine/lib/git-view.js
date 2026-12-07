'use strict';

/**
 * git-view — A · Git sichtbar und sicher (T-NAX6, design entwicklung/design/git-sichtbar.html).
 *
 *   status(root)            { repo, branch, upstream, ahead: [Commit], dirty: [path], pending: [Held], auto }
 *                           Commit: { hash, message, src, files } — what is committed but not pushed yet (to the
 *                           upstream, or not on any remote when there is none); src = where Trinity's commit came from
 *   auto(root)              which kinds Trinity commits on its own: { switches, remove, board, sources, assets }
 *                           config.json → git.auto; not set = all on except sources (decision 2026-11-14)
 *   setAuto(root, kind, on)
 *   allowed(root, kind)     false: a commit of this kind is held instead (flows.commitChangedFiles)
 *   hold(root, kind, message, files)   remember a held change in .cache/git-pending.json
 *   commitHeld(root, ids, message)     commit the chosen held changes (only their files), forget them
 *   push(root)              git push of the whole branch (with -u origin <branch> when it has no upstream yet);
 *                           only ever on a person's click — never from MCP, never on its own
 *   context                 AsyncLocalStorage: { kind, message } of the request that is running (engine/ui.js) — the
 *                           commit helper takes the kind's switch and a person's own message from there
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { AsyncLocalStorage } = require('async_hooks');

const KINDS = ['switches', 'remove', 'board', 'sources', 'assets'];
const DEFAULTS = { switches: true, remove: true, board: true, sources: false, assets: true };
const context = new AsyncLocalStorage();

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 });
const tryGit = (root, args) => { try { return git(root, args); } catch { return null; } };
const configFile = root => require('./paths').paths(root).projectConfigFile;
const pendingFile = root => path.join(root, '.cache', 'git-pending.json');

function readConfig(root) { try { return JSON.parse(fs.readFileSync(configFile(root), 'utf8')); } catch { return {}; } }

function auto(root) {
  const c = (readConfig(root).git || {}).auto || {};
  const out = {};
  for (const k of KINDS) out[k] = typeof c[k] === 'boolean' ? c[k] : DEFAULTS[k];
  return out;
}

function setAuto(root, kind, on) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'kind' };
  const f = configFile(root), c = readConfig(root);
  c.git = c.git || {}; c.git.auto = { ...(c.git.auto || {}), [kind]: !!on };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');
  return { ok: true, auto: auto(root), file: f };
}

const allowed = (root, kind) => !kind || !KINDS.includes(kind) || auto(root)[kind] !== false;

function readPending(root) { try { const l = JSON.parse(fs.readFileSync(pendingFile(root), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }
function writePending(root, list) {
  const f = pendingFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(list, null, 2) + '\n');
}

const rel = (root, p) => (path.isAbsolute(p) ? path.relative(root, p) : p).split(path.sep).join('/');

function hold(root, kind, message, files) {
  const list = readPending(root);
  const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), src: kind, what: String(message || '').replace(/^trinity:\s*/, ''), files: [...new Set(files.map(f => rel(root, f)))], at: new Date().toISOString() };
  // the same kind and the same files again (the sources every 60 s): one entry, the newest words
  const same = list.find(e => e.src === entry.src && e.files.join('\n') === entry.files.join('\n'));
  if (same) { same.what = entry.what; same.at = entry.at; } else list.push(entry);
  writePending(root, list);
  return { committed: false, held: true, id: same ? same.id : entry.id };
}

// a held change whose files are all clean again (committed some other way, or undone) is gone
function prune(root, list) {
  const out = list.filter(e => e.files.some(f => {
    const s = tryGit(root, ['status', '--porcelain', '--', f]);
    return s === null || s.trim() !== '';
  }));
  if (out.length !== list.length) writePending(root, out);
  return out;
}

// where a commit of Trinity came from, by its message (the cm.* keys, every language's prefix is "trinity:" / "task:")
function srcOf(message) {
  const m = String(message);
  if (/^task:/.test(m)) return 'board';
  if (!/^trinity:/.test(m)) return 'you';
  if (/Asset|asset|Artifact|artifact/.test(m)) return 'assets';
  if (/\b(an|aus|on|off)$/.test(m) || /trinity-core/.test(m)) return 'switches';
  if (/entfernt|gelöscht|removed|deleted/i.test(m)) return 'remove';
  if (/Quelle|source/i.test(m)) return 'sources';
  return 'button';
}

function ahead(root, upstream) {
  const range = upstream ? [upstream + '..HEAD'] : ['HEAD', '--not', '--remotes'];
  const out = tryGit(root, ['log', '--format=%x1e%H%x1f%s', '--name-only', '-n', '60', ...range]);
  if (!out) return [];
  return out.split('\x1e').filter(Boolean).map(block => {
    const [head, ...rest] = block.split('\n');
    const [hash, message] = head.split('\x1f');
    return { hash, message, src: srcOf(message), files: rest.map(s => s.trim()).filter(Boolean) };
  });
}

function status(root) {
  if (tryGit(root, ['rev-parse', '--is-inside-work-tree']) === null) return { repo: false };
  let branch = (tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || '').trim();
  if (branch === 'HEAD') branch = (tryGit(root, ['rev-parse', '--short', 'HEAD']) || '').trim();
  const upstream = (tryGit(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']) || '').trim() || '';
  const prefix = (tryGit(root, ['rev-parse', '--show-prefix']) || '').trim();
  const dirty = (tryGit(root, ['status', '--porcelain', '-uall', '--', '.']) || '').split(/\r?\n/).filter(Boolean)
    .map(l => l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop())
    .map(p => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p));
  return { repo: true, branch, upstream, ahead: ahead(root, upstream), dirty, pending: prune(root, readPending(root)), auto: auto(root) };
}

// the same as status(), but the git calls run side by side and the server keeps answering meanwhile (GET /api/git)
const gitAsync = (root, args) => new Promise(ok => require('node:child_process').execFile('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }, (e, out) => ok(e ? null : out)));
async function statusAsync(root) {
  if (await gitAsync(root, ['rev-parse', '--is-inside-work-tree']) === null) return { repo: false };
  const [b, up, pre, st] = await Promise.all([['rev-parse', '--abbrev-ref', 'HEAD'], ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
    ['rev-parse', '--show-prefix'], ['status', '--porcelain', '-uall', '--', '.']].map(a => gitAsync(root, a)));
  let branch = (b || '').trim();
  if (branch === 'HEAD') branch = ((await gitAsync(root, ['rev-parse', '--short', 'HEAD'])) || '').trim();
  const upstream = (up || '').trim(), prefix = (pre || '').trim();
  const dirty = (st || '').split(/\r?\n/).filter(Boolean)
    .map(l => l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop())
    .map(p => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p));
  const range = upstream ? [upstream + '..HEAD'] : ['HEAD', '--not', '--remotes'];
  const log = await gitAsync(root, ['log', '--format=%x1e%H%x1f%s', '--name-only', '-n', '60', ...range]);
  const aheadList = !log ? [] : log.split('\x1e').filter(Boolean).map(block => {
    const [head, ...rest] = block.split('\n');
    const [hash, message] = head.split('\x1f');
    return { hash, message, src: srcOf(message), files: rest.map(s => s.trim()).filter(Boolean) };
  });
  return { repo: true, branch, upstream, ahead: aheadList, dirty, pending: prune(root, readPending(root)), auto: auto(root) };
}

function commitHeld(root, ids, message) {
  const list = readPending(root), pick = list.filter(e => !ids || ids.includes(e.id));
  if (!pick.length) return { ok: false, error: 'none' };
  const files = [...new Set(pick.flatMap(e => e.files))];
  const msg = String(message || '').trim() || 'trinity: ' + pick.map(e => e.what).join(', ');
  const r = require('./flows').commitChangedFiles(root, files.map(f => path.join(root, f)), msg, false, null, { force: true });
  if (r.committed) writePending(root, list.filter(e => !pick.includes(e)));
  return { ok: !!r.committed, ...r, files };
}

function push(root) {
  const st = status(root);
  if (!st.repo) return { ok: false, error: 'repo' };
  try {
    if (st.upstream) git(root, ['push', '-q']);
    else git(root, ['push', '-q', '-u', 'origin', st.branch]);
    return { ok: true, pushed: st.ahead.length };
  } catch (e) { return { ok: false, error: 'push', detail: String(e.stderr || e.message).trim().split('\n').pop() }; }
}

module.exports = { KINDS, DEFAULTS, context, auto, setAuto, allowed, hold, status, statusAsync, commitHeld, push, srcOf };
