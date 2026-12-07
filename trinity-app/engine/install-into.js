#!/usr/bin/env node
'use strict';

/**
 * install-into.js
 * ===============
 * Connects a cloned Trinity engine with the project around it. The engine stays a git
 * repository of its own in `.trinity/` (bootstrapped, not installed from a marketplace —
 * docs/marketplace-decision.md, option A). The project ignores that folder; to update,
 * pull inside it. Nothing of Trinity's history ever ends up in the project's own log.
 *
 * Typical call, from the root of the project that should get Trinity:
 *
 *   git clone <trinity-url> .trinity && node .trinity/trinity-app/engine/install-into.js
 *
 *   (PowerShell 5.1 knows no "&&": run the clone, then
 *    `if ($?) { node .trinity/trinity-app/engine/install-into.js }`)
 *
 * Updating later: `cd .trinity && git pull && cd .. && node trinity.js sync-skills`.
 *
 * Trinity in a folder of its own (trinity-workbench/; the project root above it only gets
 * pointers, see lib/pointers.js):
 *
 *   git clone <trinity-url> trinity-workbench/.trinity
 *   node trinity-workbench/.trinity/trinity-app/engine/install-into.js --target trinity-workbench --host ..
 *
 * Running it twice changes nothing the first run did not. The steps:
 *   - trinity.config.json: appDir points at the clone's trinity-app, brainDir at the
 *     project's brain (default "trinity-brain")
 *   - trinity.js: the launcher is copied to the target root
 *   - the memory folder (memoryDir of the config, default "trinity-memory"): files that are
 *     missing are added, existing ones are never touched
 *   - the brain: the library Trinity ships in .trinity/trinity-brain/ is synced in by
 *     lib/library.js (<brain>/.delivered.json) — untouched delivered files follow updates,
 *     edited and own files stay; a brain from an older layout is moved in first
 *   - .gitignore: a marked "Trinity (managed)" block is added or refreshed
 *   - bootstrap.js of the clone (npm install + sync-skills)
 * The clone itself remains where it is: it is what gets pulled.
 *
 * Options:
 *   --dry-run        only print what would happen
 *   --no-bootstrap   stop before bootstrap.js
 *   --source <dir>   the Trinity checkout to wire (default: the repo this file lives in)
 *   --target <dir>   the folder to wire it into (default: the current directory)
 *   --host <dir>     the project as seen from the target ("." or "..", "../.." …); stored once
 *                    as hostDir in trinity.config.json, an existing value wins
 *
 * Plain Node >= 18, no shell specifics.
 */

const fs   = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

// ── options ──────────────────────────────────────────────────────────────────

function readOptions(args) {
  const after = (name) => {
    const at = args.indexOf(name);
    return at < 0 ? null : args[at + 1];
  };
  return {
    dryRun:      args.includes('--dry-run'),
    noBootstrap: args.includes('--no-bootstrap'),
    source:      after('--source'),
    target:      after('--target'),
    host:        after('--host'),
  };
}

const opt = readOptions(process.argv.slice(2));
const DRY = opt.dryRun;

const SRC = path.resolve(opt.source || path.resolve(__dirname, '../..'));
const DST = path.resolve(opt.target || process.cwd());

const posix = (p) => p.replace(/\\/g, '/');
/** A path relative to the target root, always with forward slashes. */
const fromTarget = (abs) => posix(path.relative(DST, abs));

const CONFIG_FILE = path.join(DST, 'trinity.config.json');

function readJsonObject(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const previousConfig = readJsonObject(CONFIG_FILE);

/** Is `rel` the folder `dir` itself or something below it (both relative to the target)? */
function liesWithin(rel, dir) {
  const between = path.relative(path.join(DST, dir), path.join(DST, rel));
  if (between === '') return true;
  return !path.isAbsolute(between) && !between.startsWith('..');
}

const CLONE_REL = fromTarget(SRC);
const PROGRAM_REL = fromTarget(path.join(SRC, 'trinity-app'));
const SHIPPED_BRAIN_REL = fromTarget(path.join(SRC, 'trinity-brain'));

// The brain belongs to the project and is committed there. Older installs pointed brainDir
// into the clone; such a value is replaced, and the files there are rescued further down.
const configuredBrain = String(previousConfig.brainDir || '');
const brainWasInClone = configuredBrain !== '' && liesWithin(configuredBrain, CLONE_REL);
const BRAIN = configuredBrain && !brainWasInClone ? configuredBrain : 'trinity-brain';

// ── output ───────────────────────────────────────────────────────────────────

const tally = { added: 0, updated: 0, skipped: 0 };

const say = {
  done:  (text) => console.log(`  ✓ ${text}`),
  note:  (text) => console.log(`  • ${text}`),
  entry: (sign, text) => console.log(`  ${sign} ${text}`),
  title: (text) => console.log(text),
};

function abort(text) {
  console.error(`\n✗ ${text}\n`);
  process.exit(1);
}

// ── file helpers ─────────────────────────────────────────────────────────────

const NEVER_COPIED = ['node_modules', '.git'];

function makeDir(dir) {
  if (!DRY && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function sameContent(a, b) {
  return fs.readFileSync(a).equals(fs.readFileSync(b));
}

/** Walk `from` and create every file `to` lacks. Existing files win — this is project state. */
function addMissing(from, to) {
  if (!fs.existsSync(from)) return;
  const entries = fs.readdirSync(from, { withFileTypes: true }).filter((e) => !NEVER_COPIED.includes(e.name));
  for (const item of entries) {
    const e = item;
    const origin = path.join(from, e.name);
    const dest = path.join(to, e.name);
    if (e.isDirectory()) {
      makeDir(dest);
      addMissing(origin, dest);
      continue;
    }
    if (!e.isFile()) continue;
    if (fs.existsSync(dest)) {
      tally.skipped += 1;
      continue;
    }
    makeDir(path.dirname(dest));
    if (!DRY) fs.copyFileSync(origin, dest);
    tally.added += 1;
    say.entry('+', fromTarget(dest));
  }
}

/** Overwrite `dest` with `origin` when they differ; counted as added, updated or unchanged. */
function syncFile(origin, dest) {
  if (!fs.existsSync(origin)) return;
  const had = fs.existsSync(dest);
  if (had && sameContent(origin, dest)) {
    tally.skipped += 1;
    return;
  }
  makeDir(path.dirname(dest));
  if (!DRY) fs.copyFileSync(origin, dest);
  tally[had ? 'updated' : 'added'] += 1;
  say.entry(had ? '~' : '+', fromTarget(dest));
}

// ── .gitignore ───────────────────────────────────────────────────────────────

const BLOCK_START = '# --- Trinity (managed — do not edit between markers) ---';
const BLOCK_STOP  = '# --- /Trinity ---';

function gitTracks(rel) {
  let tracked = true;
  try { execSync(`git ls-files --error-unmatch -- "${rel}"`, { cwd: DST, stdio: 'ignore' }); } catch { tracked = false; }
  return tracked;
}

function declaredSubmodule(rel) {
  let modules;
  try { modules = fs.readFileSync(path.join(DST, '.gitmodules'), 'utf8'); } catch { return false; }
  const quoted = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*path\\s*=\\s*${quoted}\\s*$`, 'm').test(modules);
}

/**
 * The lines of the managed block. `unless` marks a line the project may have chosen to
 * commit instead (the engine as a submodule; skills, settings, conventions checked in so a
 * plain clone works for the next team). Since the block is rewritten on every run, ignoring
 * such a path anyway would quietly break that repository for everybody else — so the line
 * is dropped whenever git already tracks the path ('tracked') or it is a submodule
 * ('submodule', which also covers tracked).
 */
function ignoreRules(memoryDir) {
  return [
    { line: '.trinity/', unless: 'submodule' },            // the engine clone
    { line: '/trinity.js', unless: 'tracked' },            // the launcher copy
    { line: 'node_modules/' },
    { line: '/runtime/node.exe' },                         // Node brought by Trinity.exe / the zip (dropin.js), per machine
    { line: '.claude/skills/', unless: 'tracked' },
    { line: '/.claude/settings.local.json' },
    { line: '.claude/settings.json', unless: 'tracked' },
    { line: '/.claude/.wa-manifest.json', unless: 'tracked' },
    { line: '/.claude/.trinity-manifest.json', unless: 'tracked' }, // sync-skills' record; commit it with settings.json
    { line: '/.claude/settings.backup.json' },
    { line: '.claude/conventions/', unless: 'tracked' },
    { line: '.cache/' },
    { line: 'output/' },
    { line: '.env' },
    // The setup ledger describes this machine (much of what it lists is ignored itself);
    // committed, it would tell the next clone it is set up while nothing is installed.
    { line: `/${memoryDir}/project/setup-state.json` },
    // What one person picked under Einstellungen › Teilen — not shared.
    { line: `/${memoryDir}/project/personal.json` },
  ];
}

function composeBlock(memoryDir) {
  const lines = [BLOCK_START];
  const leftOut = [];
  for (const rule of ignoreRules(memoryDir)) {
    const rel = rule.line.replace(/^\//, '').replace(/\/$/, '');
    const committed = rule.unless && (gitTracks(rel) || (rule.unless === 'submodule' && declaredSubmodule(rel)));
    if (!committed) { lines.push(rule.line); continue; }
    leftOut.push(`${rule.line} (${rule.unless === 'submodule' ? 'a submodule here' : 'tracked here'})`);
  }
  lines.push(BLOCK_STOP);
  if (leftOut.length) {
    console.log('  i .gitignore — left alone, this project tracks them on purpose:');
    leftOut.forEach((l) => console.log(`      ${l}`));
  }
  return lines.join('\n');
}

function updateGitignore(memoryDir) {
  const file = path.join(DST, '.gitignore');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const block = composeBlock(memoryDir);
  const start = before.indexOf(BLOCK_START);
  const stop = start < 0 ? -1 : before.indexOf(BLOCK_STOP, start);

  let after;
  if (stop >= 0) {
    after = before.slice(0, start) + block + before.slice(stop + BLOCK_STOP.length);
  } else {
    after = `${before.trimEnd()}\n\n${block}\n`;
    if (start < 0) after = after.replace(/^\n+/, '');
  }

  if (after === before) return say.note('.gitignore — already current');
  if (!DRY) fs.writeFileSync(file, after, 'utf8');
  say.entry(start >= 0 ? '~' : '+', '.gitignore (Trinity block)');
}

// ── steps ────────────────────────────────────────────────────────────────────

function preflight() {
  if (SRC === DST) {
    abort([
      'Source and target are the same directory.',
      '  Clone Trinity into your project first, then run from the project root:',
      '    git clone <trinity-url> .trinity',
      '    node .trinity/trinity-app/engine/install-into.js',
    ].join('\n'));
  }
  if (!fs.existsSync(path.join(SRC, 'trinity-app'))) {
    abort(`No trinity-app/ found in the source (${SRC}).\n` +
          '  The source should be a clone of the Trinity repo, e.g.  git clone <trinity-url> .trinity');
  }
  say.note(`engine (kept in place): ${CLONE_REL || '.'}`);
  say.note(`project root:           ${DST}`);
  say.note(`appDir:                 ${PROGRAM_REL}`);
  say.note(`brainDir:               ${BRAIN}`);
  if (DRY) say.note('DRY RUN — nothing will be written');
  console.log('');
}

/** trinity.config.json: program in the clone, brain in the project. Returns the written config. */
function writeConfig() {
  say.title('Config:');
  const config = { appDir: PROGRAM_REL, brainDir: BRAIN, memoryDir: previousConfig.memoryDir ?? 'trinity-memory', ...previousConfig };
  // These two always follow the clone's current location, whatever the file said.
  config.appDir = PROGRAM_REL;
  config.brainDir = BRAIN;
  // the standard folder names need no entry: lib/paths.js falls back to them
  if (config.brainDir === 'trinity-brain') delete config.brainDir;
  if (config.memoryDir === 'trinity-memory') delete config.memoryDir;

  // hostDir is answered once; a value already present is never changed.
  if (opt.host && !previousConfig.hostDir) {
    const host = posix(String(opt.host));
    const upwards = /^\.\.(\/\.\.)*$/.test(host);
    if (host !== '.' && !upwards) abort(`--host must be "." or a folder above, like ".." (got "${host}")`);
    config.hostDir = host;
  }

  const text = `${JSON.stringify(config, null, 2)}\n`;
  const existed = fs.existsSync(CONFIG_FILE);
  if (existed && fs.readFileSync(CONFIG_FILE, 'utf8') === text) {
    say.note('trinity.config.json — already current');
  } else {
    if (!DRY) fs.writeFileSync(CONFIG_FILE, text, 'utf8');
    say.entry(existed ? '~' : '+', `trinity.config.json (appDir → ${PROGRAM_REL}, brainDir → ${BRAIN})`);
  }
  return config;
}

/** The launcher, plus a CommonJS package.json when Trinity sits in a folder of its own. */
function placeLauncher() {
  say.title('\nLauncher:');
  syncFile(path.join(SRC, 'trinity.js'), path.join(DST, 'trinity.js'));

  // Node decides CommonJS vs. ESM by the closest package.json. Below a project declaring
  // "type": "module" the launcher — and every hook through it — would fail to load. So
  // Trinity's own folder gets a package.json of its own; the project root's is left alone.
  const hostedElsewhere = path.resolve(DST, opt.host || previousConfig.hostDir || '.') !== DST;
  const pkg = path.join(DST, 'package.json');
  if (!hostedElsewhere || fs.existsSync(pkg)) return;
  const manifest = { name: 'trinity-workbench', private: true, type: 'commonjs' };
  if (!DRY) fs.writeFileSync(pkg, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  tally.added += 1;
  say.entry('+', 'package.json (type: commonjs, so a project with "type": "module" does not change how Trinity runs)');
}

/**
 * The memory skeleton goes to the configured memoryDir — a project that moved its state
 * elsewhere must not get a second, unread copy in "trinity-memory".
 */
function seedMemory(memoryDir) {
  say.title(`\nMemory  (${memoryDir}/) — only missing files:`);
  addMissing(path.join(SRC, 'trinity-memory'), path.join(DST, memoryDir));
  if (DRY) return;
  // lib/core.js: right after a drop-in, nothing but the trinity-install skill reaches the
  // project's own files — so "setup" works in the chat, everything else waits for it.
  try {
    if (require('./lib/core').markPending(DST)) {
      console.log('  · trinity-core: nothing in the project files until the setup (only trinity-install)');
    }
  } catch (e) {
    console.log(`  ! trinity-core: ${e.message}`);
  }
}

/** The project's library: Trinity's delivery comes in, the team's own work stays. */
function fillBrain() {
  say.title(`\nBrain  (${BRAIN}/) — Trinity's delivery from ${SHIPPED_BRAIN_REL}/:`);
  if (DRY) return say.note('skipped in a dry run');

  const library = require('./lib/library');
  const list = (sign, files, suffix = '') => files.forEach((f) => say.entry(sign, `${f}${suffix}`));

  if (brainWasInClone) {
    const rescued = library.rescue(SRC, DST);
    list('↗', rescued.copied, '  (own, moved out of the clone)');
    list('!', rescued.skipped, '  (own copy in the clone, the brain has its own already — left alone)');
  }


  const moved = library.migrateMemory(DST);
  moved.moved.forEach(([from, to]) => say.entry('↗', `${from} → ${to}`));
  list('!', moved.skipped, '  (stays in the memory: the brain has one of that name)');

  const sync = library.syncDelivered(DST);
  list('+', sync.added);
  list('~', sync.updated);
  list('-', sync.removed);
  list('!', sync.newer, '  (changed here — kept; Trinity has a newer version)');

  tally.added += sync.added.length;
  tally.updated += sync.updated.length + sync.removed.length;
  tally.skipped += sync.unchanged.length + sync.newer.length + sync.kept.length;
  const nothing = [sync.added, sync.updated, sync.removed, sync.newer].every((l) => l.length === 0);
  if (nothing) say.note('already current');
}

function runBootstrap() {
  const rule = '──────────────────────────────────────────────';
  const bootstrapRel = `${PROGRAM_REL}/engine/bootstrap.js`;
  if (opt.noBootstrap) {
    console.log(`\n${rule}`);
    console.log('✅ The engine is connected. Next, run from this folder:');
    console.log(`   node ${bootstrapRel}   (then say "setup")`);
    console.log(`${rule}\n`);
    process.exit(0);
  }
  console.log('\nStarting bootstrap…\n');
  const script = path.join(SRC, 'trinity-app', 'engine', 'bootstrap.js');
  try {
    execSync(`node "${script}"`, { cwd: DST, stdio: 'inherit' });
  } catch {
    abort(`bootstrap.js failed — see output above. You can re-run it:\n  node ${bootstrapRel}`);
  }
}

// ── entry point ──

console.log('\nTrinity install — connecting the nested engine to this project.\n');
preflight();
const config = writeConfig();
placeLauncher();
seedMemory(config.memoryDir ?? 'trinity-memory');
fillBrain();
say.title('\n.gitignore:');
updateGitignore(config.memoryDir ?? 'trinity-memory');

const verb = DRY ? '[dry-run] would change' : 'Changed';
console.log(`\n${verb}: ${tally.added} added, ${tally.updated} updated, ${tally.skipped} unchanged/kept.`);

if (DRY) {
  console.log('\n[dry-run] bootstrap skipped.');
  process.exit(0);
}
runBootstrap();
