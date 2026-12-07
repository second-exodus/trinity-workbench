#!/usr/bin/env node
'use strict';

/**
 * resolve-workspaces.js — fetch the work areas a project uses into a local cache
 *
 * Reads workAreas from the project's workbench.json and makes sure each active one is present
 * under .cache/sources/<name with "/" → "-">@<ref>/. apply-workspaces.js installs from there.
 *
 *   node trinity-app/engine/resolve-workspaces.js [--refresh-all] [--refresh <name>] [--allow-floating]
 *
 *   --refresh-all      fetch every area again, even when the cache looks fine
 *   --refresh <name>   fetch just that area again
 *   --allow-floating   accept a branch name as ref (normally only version tags or SHAs)
 *
 * One entry of workAreas:
 *   name     id of the area, e.g. "testing/core"
 *   repo     git remote URL
 *   ref      pinned tag or SHA, e.g. "testing-core-v1.0.0"
 *   path     optional sub-folder; only that folder is checked out (sparse) and becomes the cache
 *   commit   written back by this script, used to tell whether the cache is still current
 *   status   "enabled" (default) or "disabled"
 * The file's "assistant" field (default "claude-code") is read by apply-workspaces.js, not here.
 *
 * After fetching, each area's bundle.json "requires" map (name → semver range) is checked
 * against the versions of the other cached areas.
 *
 * Credentials come from lib/git-remote.js: AZURE_DEVOPS_TOKEN / GH_TOKEN go to git through the
 * process environment only (never into a URL); without them git's own credential helper
 * (e.g. Git Credential Manager with browser sign-in) is used.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { hasRemoteAuth, remoteAuthHint, gitAuthEnv, hideSecrets, cleanCachedRemotes } = require('./lib/git-remote.js');

const HERE = process.cwd();
// lib/paths honours memoryDir from trinity.config.json (trinity-memory/ by default)
const WORKBENCH = require('./lib/paths').paths(HERE).workbenchFile;
// areas this person declined under Einstellungen › Teilen are not fetched on this machine
const DECLINED = require('./lib/sharing').loadPersonalSettings(HERE).skipAreas;
const SOURCES = path.join(HERE, '.cache', 'sources');

/** Command line → { all, only, floating }. */
function readFlags(argv) {
  const at = argv.indexOf('--refresh');
  return {
    all: argv.includes('--refresh-all'),
    only: at < 0 ? null : argv[at + 1],
    floating: argv.includes('--allow-floating'),
  };
}
const FLAGS = readFlags(process.argv.slice(2));

const git = (dir, gitArgs, env) =>
  execSync(`git -C "${dir}" ${gitArgs}`, { encoding: 'utf8', stdio: 'pipe', ...(env ? { env } : {}) }).trim();

const cacheFolder = area => path.join(SOURCES, `${area.name.split('/').join('-')}@${area.ref}`);
const bundleFile = dir => path.join(dir, 'bundle.json');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const isActive = area => area.status !== 'disabled' && !DECLINED.includes(area.name);

/**
 * A ref counts as pinned when it carries a version (two numbers joined by a dot, anywhere in it)
 * or looks like a commit hash (7–40 lowercase hex chars). Anything else is a moving branch.
 */
function floats(ref) {
  const versioned = /\d+\.\d+/.test(ref);
  const hash = /^[0-9a-f]{7,40}$/.test(ref);
  return !(versioned || hash);
}

/** The cache is usable when it has a bundle.json and sits on the commit workbench.json recorded. */
function cacheIsCurrent(area, dir) {
  if (!area.commit || !fs.existsSync(bundleFile(dir))) return false;
  let head = null;
  try { head = git(dir, 'rev-parse HEAD'); } catch { /* not a usable checkout */ }
  return head === area.commit;
}

/**
 * Only `area.path` is wanted: check out just that folder, then lift it up so the cache folder
 * holds its content directly. Sparse caches are recorded with the commit "sparse".
 */
function fetchSparse(area, dir, env) {
  fs.mkdirSync(dir, { recursive: true }); // empty repo to sparse-checkout into
  try {
    git(dir, 'init');
    git(dir, `remote add origin "${area.repo}"`);
    git(dir, 'config core.sparseCheckout true');
    fs.writeFileSync(path.join(dir, '.git', 'info', 'sparse-checkout'), `${area.path}/\n`, 'utf8');
    git(dir, `fetch --depth 1 origin "${area.ref}"`, env);
    git(dir, 'checkout FETCH_HEAD');

    const inner = path.join(dir, area.path);
    if (fs.existsSync(inner)) {
      const parked = `${dir}__tmp`;
      fs.renameSync(inner, parked);
      fs.rmSync(dir, { recursive: true });
      fs.renameSync(parked, dir);
    }
  } catch (err) {
    throw new Error(`Sparse-checkout failed for ${area.name}@${area.ref}: ${hideSecrets(err.message)}`);
  }
  return 'sparse';
}

/** The whole repository at `ref`, shallow. → the checked-out commit */
function fetchFull(area, dir, env) {
  try {
    execSync(`git clone --depth 1 --branch "${area.ref}" "${area.repo}" "${dir}"`, { encoding: 'utf8', stdio: 'pipe', env });
  } catch (err) {
    throw new Error(`Clone failed for ${area.name}@${area.ref}: ${hideSecrets(err.message)}`);
  }
  return git(dir, 'rev-parse HEAD');
}

/** Replace the cache folder of `area` with a fresh copy. → commit to record */
function fetchArea(area, dir) {
  if (!hasRemoteAuth(area.repo)) throw new Error(`${area.name}: ${remoteAuthHint(area.repo)}`);
  // credentials live in the git process's environment, so .git/config never sees a token
  const env = gitAuthEnv(area.repo);
  fs.rmSync(dir, { force: true, recursive: true });
  return area.path ? fetchSparse(area, dir, env) : fetchFull(area, dir, env);
}

/** semver from Trinity's own node_modules — loaded only when some bundle declares requires. */
function loadSemver() {
  try {
    return require(path.join(__dirname, '..', 'node_modules', 'semver'));
  } catch {
    throw new Error('semver not installed — required to check WA dependencies.\n  Run: npm install  (in trinity-brain/)');
  }
}

/** Every dependency named in the area's bundle.json must be declared, cached and in range. */
function verifyRequires(area, all) {
  const own = bundleFile(cacheFolder(area));
  if (!fs.existsSync(own)) throw new Error(`bundle.json missing in ${area.name} (${cacheFolder(area)})`);
  const needs = readJson(own).requires;
  if (!needs) return;

  const semver = loadSemver();
  for (const [dep, range] of Object.entries(needs)) {
    const provider = all.find(a => a.name === dep);
    if (!provider) {
      throw new Error(`ERROR: ${area.name} requires "${dep}" — not in workbench.json\n  Fix: add WA "${dep}" to workbench.json`);
    }
    const depBundle = bundleFile(cacheFolder(provider));
    if (!fs.existsSync(depBundle)) {
      throw new Error(`bundle.json for dependency "${dep}" not in cache — resolve it first`);
    }
    const have = readJson(depBundle).version;
    if (semver.satisfies(have, range)) continue;
    throw new Error([
      `ERROR: ${area.name} requires ${dep} ${range}`,
      `       Installed: ${dep} ${have}`,
      `  Fix A: update ${dep}  →  node trinity-app/engine/resolve-workspaces.js --refresh ${dep}`,
      `  Fix B: downgrade ${area.name} (choose an older ref in workbench.json)`,
    ].join('\n'));
  }
}

/** Bring one area's cache up to date. → true when its recorded commit changed */
function ensureArea(area) {
  if (area.status === 'disabled') {
    console.log(`⊘  ${area.name} (disabled)`);
    return false;
  }
  if (DECLINED.includes(area.name)) {
    console.log(`⊘  ${area.name} (not for you — Einstellungen › Teilen)`);
    return false;
  }
  if (!FLAGS.floating && floats(area.ref)) {
    console.error(`\n⚠  ${area.name}: ref "${area.ref}" is not a pinned tag/SHA.`);
    console.error('   Use --allow-floating to proceed anyway.');
    process.exit(1);
  }

  const dir = cacheFolder(area);
  const forced = FLAGS.all || FLAGS.only === area.name;
  if (!forced && cacheIsCurrent(area, dir)) {
    console.log(`✓  ${area.name}@${area.ref} (cached)`);
    return false;
  }

  const sub = area.path ? ` [path: ${area.path}]` : '';
  process.stdout.write(`↓  ${area.name}@${area.ref}${sub} ...`);
  const commit = fetchArea(area, dir);
  process.stdout.write(` ${String(commit).slice(0, 8)}\n`);
  if (area.commit === commit) return false;
  area.commit = commit;
  return true;
}

function main() {
  if (!fs.existsSync(WORKBENCH)) {
    console.error(`workbench.json not found: ${WORKBENCH}`);
    process.exit(1);
  }
  const workbench = readJson(WORKBENCH);
  const areas = workbench.workAreas ?? [];
  if (!areas.length) {
    console.log('workbench.json lists no work areas, so there is nothing to fetch.');
    return;
  }

  fs.mkdirSync(SOURCES, { recursive: true });
  // caches made by older versions may still hold a token in their remote URL
  for (const dir of cleanCachedRemotes(SOURCES)) {
    console.log(`🧹 removed a stored access token from ${path.relative(HERE, dir)}/.git/config`);
  }

  // first every cache, then the dependency check, which looks across caches
  let dirty = false;
  for (const area of areas) dirty = ensureArea(area) || dirty;
  for (const area of areas.filter(isActive)) verifyRequires(area, areas);

  if (dirty) {
    fs.writeFileSync(WORKBENCH, JSON.stringify(workbench, null, 2) + '\n', 'utf8');
    console.log('\n✎  commit SHAs written back to workbench.json');
  }
  console.log('\n✅ resolve-workspaces finished');
}

function runOrExit() {
  try {
    main();
  } catch (problem) {
    console.error(`\n${hideSecrets(problem.message)}`);
    process.exitCode = 1;
  }
}

runOrExit();
