#!/usr/bin/env node
'use strict';

/**
 * trinity.js — the root-level front door to every engine script.
 *
 * Skills, docs and the UI call `node trinity.js <script> [args…]` rather than a
 * hard-coded path such as `node trinity-app/engine/scan-coverage.js`. Where the
 * engine actually sits depends on how Trinity was installed:
 *
 *   trinity-app/engine            vendored copy (the dev repo)
 *   .trinity/trinity-app/engine   nested clone, updated with `git pull`
 *   <brainDir>/engine | scripts   historic layouts, program inside the brain
 *
 * trinity.config.json names the folders (appDir, brainDir); this file sits beside
 * it and therefore is the one fixed point from which the real script is found.
 *
 * Because every run goes through here, this is also where setup steps are logged
 * to the ledger — no matter whether a person, the assistant or the UI started
 * the step, and without each script having to do it.
 *
 *   node trinity.js <script-name> [args...]
 *   node trinity.js sync-skills --dry-run   (flags go straight through)
 *   node trinity.js status | doctor | ui
 *
 * The child's exit code becomes ours.
 */

const fs   = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// This file lives next to trinity.config.json, so its directory is the project root —
// even when invoked from a parent folder as `node trinity-workbench/trinity.js …`.
const ROOT = __dirname;

/** Folder names from the project config, with the vendored defaults as fallback. */
function readLayout(root) {
  const layout = { appDir: 'trinity-app', brainDir: 'trinity-brain' };
  let cfg = null;
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(root, 'trinity.config.json'), 'utf8'));
  } catch {
    return layout; // not configured yet
  }
  if (cfg.appDir) layout.appDir = cfg.appDir;
  if (cfg.brainDir) layout.brainDir = cfg.brainDir;
  return layout;
}

/**
 * First existing engine folder. Current home is <appDir>/engine (since 2026-10-19);
 * earlier the program lived in the brain as engine/, and before 2026-10-16 as scripts/.
 */
function locateEngine(root, { appDir, brainDir }) {
  const preferred = path.join(root, appDir, 'engine');
  const candidates = [preferred, path.join(root, brainDir, 'engine'), path.join(root, brainDir, 'scripts')];
  return candidates.find(dir => fs.existsSync(dir)) || preferred;
}

function printUsageAndExit() {
  console.error('usage: node trinity.js <script> [arguments…]');
  console.error('  for example  node trinity.js status   # how far along is this project?');
  console.error('               node trinity.js doctor   # is everything in place to run?');
  console.error('               node trinity.js ui       # do the setup in the browser');
  process.exit(2);
}

// Scripts that count as a setup step, keyed by base name. Anything missing here
// (scan-tests, coverage-gap, …) runs normally but leaves no ledger entry.
const SETUP_STEPS = new Map([
  ['bootstrap', 'bootstrap'],
  ['init-project', 'init'],
  ['resolve-registry', 'catalogue'],
  ['resolve-workspaces', 'resolve'],
  ['apply-workspaces', 'apply'],
  ['sync-skills', 'sync'],
]);

function optionValue(args, opt) {
  const at = args.indexOf(opt);
  return at === -1 ? null : args[at + 1];
}

/** The ledger step a call stands for, or null when it is not a setup step. */
function ledgerStepFor(base, args) {
  switch (base) {
    case 'select-discipline': {
      if (args.includes('--list')) return null; // only browsing the catalogue
      const area = optionValue(args, '--area');
      return area === null || area === undefined || area === '' ? null : 'select:' + area;
    }
    case 'render-template':
      // A generic tool; it is the "rulebook" step only when its target is CLAUDE.md.
      return args.some(arg => /CLAUDE\.md$/i.test(arg)) ? 'rulebook' : null;
    default:
      return SETUP_STEPS.get(base) ?? null;
  }
}

function logOutcome(engineDir, stepId, exitCode, startedAt) {
  try {
    const ledger = require(path.join(engineDir, 'lib', 'ledger.js'));
    const extra = { durationMs: Date.now() - startedAt };
    if (exitCode !== 0) extra.detail = `exit code ${exitCode}`;
    ledger.recordStepStatus(ROOT, stepId, exitCode === 0 ? ledger.STATUS.OK : ledger.STATUS.ERROR, extra);
  } catch {
    // The ledger is bookkeeping only; a failure here must not change the result.
  }
}

const [requested, ...passArgs] = process.argv.slice(2);
if (!requested) printUsageAndExit();

const baseName = requested.replace(/\.js$/, '');
const layout = readLayout(ROOT);
const engineDir = locateEngine(ROOT, layout);
const target = path.join(engineDir, `${baseName}.js`);

if (!fs.existsSync(target)) {
  const shown = path.relative(ROOT, target).split(path.sep).join('/');
  console.error(`trinity: no such engine script: ${shown}`);
  console.error(`  (appDir = "${layout.appDir}" — is the engine installed?)`);
  process.exit(2);
}

const startedAt = Date.now();
// windowsHide keeps Windows from opening a separate console window for every hook an
// editor fires; inside a real terminal the output still lands in that terminal.
// TRINITY_CALLER_CWD tells the script the folder the command was typed in, so a path given
// on the command line (e.g. task new --file notes.md) resolves from there even though the
// script itself runs with the project folder as cwd.
const childEnv = Object.assign({}, process.env, { TRINITY_CALLER_CWD: process.cwd() });
const child = spawnSync('node', [target, ...passArgs], { cwd: ROOT, stdio: 'inherit', windowsHide: true, env: childEnv });
const exitCode = child.status ?? 1;

const stepId = ledgerStepFor(baseName, passArgs);
if (stepId) logOutcome(engineDir, stepId, exitCode, startedAt);

process.exit(exitCode);
