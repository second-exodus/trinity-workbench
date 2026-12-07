'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');

/**
 * Live updates for the workbench: watch the project and say what a change means.
 *
 *   'code' → the workbench itself changed (ui/, locales/): the page renews it.
 *   'data' → memory, brain or .claude/ changed (a task moved, a skill was
 *            added, the AI wrote a file): the open view fetches its data again.
 *   null   → nothing the workbench shows (node_modules, .git, engine scripts …).
 *
 *   'history' → a line was added to a session in .cache/history (lib/history.js):
 *            the Live tab fetches that session again.
 *
 * The server sends these as events on /api/live; changes arriving close
 * together are bundled into one event. A 'code' event names the changed files
 * (relative to the project), so the page can swap a stylesheet or reload texts
 * in place instead of reloading.
 */

const IGNORE = /(^|[\\/])(node_modules|\.git|\.cache|dist|test-results|playwright-report)([\\/]|$)/;

const inside = (dir, abs) => {
  const r = path.relative(dir, abs);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
};

function classify(root, file) {
  const p = paths(root);
  const abs = path.resolve(root, file);
  if (inside(require('./history').dirOf(root), abs)) return 'history';
  if (IGNORE.test(path.relative(root, abs))) return null;
  if (inside(p.uiDir, abs) || inside(p.localesDir, abs)) return 'code';
  if (inside(p.scriptsDir, abs)) return null;   // server code: needs a restart, not a reload
  if (inside(p.memoryDir, abs) || inside(p.brainDir, abs) || inside(path.join(root, '.claude'), abs)) return 'data';
  const base = path.relative(root, abs);
  if (base === 'trinity.config.json' || base === '.env') return 'data';
  return null;
}

/** Watch the project; onChange('code' | 'data', codeFiles) after each burst of changes. Returns stop(). */
function watch(root, onChange, { delay = 250 } = {}) {
  const p = paths(root);
  const verlaufDir = require('./history').dirOf(root);
  try { fs.mkdirSync(verlaufDir, { recursive: true }); } catch { /* then no live Verlauf */ }
  const dirs = [p.memoryDir, p.brainDir, p.uiDir, p.localesDir, path.join(root, '.claude'), verlaufDir];
  const watchers = new Map();
  let pending = new Set(), files = new Set(), timer = null;

  // Windows also reports reads (last-access time) as changes, on folders and on files.
  // A change counts only if a file is gone, or its content or time stamp is new.
  const since = Date.now(), stamps = new Map();
  const real = abs => {
    let st;
    try { st = fs.statSync(abs); } catch { return true; }   // deleted or renamed away
    if (st.isDirectory()) return false;                      // its files report themselves
    const stamp = `${st.mtimeMs}:${st.size}`, before = stamps.get(abs);
    stamps.set(abs, stamp);
    return before === undefined ? st.mtimeMs >= since : before !== stamp;
  };

  const fire = () => {
    timer = null;
    const kinds = pending, changed = [...files]; pending = new Set(); files = new Set();
    if (kinds.has('code') || kinds.has('data')) onChange(kinds.has('code') ? 'code' : 'data', changed);
    if (kinds.has('history')) onChange('history', []);
  };
  const handle = dir => (_event, name) => {
    if (!name) return;
    if (dir === root) arm();   // a watched folder may just have been created
    const abs = path.join(dir, String(name));
    const kind = classify(root, abs);
    if (!kind || !real(abs)) return;
    pending.add(kind);
    if (kind === 'code') files.add(path.relative(root, abs).split(path.sep).join('/'));
    clearTimeout(timer);
    timer = setTimeout(fire, delay);
  };
  // a watched folder that goes away (deleted, replaced by an update) makes its watcher report an error: without a
  // handler that error ends the whole server. The watcher closes; arm() sets it up again once the folder is back.
  const guard = (dir, w) => { w.on('error', () => { try { w.close(); } catch { /* gone */ } watchers.delete(dir); setTimeout(arm, 1000); }); return w; };
  function arm() {
    for (const dir of dirs) {
      if (watchers.has(dir) || !fs.existsSync(dir)) continue;
      try { watchers.set(dir, guard(dir, fs.watch(dir, { recursive: true }, handle(dir)))); } catch { /* not watchable here */ }
    }
  }

  arm();
  try { watchers.set(root, guard(root, fs.watch(root, handle(root)))); } catch { /* no live updates */ }
  return () => { clearTimeout(timer); for (const w of watchers.values()) w.close(); };
}

module.exports = { classify, watch };
