'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * What the drop-in package (pack.js) must never carry: this repository is the DEVELOPMENT version — our own brain and
 * memory, our notes, our names. The package is built from a clean tree (git archive, these paths removed) and checked
 * before it is zipped; any hit stops the build.
 *
 *   DEV_ONLY        paths of the repo that stay home (the setup creates the memory for each project itself)
 *   BRAIN_SHIPS     what of trinity-brain/ is the product — the delivery (paths.deliveredDir) the engine copies into a
 *                   project's brain: the base skills, the skill template, the standard task type. Everything else in
 *                   our brain (our agents, our AI connections, generated overviews) stays home
 *   scan(dir, root) → [{ file, line, what }]  names, e-mails, company addresses, local paths
 *   commitBox(box, { remote, message })   the clean tree as one commit in a fresh git — on top of the release repo's
 *                   main when there is one (its tip is the parent, so `git pull` in a box of the last version fast-forwards),
 *                   else without history → { parent: '' | sha, commit, shallow }
 *
 * Words that are ours beyond the generic patterns sit in <repo>/.ship-guard.json ({ "words": [...] }) and in
 * <repo>/.ship-guard.local.json (gitignored: names that must not even be in the repository). Neither file is shipped —
 * so the list of what to keep out does not travel either.
 */

const DEV_ONLY = [
  'trinity-memory', 'trinity-app/docs', 'trinity-app/engine/test', 'plattform-server', 'notizen', 'entwicklung',
  '.ship-guard.json', '.ship-guard.local.json', 'CLAUDE.md', '.claude', '.cache', '.trinity',
];

// from the kern's suite (setup/core/SUITE.json, lib/core.js): the skill template plus every skill and template it names
const BRAIN_SHIPS = require('./core').shipsPatterns();

// generic: an e-mail (except the kinds that are no one's), a user's own folder on Windows or a Mac
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NOBODY = /@(example\.(com|org|net|test)|[a-z0-9-]+\.example|[a-z0-9-]+\.invalid|anthropic\.com|users\.noreply\.github\.com|localhost)$|^(noreply|no-reply|name|user|max|you|team|git)@/i;
// third-party code keeps its own notices (a licence names its author): no e-mail check there
const VENDOR = /(^|\/)(vendor|node_modules)\//;
const PATHS = /[A-Za-z]:[\\/]+(Users|dev)[\\/]+[A-Za-z]|\/Users\/[a-z][a-z0-9_-]+\//;
const TEXT = /\.(js|mjs|cjs|json|md|txt|html|css|yml|yaml|cmd|sh|ps1|toml|template|core|example|svg)$|^[^.]+$/i;

function words(root) {
  const list = f => { try { return (JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')).words || []).map(String).filter(Boolean); } catch { return []; } };
  return [...list('.ship-guard.json'), ...list('.ship-guard.local.json')];
}

/** Every hit in the text files under dir. */
function scan(dir, root = dir) {
  // a word, or with "re:" a pattern (e.g. "re:\\bacme\\b": the name, not the letters inside another word)
  const own = words(root).map(w => (w.startsWith('re:') ? new RegExp(w.slice(3), 'i') : new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')));
  const hits = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (!['node_modules', '.git'].includes(e.name)) walk(f); continue; }
      if (e.name === '.ship-guard.json' || e.name === '.ship-guard.local.json') continue;
      const rel = path.relative(dir, f).split(path.sep).join('/');
      for (const re of own) if (re.test(rel)) hits.push({ file: rel, line: 0, what: 'blocked word in path' });
      if (!TEXT.test(e.name)) continue;
      let text;
      try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
      if (text.includes('\0')) continue;
      text.split(/\r?\n/).forEach((line, i) => {
        if (line.length > 5000) return;   // encoded data (a face model, a font): letters by chance, no words
        for (const re of own) if (re.test(line)) hits.push({ file: rel, line: i + 1, what: re.source.replace(/\\/g, '') });
        if (!VENDOR.test(rel)) for (const m of line.match(EMAIL) || []) if (!NOBODY.test(m)) hits.push({ file: rel, line: i + 1, what: m });
        if (PATHS.test(line)) hits.push({ file: rel, line: i + 1, what: 'local path' });
      });
    }
  };
  walk(dir);
  return hits;
}

/** Remove the development-only paths from a tree; of trinity-brain/ only what BRAIN_SHIPS names stays. */
function strip(dir) {
  for (const p of DEV_ONLY) fs.rmSync(path.join(dir, p), { recursive: true, force: true });
  const brain = path.join(dir, 'trinity-brain');
  const prune = d => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      const f = path.join(d, e.name), rel = path.relative(brain, f).split(path.sep).join('/');
      if (e.isDirectory()) { prune(f); if (!fs.readdirSync(f).length) fs.rmdirSync(f); }
      else if (!BRAIN_SHIPS.some(re => re.test(rel))) fs.rmSync(f);
    }
  };
  prune(brain);
}

/**
 * The clean tree in `box` as the next version of the release repo. The box gets a fresh git; with a release repo
 * (remote) its main is fetched (only the tip, --depth 1: the box needs the parent, not every version) and becomes the
 * parent of the new commit, whose tree is exactly what lies in the box (an empty index, then add -A: what the last
 * version had and this one has not is gone). The box tracks origin/main, so `git pull` there takes the next version.
 * A release repo that is empty or out of reach: one commit without history, as before (2026-11-25: every version was
 * such a commit, so a box could never pull the next one). Pushing the commit is the publisher's step, never this.
 */
function commitBox(box, { remote = '', message = 'Trinity' } = {}) {
  const { execFileSync } = require('node:child_process');
  const g = args => execFileSync('git', args, { cwd: box, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim();
  g(['init', '--quiet', '-b', 'main']);
  let parent = '';
  if (remote) {
    g(['remote', 'add', 'origin', remote]);
    try {
      g(['fetch', '--quiet', '--depth', '1', 'origin', 'main']);
      parent = g(['rev-parse', 'refs/remotes/origin/main']);
      g(['update-ref', 'refs/heads/main', parent]);
    } catch { parent = ''; }
  }
  g(['add', '-A']);
  g(['-c', 'user.name=Trinity', '-c', 'user.email=noreply@trinity.invalid', 'commit', '--quiet', '-m', message]);
  if (parent) g(['branch', '--quiet', '--set-upstream-to=origin/main', 'main']);
  return { parent, commit: g(['rev-parse', 'HEAD']), shallow: !!parent };
}

module.exports = { DEV_ONLY, BRAIN_SHIPS, scan, strip, commitBox };
