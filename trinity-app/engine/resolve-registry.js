#!/usr/bin/env node
'use strict';

/**
 * resolve-registry.js — put a copy of the catalogue (registry.json) into the local cache.
 *
 * select-discipline.js lists installable disciplines from that cached file. A freshly
 * embedded project carries only the brain and memory folders, not the catalogue, so
 * this script obtains it once and stores it under .cache/registry/.
 *
 * Where the catalogue is taken from, first match wins:
 *   1. --repo <url|path>
 *   2. the environment / project config (see lib/registry-source.js)
 *   3. for the internal catalogue only: a registry already on disk
 *      ($TRINITY_REGISTRY, or trinity-registry/registry.json beside or inside the repo)
 * There is no built-in default address.
 *
 *   node trinity-app/engine/resolve-registry.js [--kind internal|community]
 *        [--repo <url>] [--ref <tag|branch>] [--refresh]
 *
 * Authentication follows lib/git-remote.js (AZURE_DEVOPS_TOKEN / GH_TOKEN, else git's
 * credential helper). Without any, a readable hint is shown instead of git's error.
 */

const fs   = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { hasRemoteAuth, remoteAuthHint, gitAuthEnv, hideSecrets } = require('./lib/git-remote.js');
const { registrySource, cacheFile } = require('./lib/registry-source');

const ROOT = process.cwd(); // the project root: callers start this script there

function parseOptions(argv) {
  const valueOf = name => {
    const at = argv.indexOf(name);
    return at === -1 ? null : argv[at + 1];
  };
  const kind = valueOf('--kind') === 'community' ? 'community' : 'internal';
  return {
    kind,
    source: valueOf('--repo') || registrySource(ROOT, kind) || null,
    ref: valueOf('--ref') || process.env.TRINITY_REGISTRY_REF || 'main',
    refresh: argv.includes('--refresh'),
    target: cacheFile(ROOT, kind),
  };
}

const rel = file => path.relative(ROOT, file);

function store(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
}

/** A registry already sitting on disk (dogfooding next to the registry repo). */
function registryOnDisk() {
  const spots = [
    process.env.TRINITY_REGISTRY || null,
    path.join(ROOT, '..', 'trinity-registry', 'registry.json'),
    path.join(ROOT, 'trinity-registry', 'registry.json'),
  ];
  return spots.find(spot => spot && fs.existsSync(spot)) || null;
}

function isLocalPath(source) {
  return source.startsWith('/') || /^[A-Za-z]:\\/.test(source) || source.startsWith('file://');
}

function copyFromPath(source, target) {
  const bare = source.replace('file://', '');
  const file = bare.endsWith('.json') ? bare : path.join(bare, 'registry.json');
  if (!fs.existsSync(file)) throw new Error(`The local source has no registry.json: ${file}`);
  store(target, fs.readFileSync(file, 'utf8'));
  console.log(`✓ registry taken from the local path ${file}`);
}

/** Shallow clone into a scratch folder; credentials travel via env, never in the URL. */
function cloneFromRemote(url, ref, target) {
  if (!hasRemoteAuth(url)) throw new Error(`Cannot reach the marketplace registry. ${remoteAuthHint(url)}`);

  const scratch = path.join(ROOT, '.cache', 'registry-tmp');
  fs.rmSync(scratch, { recursive: true, force: true });
  try {
    execSync(`git clone --depth 1 --branch "${ref}" "${url}" "${scratch}"`,
      { encoding: 'utf8', stdio: 'pipe', env: gitAuthEnv(url) });
  } catch (err) {
    throw new Error(`Could not fetch the registry from ${url} (ref ${ref}): ${hideSecrets(err.message)}`);
  }

  const cloned = path.join(scratch, 'registry.json');
  if (!fs.existsSync(cloned)) throw new Error(`Fetched registry has no registry.json (ref ${ref}).`);
  store(target, fs.readFileSync(cloned, 'utf8'));
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(`✓ registry fetched from ${url} @ ${ref}`);
  console.log(`  → ${rel(target)}`);
}

function resolve(opts) {
  if (!opts.refresh && fs.existsSync(opts.target)) {
    console.log(`✓ registry already cached: ${rel(opts.target)} (use --refresh to update)`);
    return;
  }

  if (!opts.source) {
    const onDisk = opts.kind === 'internal' ? registryOnDisk() : null;
    if (!onDisk) throw new Error(`No catalogue address set (${opts.kind}). Enter the platform's address in the setup.`);
    store(opts.target, fs.readFileSync(onDisk, 'utf8'));
    console.log(`✓ registry copied from local: ${onDisk}`);
    console.log(`  → ${rel(opts.target)}`);
    return;
  }

  if (isLocalPath(opts.source)) copyFromPath(opts.source, opts.target);
  else cloneFromRemote(opts.source, opts.ref, opts.target);
}

try {
  resolve(parseOptions(process.argv.slice(2)));
} catch (err) {
  console.error(`\n${hideSecrets(err.message)}`);
  process.exit(1);
}
