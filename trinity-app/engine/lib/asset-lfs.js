'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/**
 * Assets kept "in git LFS" (lib/assets.js, store "lfs"): the file goes into git, but as an LFS
 * pointer. Before the file is placed and committed, its folder and ending get a line in the
 * project's .gitattributes, so the very first commit already goes through LFS (a hook after
 * placing would come too late). Trinity never runs `git lfs install` itself: that changes git's
 * settings on the machine; when LFS is missing it says so and the file goes into git as it is.
 */

const LINE = ' filter=lfs diff=lfs merge=lfs -text';
const git = (root, args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

/** Can this machine store files through LFS here? → { ok, why: '' | 'missing' | 'filter' } */
function ready(root) {
  if (git(root, ['lfs', 'version']) === null) return { ok: false, why: 'missing' };
  if (!git(root, ['config', '--get', 'filter.lfs.clean'])) return { ok: false, why: 'filter' };
  return { ok: true, why: '' };
}

// a .gitattributes pattern: / as separator, spaces written as [[:space:]]
const pattern = (dirRel, ext) => `${String(dirRel).split(path.sep).join('/').replace(/ /g, '[[:space:]]')}/*${ext.toLowerCase()}`;

/** The file's folder and ending through LFS: a line in <root>/.gitattributes (once). → the file, or '' when it was there */
function track(root, dirRel, ext) {
  if (!ext) return '';
  const file = path.join(root, '.gitattributes'), want = pattern(dirRel, ext);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (text.split(/\r?\n/).some(l => l.trim().split(/\s+/)[0] === want && /filter=lfs/.test(l))) return '';
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  fs.writeFileSync(file, (text && !text.endsWith('\n') ? text + eol : text) + want + LINE + eol, 'utf8');
  return file;
}

/** Is this file stored through LFS (git check-attr)? */
function tracked(root, fileRel) {
  const out = git(root, ['check-attr', 'filter', '--', String(fileRel).split(path.sep).join('/')]);
  return !!out && /: filter: lfs$/.test(out);
}

module.exports = { ready, track, tracked, pattern };
