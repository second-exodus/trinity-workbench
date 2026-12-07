'use strict';

/**
 * siblings.js — the other repos of the company this project knows from trinity-memory/place.yaml (`siblings:` = the same
 * unit, e.g. mnemorya-design, mnemorya-docs; `elsewhere:` = other units), and where each one lies on this computer.
 * The one place that finds them: tasks across repos (lib/task-repos.js, `node trinity.js task repos`) and the sibling
 * libraries in Memory › Artifacts (lib/asset-siblings.js, `node trinity.js asset siblings`). Described in
 * docs/nachbar-repos.md.
 *
 *   list(root)            → [{ name, about, group: 'sibling' | 'elsewhere' | 'mapped', dir, workbench, via, url }]
 *   find(root, name)      → one of them | null when the name is not known at all
 *                           dir: the repo's folder on this computer, or null; workbench: its Trinity folder (the one with
 *                           trinity.config.json: the repo itself, trinity-workbench/ or trinity/), or null; url: the
 *                           repo on GitHub (place.yaml `org:`), also when it does not lie here, '' without org
 *   setPath(name, dir, root?) → the person's entry for this computer (dir '' takes it away); never written into a repo.
 *                           Refused: no such folder ('missing'), a folder that is not that repo ('other': its place.yaml
 *                           does not say `repo: <name>`), with root the project itself ('self', also by a link)
 *   own(root)             → the project's own repo name (place.yaml `repo:`), or ''
 *
 * A folder counts as the repo <name> only when its workbench's place.yaml says `repo: <name>`, and never when its real
 * path is the project's start folder (e.g. a company folder where <name> is only a link to the project). Looked for (via):
 *   'mapping'  the person's entry for this computer: <TRINITY_HOME | ~/.trinity>/repos.json → repos: { name: dir }
 *              (clones lie wherever a person put them; worktrees lie elsewhere anyway); an older entry in
 *              ~/.trinity/config.json → repos moves there by itself
 *   'near'     next to a repo of those entries (<its folder>/../<name>): one entry finds the others of the company's
 *              folder, also when the core lies elsewhere (e.g. the core in ~/work/app, its siblings in ~/company/)
 *   'next-to'  <host>/../<name>: the company's repos cloned side by side
 * A name only in the entries (not in place.yaml) is found too (group 'mapped').
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const reposFile = () => path.join(home(), 'repos.json');
// the file the person's entries live in (the name stays for the callers of the first version)
const homeConfig = reposFile;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const isDir = d => fs.statSync(d, { throwIfNoEntry: false })?.isDirectory() === true;
const real = d => { try { return fs.realpathSync(d); } catch { return path.resolve(d); } };

const unquote = s => {
  const v = String(s || '').trim();
  if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return v.replace(/\s+#.*$/, '');
};

/** A place.yaml's text, only what names repos: { repo, org, siblings: { name: about }, elsewhere: { name: about } } — no YAML library. */
function parsePlace(text) {
  const out = { repo: '', org: '', siblings: {}, elsewhere: {} };
  let top = '';
  for (const raw of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(#|$)/.test(raw)) continue;
    const t = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw);
    if (t) { top = t[1]; if (top === 'repo' || top === 'org') out[top] = unquote(t[2]); continue; }
    const c = /^ {2}([A-Za-z0-9][\w.-]*):\s*(.*)$/.exec(raw);
    if (c && (top === 'siblings' || top === 'elsewhere')) out[top][c[1]] = unquote(c[2]);
  }
  return out;
}
const placeIn = wb => { try { return parsePlace(fs.readFileSync(path.join(paths(wb).memoryDir, 'place.yaml'), 'utf8')); } catch { return null; } };
/** This project's place.yaml. */
const place = root => placeIn(root) || parsePlace('');
const own = root => place(root).repo;

/** The Trinity folder of a repo: the folder itself, trinity-workbench/ or trinity/ — the one with trinity.config.json. */
function workbenchOf(dir) {
  if (!dir) return null;
  for (const d of [dir, path.join(dir, 'trinity-workbench'), path.join(dir, 'trinity')]) if (fs.existsSync(path.join(d, 'trinity.config.json'))) return d;
  return null;
}
/** Is this folder the repo `name`? Its workbench's place.yaml says so. */
function isRepo(dir, name) {
  if (!isDir(dir)) return false;
  const wb = workbenchOf(dir), p = wb ? placeIn(wb) : null;
  return !!p && p.repo === name;
}

/**
 * The person's entries: { name: dir }. An entry of the first version (~/.trinity/config.json → repos) moves to
 * repos.json once (an entry already there wins), and config.json keeps everything else.
 */
function mapping() {
  const mine = readJson(reposFile()), repos = mine.repos && typeof mine.repos === 'object' ? { ...mine.repos } : {};
  const cfgFile = path.join(home(), 'config.json'), cfg = readJson(cfgFile);
  if (cfg.repos && typeof cfg.repos === 'object') {
    for (const [k, v] of Object.entries(cfg.repos)) if (NAME.test(k) && typeof v === 'string' && !(k in repos)) repos[k] = v;
    try {
      fs.mkdirSync(home(), { recursive: true });
      fs.writeFileSync(reposFile(), JSON.stringify({ ...mine, repos }, null, 2) + '\n', 'utf8');
      delete cfg.repos;
      fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    } catch { /* read again next time */ }
  }
  return repos;
}

/** Where the repo `name` lies here. → { dir, via } (both null when not here) */
function locate(root, name) {
  const host = paths(root).host, self = real(host), mine = mapping();
  const ok = d => isRepo(d, name) && real(d) !== self;
  const m = mine[name];
  if (typeof m === 'string' && m.trim() && ok(m)) return { dir: path.resolve(m), via: 'mapping' };
  for (const v of Object.values(mine)) {
    if (typeof v !== 'string' || !v.trim()) continue;
    const near = path.resolve(path.dirname(path.resolve(v)), name);
    if (ok(near)) return { dir: near, via: 'near' };
  }
  const next = path.resolve(host, '..', name);
  if (ok(next)) return { dir: next, via: 'next-to' };
  return { dir: null, via: null };
}

function entry(root, name, about, group, org) {
  const { dir, via } = locate(root, name);
  return { name, about: about || '', group, dir, workbench: workbenchOf(dir), via, url: org ? `https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(name)}` : '' };
}

function list(root) {
  const p = place(root), seen = new Set(), out = [];
  for (const [group, items] of [['sibling', p.siblings], ['elsewhere', p.elsewhere]]) {
    for (const [name, about] of Object.entries(items)) { if (seen.has(name) || name === p.repo) continue; seen.add(name); out.push(entry(root, name, about, group, p.org)); }
  }
  for (const name of Object.keys(mapping())) if (!seen.has(name) && NAME.test(name) && name !== p.repo) { seen.add(name); out.push(entry(root, name, '', 'mapped', p.org)); }
  return out;
}

function find(root, name) {
  const n = String(name || '').trim().toLowerCase();
  if (!NAME.test(n)) return null;
  return list(root).find(x => x.name === n) || null;
}

function setPath(name, dir, root) {
  const n = String(name || '').trim().toLowerCase();
  if (!NAME.test(n)) return { ok: false, error: 'name' };
  const abs = dir ? path.resolve(String(dir).replace(/^~(?=$|[\\/])/, os.homedir())) : '';
  if (abs && !isDir(abs)) return { ok: false, error: 'missing' };
  if (abs && root && real(abs) === real(paths(root).host)) return { ok: false, error: 'self' };
  if (abs && !isRepo(abs, n)) return { ok: false, error: 'other' };
  const repos = mapping(), data = readJson(reposFile());
  if (abs) repos[n] = abs; else delete repos[n];
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(reposFile(), JSON.stringify({ ...data, repos }, null, 2) + '\n', 'utf8');
  return { ok: true, file: reposFile() };
}

module.exports = { list, find, setPath, own, place, parsePlace, workbenchOf, isRepo, homeConfig, reposFile };
