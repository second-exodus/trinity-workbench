'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const paths = require('./paths').paths;
const flows = require('./flows.js');
const pd = require('./project-docs');
const links = require('./doc-links');

/**
 * Ordner-Übersicht (design entwicklung/design/ordner-uebersicht.html): every text file of one folder of the
 * project, opened from a document on the Projekt tab („Ordner ansehen ›“). The folder stays where it is in the
 * repository; Trinity only shows it.
 *
 *   folder(root, dir)                       { dir, files, folders, pattern }
 *   remove(root, dir, files, { commit })    git rm, off the tab, one commit → { commit: hash, broken }
 *   undo(root, hash)                        a new commit that brings back what that commit deleted
 *   create(root, dir, { file, title, template, tab, ai }, { commit })
 *   toTab(root, files, { ai }, { commit })  files on the Projekt tab, one commit
 *
 * Paths are relative to the root (like the tab: "../docs/adr/README.md" when Trinity sits in its own folder).
 * Only files are deleted, never a folder.
 */
const TEXT = /\.(md|markdown|txt)$/i;
const NUMBERED = /^(\d{3,5})-[^/]+\.(md|markdown|txt)$/i;
const DECISIONS = /adr|decision|entscheid/i;

const slash = s => s.split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, f));
/** A folder as one sees it in the repository (from the start folder, never „../“), for commit messages. */
const shown = (root, d) => (slash(path.relative(paths(root).host, path.resolve(root, d || '.'))) || '.') + '/';
const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

/** A folder inside the project, relative to root and ending in "/"; null when it is not one. */
function safeDir(root, want) {
  const r = pd.safeRel(root, String(want || '').replace(/\/+$/, '') || '.');
  if (r === null) return null;
  const abs = path.resolve(root, r);
  try { if (!fs.statSync(abs).isDirectory()) return null; } catch { return null; }
  return r === '' ? '' : r.replace(/\/?$/, '/');
}
const inFolder = (root, dir, f) => {
  const r = pd.safeRel(root, f);
  return r !== null && TEXT.test(r) && slash(path.dirname(path.resolve(root, r))) === slash(path.resolve(root, dir || '.')) ? r : null;
};

/** When each file was last committed: one git log for the folder. */
function lastCommits(abs) {
  const out = {};
  try {
    const log = git(abs, ['log', '--format=%x00%ct', '--name-only', '--relative', '--', '.']);
    let when = 0;
    for (const l of log.split(/\r?\n/)) {
      if (l.startsWith('\0')) { when = Number(l.slice(1)) || 0; continue; }
      if (l && !(l in out)) out[l] = when;
    }
  } catch { /* not in git */ }
  return out;
}

const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
function head(raw) {
  const title = (/^#\s+(.+)$/m.exec(raw) || [])[1] || '';
  const stand = (/^(?:\*\*)?(?:Stand|Status)(?:\*\*)?:\s*(.+)$/im.exec(raw) || [])[1] || '';
  return { title: title.trim(), stand: stand.replace(/\*\*/g, '').trim(), sentence: pd.sentence(String(raw).replace(/^(?:\*\*)?(?:Stand|Status)(?:\*\*)?:.*$/gim, '')) };
}

/** A folder whose files are numbered (NNNN-titel.md) gets the next number; a folder of decisions the template „Entscheidung“. */
function patternOf(dir, names) {
  const nums = names.map(n => NUMBERED.exec(n)).filter(Boolean);
  if (nums.length < 2) return null;
  const width = nums[0][1].length;
  const next = String(Math.max(...nums.map(m => Number(m[1]))) + 1).padStart(width, '0');
  return { numbered: true, next, width, template: DECISIONS.test(dir) ? 'decision' : '' };
}

function folder(root, want) {
  const dir = safeDir(root, want);
  if (dir === null) return { ok: false, error: 'missing' };
  const abs = path.resolve(root, dir || '.');
  let items = [];
  try { items = fs.readdirSync(abs, { withFileTypes: true }); } catch { return { ok: false, error: 'missing' }; }
  const tab = new Map(pd.entries(root).map(e => [path.resolve(root, e.path), e]));
  const when = lastCommits(abs);
  const files = items.filter(it => it.isFile() && TEXT.test(it.name)).map(it => {
    const f = path.join(abs, it.name);
    const e = tab.get(f);
    let mtime = 0;
    try { mtime = Math.round(fs.statSync(f).mtimeMs / 1000); } catch { /* gone */ }
    return { path: rel(root, f), name: it.name, ...head(read(f)), when: when[it.name] || mtime, committed: !!when[it.name], tab: e ? e.id : '', ai: e ? e.ai : false };
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const counts = links.countsIn(root, files.map(f => f.path));
  for (const f of files) f.refs = counts[f.path] || 0;
  const folders = items.filter(it => it.isDirectory() && !it.name.startsWith('.') && it.name !== 'node_modules').map(it => {
    let n = 0;
    try { n = fs.readdirSync(path.join(abs, it.name)).filter(x => TEXT.test(x)).length; } catch { /* unreadable */ }
    return { path: rel(root, path.join(abs, it.name)) + '/', name: it.name, count: n };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, dir, files, folders, pattern: patternOf(dir, files.map(f => f.name)) };
}

/** How many other text files lie beside a document (for its card: „Ordner … · 12 weitere Dateien“). */
function beside(root, file) {
  const r = pd.safeRel(root, file);
  if (r === null) return null;
  const abs = path.dirname(path.resolve(root, r));
  let names = [];
  try { names = fs.readdirSync(abs).filter(x => TEXT.test(x)); } catch { return null; }
  const tab = new Set(pd.entries(root).map(e => path.resolve(root, e.path)));
  const others = names.filter(n => path.join(abs, n) !== path.resolve(root, r));
  return { dir: (rel(root, abs) || '.') + '/', others: others.length, onTab: others.filter(n => tab.has(path.join(abs, n))).length };
}

function remove(root, dir, files, { commit = true } = {}) {
  const d = safeDir(root, dir);
  if (d === null) return { ok: false, error: 'missing' };
  const list = [...new Set((files || []).map(f => inFolder(root, d, f)).filter(Boolean))];
  if (!list.length) return { ok: false, error: 'none' };
  const description = pd.entries(root).find(e => e.id === 'description');
  if (description && list.some(f => path.resolve(root, f) === path.resolve(root, description.path))) return { ok: false, error: 'required' };
  const broken = links.breaking(root, list);
  const gone = new Set(list.map(f => path.resolve(root, f)));
  const before = pd.entries(root);
  const kept = before.filter(e => !gone.has(path.resolve(root, e.path)));
  const touched = list.map(f => path.resolve(root, f));
  if (kept.length !== before.length) { pd.saveEntries(root, kept); touched.push(pd.cfgFile(root), ...pd.syncInstructions(root)); }
  for (const f of list) {
    try { git(root, ['rm', '-q', '--', f]); } catch { /* not in git */ }
    try { fs.unlinkSync(path.resolve(root, f)); } catch { /* gone */ }
  }
  const msg = 'trinity: ' + require('./i18n').commitMsg(root, 'pd.folder.deleted', { n: list.length, dir: shown(root, d) });
  const r = commit ? flows.commitChangedFiles(root, [...new Set(touched)], msg, false) : {};
  let hash = '';
  if (r.committed) { try { hash = git(root, ['rev-parse', 'HEAD']).trim(); } catch { /* no hash */ } }
  return { ok: true, files: list, broken, committed: !!r.committed, commit: hash, error: r.error || null };
}

/** Bring back what one delete commit took: the files, the tab entries and the instructions as they were. */
function undo(root, hash) {
  if (!/^[0-9a-f]{7,40}$/.test(String(hash || ''))) return { ok: false, error: 'commit' };
  // what the commit did, file by file: deleted or changed ones come back from before it, added ones go again
  // paths from the top of the repository: Trinity may sit in a folder of it, the files lie beside it
  let rows, top;
  try {
    top = git(root, ['rev-parse', '--show-toplevel']).trim();
    rows = git(root, ['show', '--name-status', '--format=', '--no-renames', hash]).split(/\r?\n/).filter(Boolean).map(l => l.split('\t'));
  } catch { return { ok: false, error: 'commit' }; }
  if (!rows.length) return { ok: false, error: 'commit' };
  rows = rows.map(([st, name]) => [st, rel(root, path.join(top, name))]);
  const names = rows.map(r => r[1]);
  const back = rows.filter(r => r[0] !== 'A').map(r => r[1]);
  const again = rows.filter(r => r[0] === 'A').map(r => r[1]);
  try {
    if (back.length) git(root, ['checkout', hash + '^', '--', ...back]);
    for (const f of again) { try { git(root, ['rm', '-q', '--', f]); } catch { /* not in git any more */ } try { fs.unlinkSync(path.resolve(root, f)); } catch { /* gone */ } }
  } catch (e) { return { ok: false, error: 'checkout', detail: String(e.stderr || e.message).slice(0, 300) }; }
  const msg = 'trinity: ' + require('./i18n').commitMsg(root, 'pd.folder.undone', { n: names.filter(n => TEXT.test(n)).length });
  const r = flows.commitChangedFiles(root, names.map(n => path.resolve(root, n)), msg, false);
  return { ok: true, files: names, committed: !!r.committed, error: r.error || null };
}

function create(root, dir, { file, title = '', template = '', tab = false, ai = true } = {}, { commit = true } = {}) {
  const d = safeDir(root, dir);
  if (d === null) return { ok: false, error: 'missing' };
  const name = String(file || '').trim();
  if (!name || /[\\/]/.test(name) || name.startsWith('.')) return { ok: false, error: 'name' };
  const r0 = pd.safeRel(root, path.join(d || '.', TEXT.test(name) ? name : name + '.md'));
  if (r0 === null) return { ok: false, error: 'outside' };
  const abs = path.resolve(root, r0);
  if (fs.existsSync(abs)) return { ok: false, error: 'taken' };
  const nm = String(title || '').trim() || name.replace(/\.(md|markdown|txt)$/i, '');
  if (tab) {
    const r = pd.add(root, { kind: 'new', path: r0, name: nm, ai, template }, { commit });
    return r.ok ? { ...r, path: r0 } : r;
  }
  let text = `# ${nm}\n`;
  if (template) {
    try { text = pd.renderData(root, { name: nm, description: '', template, local: [], rules: [], values: {}, extra: '' }); } catch { /* plain heading */ }
  }
  fs.writeFileSync(abs, text, 'utf8');
  const msg = 'trinity: ' + require('./i18n').commitMsg(root, 'pd.folder.created', { name: path.basename(abs), dir: shown(root, d) });
  const r = commit ? flows.saved(root, true, [abs], msg, false) : {};
  return { ok: true, path: r0, committed: !!r.committed, error: r.error || null };
}

function toTab(root, files, { ai = true } = {}, { commit = true } = {}) {
  const list = pd.entries(root);
  const on = new Set(list.map(e => path.resolve(root, e.path)));
  const add = [];
  for (const f of files || []) {
    const r = pd.safeRel(root, f);
    if (r === null || !TEXT.test(r) || on.has(path.resolve(root, r)) || !fs.existsSync(path.resolve(root, r))) continue;
    const nm = head(read(path.resolve(root, r))).title || path.basename(r).replace(/\.(md|markdown|txt)$/i, '');
    let id = flows.toTaskSlug(nm).slice(0, 40) || 'doc', n = 2;
    while ([...list, ...add].some(d => d.id === id)) id = `${flows.toTaskSlug(nm).slice(0, 36) || 'doc'}-${n++}`;
    add.push({ id, name: nm.slice(0, 80), path: r, ai: !!ai });
    on.add(path.resolve(root, r));
  }
  if (!add.length) return { ok: false, error: 'none' };
  pd.saveEntries(root, [...list, ...add]);
  const touched = [pd.cfgFile(root), ...pd.syncInstructions(root)];
  const msg = 'trinity: ' + require('./i18n').commitMsg(root, 'pd.folder.tab', { n: add.length });
  const r = commit ? flows.commitChangedFiles(root, touched, msg, false) : {};
  return { ok: true, added: add.map(a => a.id), committed: !!r.committed, error: r.error || null };
}

module.exports = { folder, beside, remove, undo, create, toTab, patternOf };
