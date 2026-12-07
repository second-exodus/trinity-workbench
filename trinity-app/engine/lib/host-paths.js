'use strict';

const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * Paths and globs between the two folders of a project (lib/paths.js): Trinity's own folder (root) and the start
 * folder (host: where the AI starts and the code lives). They are one folder unless Trinity sits in its own folder
 * (hostDir ".."). Module paths are written from Trinity's folder ("../apps/mobile/src"), the applies of rule sets and
 * conventions from the start folder ("apps/mobile/src/**"); comparing them needs both on one side.
 *
 *   hostGlob(root, g)   a path or glob as seen from the start folder. One that starts with "../" was written from
 *                       Trinity's folder and is moved over; any other already is from the start folder and is only
 *                       checked. null when it leads outside the start folder (or is absolute).
 *   rootGlob(root, g)   the other way: a start-folder glob as seen from Trinity's folder ("apps/**" → "../apps/**"),
 *                       the way module paths and the registry (registry.codeFiles) read paths.
 *   fromRoot(root, g)   a path written from Trinity's folder (a module path, always) as seen from the start folder;
 *                       null when outside.
 *   stem(g)             the fixed start of a glob, before its first wildcard, without a trailing slash.
 *   overlaps(a, b)      do two start-folder globs reach the same files? Compared by their fixed folders, whole
 *                       segments only ("apps/web" and "apps/web-app/**" do not); a glob without a fixed folder ("**")
 *                       overlaps nothing, it is no hint.
 *
 * A path that starts with "!" takes files out again (module paths, registry.pathRules). It keeps its "!" both ways;
 * one without a fixed folder ("!**" + "/__tests__/**") means anywhere and stays as it is. It overlaps nothing: what a
 * module leaves out is no hint for a rule set.
 */

const WILD = /[*?{[]/;
const slash = p => p.split(path.sep).join(path.posix.sep);
const tidy = g => String(g ?? '').trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');

const stem = g => tidy(g).split(WILD)[0].replace(/\/+$/, '');

/** "a/b/**" → ["a/b/", "**"], "a/b" → ["a/b", ""]: the fixed folders and the rest with the wildcards. */
function cut(g) {
  const i = g.search(WILD);
  if (i < 0) return [g, ''];
  const k = g.lastIndexOf('/', i) + 1;
  return [g.slice(0, k), g.slice(k)];
}

const join = (back, rest) => (back && rest ? back + '/' + rest : back || rest);

function toHost(root, g, fromRoot) {
  const s = tidy(g);
  if (!s || path.isAbsolute(s) || /^[a-z]:/i.test(s)) return null;
  const host = paths(root).host;
  const [fixed, rest] = cut(s);
  const from = fromRoot || s === '..' || s.startsWith('../') ? root : host;
  const back = slash(path.relative(host, path.resolve(from, fixed || '.')));
  if (back === '..' || back.startsWith('../') || path.isAbsolute(back)) return null;
  return join(back, rest) || '**';
}
// "!…": the same way, the "!" kept; without a fixed folder it means anywhere and stays as it is
const notted = (g, fn) => { const s = tidy(g); if (!s.startsWith('!')) return fn(s); const x = tidy(s.slice(1)); if (!x) return null; if (!stem(x)) return '!' + x; const r = fn(x); return r === null ? null : '!' + r; };
const hostGlob = (root, g) => notted(g, x => toHost(root, x, false));
const fromRoot = (root, g) => notted(g, x => toHost(root, x, true));

/** The fixed folders of a glob ("a/b/c*" → "a/b"); a plain path stays whole. */
const folder = g => cut(tidy(g))[0].replace(/\/+$/, '');

function overlaps(a, b) {
  if (tidy(a).startsWith('!') || tidy(b).startsWith('!')) return false;
  const x = folder(a), y = folder(b);
  return !!x && !!y && (x === y || x.startsWith(y + '/') || y.startsWith(x + '/'));
}

function rootGlob(root, g) {
  return notted(g, x => rootOf(root, x));
}
function rootOf(root, g) {
  const s = tidy(g);
  const [fixed, rest] = cut(s);
  const back = slash(path.relative(path.resolve(root), path.resolve(paths(root).host, fixed || '.')));
  return join(back, rest) || '.';
}

module.exports = { hostGlob, rootGlob, fromRoot, stem, folder, overlaps };
