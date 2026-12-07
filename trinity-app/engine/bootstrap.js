#!/usr/bin/env node
'use strict';

/**
 * bootstrap.js — run once, right after the framework has been embedded:
 *
 *   node trinity-app/engine/bootstrap.js
 *
 * Until it has run, the assistant cannot see any skills (so saying "setup" does
 * nothing) and the engine scripts lack their npm dependencies. This breaks that loop:
 *
 *   a. verify Node.js (18+) and git are available
 *   b. install the program folder's dependencies, unless they are already present
 *   c. run sync-skills.js, which writes the Claude Code working copy (.claude/)
 *   d. tell the person what to do next
 *
 * Only Node, npm and git are used, so it behaves the same in PowerShell, bash and zsh.
 */

const fs   = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = process.cwd(); // bootstrap is run from the project root
// The program folder is the parent of this engine folder (trinity-app/ or .trinity/trinity-app/).
const PROGRAM = path.resolve(__dirname, '..');
const PROGRAM_LABEL = path.relative(ROOT, PROGRAM).replace(/\\/g, '/') || '.';
const MANIFEST = path.join(PROGRAM, 'package.json');

const say = {
  done: text => console.log(`  ✓ ${text}`),
  note: text => console.log(`  • ${text}`),
  stop: text => { console.error(`\n✗ ${text}`); process.exit(1); },
};

function commandExists(name) {
  const probe = process.platform === 'win32' ? `where ${name}` : `command -v ${name}`;
  let found = false;
  try { execSync(probe, { stdio: 'ignore' }); found = true; } catch { /* not on PATH */ }
  return found;
}

function checkPrerequisites() {
  const version = process.versions.node;
  if (Number.parseInt(version, 10) < 18) {
    say.stop(`Node.js 18+ required (found ${version}). Install the latest LTS from https://nodejs.org and re-run.`);
  }
  say.done(`Node.js ${version}`);

  if (!commandExists('git')) say.stop('git is not installed. Install it from https://git-scm.com and re-run.');
  say.done('git found');

  const embedded = ['trinity.config.json', 'trinity.js'].some(f => fs.existsSync(path.join(ROOT, f)));
  if (!embedded) say.stop('No trinity.config.json here — run this from the project root where the framework is embedded.');
}

/** True when every declared dependency already has a package.json under node_modules. */
function dependenciesInstalled() {
  let declared;
  try { declared = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).dependencies || {}; } catch { declared = null; }
  if (!declared) return false;
  return Object.keys(declared).every(dep =>
    fs.existsSync(path.join(PROGRAM, 'node_modules', dep, 'package.json')));
}

// The drop-in zip already ships node_modules, so a double-click setup needs neither
// network nor npm configuration; only install when something is actually missing.
function ensureDependencies() {
  if (!fs.existsSync(MANIFEST)) return;
  if (dependenciesInstalled()) {
    say.done('dependencies already installed');
    return;
  }
  say.note('Installing framework script dependencies (one-time)…');
  try {
    execSync('npm install', { cwd: PROGRAM, stdio: 'inherit' });
  } catch {
    say.stop(`npm install failed in ${PROGRAM_LABEL}/. Check your network / npm setup and re-run.`);
  }
  say.done('dependencies installed');
}

// For assistants other than Claude Code this changes nothing; apply-workspaces.js
// places their skills during setup.
function syncSkills() {
  try {
    execSync(`node "${path.join(PROGRAM, 'engine', 'sync-skills.js')}"`, { stdio: 'inherit' });
  } catch {
    say.stop('sync-skills.js failed — see the output above.');
  }
}

function printNextStep() {
  const rule = '──────────────────────────────────────────────';
  console.log(`\n${rule}`);
  console.log('✅ Bootstrap finished — the skills are now visible to your assistant.');
  console.log('');
  console.log('👉 Next step: open your AI assistant and type  setup');
  console.log('   (It walks you through everything else; no technical background required.)');
  console.log(`${rule}\n`);
}

console.log('\nTrinity bootstrap — preparing this project.\n');
checkPrerequisites();
ensureDependencies();
syncSkills();
printNextStep();
