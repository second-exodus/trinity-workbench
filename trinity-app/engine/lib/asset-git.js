'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { paths } = require('./paths.js');

/**
 * Whether an asset folder is in git (design entwicklung/design/asset-container.html). Trinity does
 * not guess: git says it, with every .gitignore of the project, .git/info/exclude and the global
 * file (`git check-ignore -v`), and which file and line does it. Four states per folder:
 *
 *   git       nothing leaves its files out
 *   team      Trinity's own .gitignore in the folder: the files stay out for everybody,
 *             ASSETS.md and links.md stay in (descriptions and links are shared)
 *   me        an entry in .git/info/exclude: out only on this machine
 *   project   a rule of the project (a .gitignore line) — Trinity never overrides it
 *
 * Writing is only for a project set up with Trinity (its config.json exists); in a project Trinity
 * only looks at, the states are shown, nothing is written.
 */

const KEEP = ['.gitignore', 'ASSETS.md', 'links.md'];
const MARK = '# trinity:assets';
const PROBE = '__trinity_probe__.png';

const slash = p => String(p || '').split(path.sep).join('/');
function git(root, args, input) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], windowsHide: true }); }
function isRepo(root) {
  try { return git(root, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; }
  catch { return false; }   // no git, or not inside a repository
}
const prefixOf = root => { try { return git(root, ['rev-parse', '--show-prefix']).trim(); } catch { return ''; } };
const excludeFile = root => { try { return path.resolve(root, git(root, ['rev-parse', '--git-path', 'info/exclude']).trim()); } catch { return null; } };

/** May Trinity write here? Only into a project set up with it. */
function canWrite(root) { return fs.existsSync(paths(root).projectConfigFile); }

/**
 * The state of folders (relative to the project): { <folder>: { state, source, line, pattern } }.
 * Outside a repository every folder is "git" with repo: false.
 */
function states(root, folders) {
  const out = {};
  const list = [...new Set(folders.map(f => slash(f).replace(/\/+$/, '')).filter(Boolean))];
  if (!list.length) return out;
  if (!isRepo(root)) { for (const f of list) out[f] = { state: 'git', repo: false }; return out; }
  const prefix = prefixOf(root);
  let text = '';
  try { text = git(root, ['check-ignore', '-v', '-n', '--stdin'], list.map(f => f + '/' + PROBE).join('\n') + '\n'); }
  catch (e) { text = String(e.stdout || ''); }
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (const f of list) {
    const l = lines.find(x => x.endsWith('\t' + f + '/' + PROBE)) || '';
    const m = /^(.*?):(\d*):(.*)\t/.exec(l);
    if (!m || !m[1] || m[3].startsWith('!')) { out[f] = { state: 'git' }; continue; }
    const source = slash(m[1]), ln = +m[2] || 0, pattern = m[3];
    if (source === prefix + f + '/.gitignore' && ours(path.join(root, f, '.gitignore'))) out[f] = { state: 'team', source, line: ln, pattern };
    else if (/(^|\/)info\/exclude$/.test(source) && mineInExclude(root, f)) out[f] = { state: 'me', source, line: ln, pattern };
    else out[f] = { state: 'project', source: source.startsWith(prefix) ? source.slice(prefix.length) : source, line: ln, pattern };
  }
  return out;
}

const ours = f => { try { return fs.readFileSync(f, 'utf8').startsWith(MARK); } catch { return false; } };
const blockHead = (root, f) => `${MARK} ${prefixOf(root)}${f}`;
function mineInExclude(root, f) { const x = excludeFile(root); try { return fs.readFileSync(x, 'utf8').split(/\r?\n/).includes(blockHead(root, f)); } catch { return false; } }

function dropExclude(root, f) {
  const x = excludeFile(root);
  let text = ''; try { text = fs.readFileSync(x, 'utf8'); } catch { return; }
  const head = blockHead(root, f), lines = text.split(/\r?\n/), out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === head) { while (i + 1 < lines.length && lines[i + 1] && !lines[i + 1].startsWith('#')) i++; continue; }
    out.push(lines[i]);
  }
  fs.writeFileSync(x, out.join('\n'));
}

/**
 * Set a folder to git | team | me. → { ok, state, written: [abs], tracked: [rel] } or { ok: false, error }
 * tracked: files of the folder git already has — leaving them out does not take them out of it.
 */
function set(root, folder, mode) {
  const f = slash(folder).replace(/\/+$/, '');
  if (!['git', 'team', 'me'].includes(mode)) return { ok: false, error: 'mode' };
  if (!canWrite(root)) return { ok: false, error: 'view' };
  if (!isRepo(root)) return { ok: false, error: 'repo' };
  const now = states(root, [f])[f] || { state: 'git' };
  if (now.state === 'project') return { ok: false, error: 'locked', ...now };
  const dir = path.join(root, f), gi = path.join(dir, '.gitignore'), written = [];
  // first take out what Trinity wrote before
  if (ours(gi)) { fs.unlinkSync(gi); written.push(gi); }
  dropExclude(root, f);
  if (mode === 'team') {
    mkdirp(dir);
    fs.writeFileSync(gi, [MARK + ' — ' + 'files stay out of git, descriptions and links stay in', '*', ...KEEP.map(k => '!' + k), ''].join('\n'), 'utf8');
    if (!written.includes(gi)) written.push(gi);
  }
  if (mode === 'me') {
    const x = excludeFile(root), p = '/' + prefixOf(root) + f;
    mkdirp(path.dirname(x));
    let text = ''; try { text = fs.readFileSync(x, 'utf8'); } catch { /* new */ }
    fs.writeFileSync(x, (text.trimEnd() ? text.trimEnd() + '\n' : '') + [blockHead(root, f), p + '/*', ...KEEP.map(k => `!${p}/${k}`)].join('\n') + '\n');
  }
  return { ok: true, state: states(root, [f])[f].state, written, tracked: mode === 'git' ? [] : tracked(root, f) };
}

/** Files of a folder git has, without the ones that stay in. */
function tracked(root, folder) {
  try {
    return git(root, ['ls-files', '--', slash(folder)]).split(/\r?\n/).filter(Boolean)
      .map(x => slash(path.relative(root, path.resolve(root, x)))).filter(x => !KEEP.includes(path.basename(x)));
  } catch { return []; }
}

/**
 * Take a folder's files out of git's index (they stay on disk) and commit only that. The history
 * keeps them; this does not clean it. → { ok, removed: [rel], committed }
 */
function untrack(root, folder, message) {
  if (!canWrite(root)) return { ok: false, error: 'view' };
  const files = tracked(root, folder);
  if (!files.length) return { ok: true, removed: [], committed: false };
  const prefix = prefixOf(root);
  const staged = git(root, ['diff', '--name-only', '--cached']).split(/\r?\n/).filter(Boolean);
  if (staged.some(s => !files.some(m => s === prefix + m))) return { ok: false, error: 'staged' };
  git(root, ['rm', '--cached', '-q', '--', ...files]);
  git(root, ['commit', '--quiet', '-m', require('./puzzle-rules').ownCommit(root, message)]);
  return { ok: true, removed: files, committed: true };
}

/**
 * The versions of one file (relative to the project), newest first: the commits that changed it.
 * → [{ hash, short, date, subject }] (empty outside git or for a file git never had)
 */
function versions(root, file, max = 30) {
  const f = slash(file).replace(/^\/+/, '');
  if (!f || f.split('/').includes('..')) return [];
  try {
    return git(root, ['log', '--follow', '-n', String(max), '--format=%H%x09%cI%x09%s', '--', f]).split('\n').filter(Boolean).map(l => {
      const [hash, date, ...rest] = l.split('\t');
      return { hash, short: hash.slice(0, 7), date, subject: rest.join('\t') };
    });
  } catch { return []; }
}

/** One file as it was in a commit (a hash from versions()); null when git has nothing there. */
function fileAt(root, file, hash) {
  const f = slash(file).replace(/^\/+/, '');
  if (!/^[0-9a-f]{7,40}$/i.test(String(hash || '')) || !f || f.split('/').includes('..')) return null;
  // --follow: the file may have had another name in that commit
  // git log names paths from the top of the repository, "./" from the project folder
  let at = './' + f;
  try {
    const names = git(root, ['log', '--follow', '--name-only', '--format=%H', '--', f]).split('\n').filter(Boolean);
    const i = names.findIndex(x => /^[0-9a-f]{40}$/.test(x) && x.startsWith(hash.toLowerCase()));
    if (i >= 0 && names[i + 1] && !/^[0-9a-f]{40}$/.test(names[i + 1])) at = names[i + 1];
  } catch { /* as named */ }
  try { return execFileSync('git', ['show', `${hash}:${at}`], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, maxBuffer: 32 * 1024 * 1024 }); } catch { return null; }
}

module.exports = { states, set, tracked, untrack, canWrite, versions, fileAt, KEEP, MARK };
