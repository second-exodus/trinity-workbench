#!/usr/bin/env node
'use strict';

/**
 * dropin.js
 * =========
 * The script behind Trinity-Setup.cmd and trinity-setup.sh (and Trinity.exe):
 *
 *   node .trinity/trinity-app/engine/dropin.js <launcher folder> [--yes] [--no-ui]
 *
 * The launchers merely make sure Node and git exist; all decisions are made here, where
 * tests can reach them. The actual wiring is install-into.js — this script only works out
 * which folder is the project and gets the engine to the right place before calling it.
 *
 * Situations it handles:
 *   - The zip was extracted into a folder of its own (Windows' "Extract All" creates
 *     <project>/trinity-dropin-…/). The engine and the launchers are lifted into the project.
 *   - An engine is already there, because a newer package was dropped over an older one. The
 *     engine is disposable and gets swapped; project state lives in the memory folder, and
 *     install-into leaves that folder untouched.
 *   - The folder holds nothing but Trinity. That is usually a zip unpacked in Downloads, so
 *     the user is asked once (or --yes is given).
 * Afterwards install-into.js runs, then the browser wizard (`trinity.js ui`) unless --no-ui.
 *
 * Layout: Trinity lives closed up in <project>/trinity-workbench/ — the engine as
 * trinity-workbench/.trinity, wired with `--target trinity-workbench --host ..`; only the
 * launchers sit in the project root (decision of 2026-10-27). An older install that has its
 * trinity.config.json in the project root and no trinity-workbench/ stays as it is; moving
 * it is left to the update.
 *
 * Bundled Node (Trinity.exe, the zip on Windows): <launcher folder>/runtime/node.exe is what
 * runs this script. It is copied — a running executable cannot be moved — to
 * <base>/runtime/, where the Wächter (watcher.js) and every later start find it.
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawnSync } = require('node:child_process');
const { forProject } = require('./lib/i18n.js');
// Required up front: once the new engine is moved into place, this very folder is gone.
const library = require('./lib/library');

// ── command line ─────────────────────────────────────────────────────────────

function parseCli(args) {
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const folder = args.find((a) => !a.startsWith('--'));
  return {
    assumeYes: flags.has('--yes'),
    skipUi: flags.has('--no-ui'),
    launcherDir: path.resolve(folder || process.cwd()),
  };
}

const LAUNCHER_FILES = ['Trinity-Setup.cmd', 'trinity-setup.sh'];
const WORKBENCH = 'trinity-workbench';
const UNPACK_FOLDER = /^trinity-dropin/i;
/** Names that belong to Trinity itself and say nothing about whether a folder is a project. */
const TRINITY_NAMES = new Set(['.trinity', WORKBENCH, ...LAUNCHER_FILES]);

const indent = (text) => `  ${text}`;

// ── engine placement ─────────────────────────────────────────────────────────

/**
 * Delete a folder tree. git checks objects out read-only, which makes Windows refuse the
 * delete, so every entry is made writable first.
 */
function rmForce(dir) {
  const unlock = (entry) => {
    let info;
    try { info = fs.lstatSync(entry); } catch { return; }
    if (info.isDirectory()) {
      for (const child of fs.readdirSync(entry)) unlock(path.join(entry, child));
    }
    try { fs.chmodSync(entry, info.isDirectory() ? 0o777 : 0o666); } catch { /* not fatal */ }
  };
  unlock(dir);
  fs.rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
}

/** Where the project keeps its brain. A brainDir inside .trinity/ (old layout) does not count. */
function projectBrain(project) {
  let configured = '';
  try {
    const config = JSON.parse(fs.readFileSync(path.join(project, 'trinity.config.json'), 'utf8'));
    configured = String(config.brainDir || '');
  } catch { /* no config yet */ }
  const normalized = configured.replace(/^\.[/\\]/, '');
  const pointsIntoEngine = configured === '' || /^\.trinity([/\\]|$)/.test(normalized);
  return path.join(project, pointsIntoEngine ? 'trinity-brain' : configured);
}

/** Move an existing engine aside, rescue the team's files from its brain, then delete it. */
function retireEngine(engineDir, base, t) {
  const parked = `${engineDir}.old-${Date.now()}`;
  fs.renameSync(engineDir, parked);
  // Older engines carried the brain inside .trinity/ — own or edited files there are copied
  // into the project's brain before the folder disappears.
  try {
    const { copied } = library.rescue(parked, base, { to: projectBrain(base) });
    copied.forEach((file) => console.log(indent(t('dropin.rescued', { file }))));
  } catch { /* no brain in there */ }
  try {
    rmForce(parked);
  } catch {
    console.log(indent(t('dropin.oldLeft', { dir: parked })));
  }
}

/**
 * Install `newEngine` as `<base>/.trinity` (base is trinity-workbench/, or the project root
 * of an older spread-out install). Returns whether an engine had to be replaced.
 */
function placeEngine(newEngine, base, t) {
  const destination = path.join(base, '.trinity');
  fs.mkdirSync(base, { recursive: true });
  if (path.resolve(destination) === path.resolve(newEngine)) return false;
  const hadOne = fs.existsSync(destination);
  if (hadOne) retireEngine(destination, base, t);
  fs.renameSync(newEngine, destination);
  return hadOne;
}

// ── project detection ────────────────────────────────────────────────────────

/**
 * Work out the project folder and where Trinity goes in it. When the package was extracted
 * into a trinity-dropin-… folder that holds an engine, the project is the folder above.
 */
function locate(launcherDir) {
  const unpackedEngine = path.join(launcherDir, '.trinity');
  const nested = UNPACK_FOLDER.test(path.basename(launcherDir)) && fs.existsSync(unpackedEngine);
  const project = nested ? path.dirname(launcherDir) : launcherDir;
  const rootConfig = fs.existsSync(path.join(project, 'trinity.config.json'));
  const workbenchConfig = fs.existsSync(path.join(project, WORKBENCH, 'trinity.config.json'));
  const spread = rootConfig && !workbenchConfig;
  return { nested, project, unpackedEngine, spread, base: spread ? project : path.join(project, WORKBENCH) };
}

/** Lift the engine and the launchers out of the extraction folder into the project. */
function liftFromSubfolder(where, launcherDir, t) {
  const replaced = placeEngine(where.unpackedEngine, where.base, t);
  for (const name of LAUNCHER_FILES) {
    const from = path.join(launcherDir, name);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(where.project, name));
  }
  console.log(indent(t('dropin.moved', { sub: path.basename(launcherDir) })));
  if (replaced) console.log(indent(t('dropin.replaced')));
}

function prompt(question) {
  return new Promise((resolve) => {
    const io = readline.createInterface({ input: process.stdin, output: process.stdout });
    io.question(question, (answer) => {
      io.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

/** A folder with nothing but Trinity in it is probably not the project: ask before going on. */
async function confirmIfEmpty(project, assumeYes, t) {
  const ownStuff = fs.readdirSync(project).filter((name) =>
    !TRINITY_NAMES.has(name) && !UNPACK_FOLDER.test(name) && !name.startsWith('.trinity.old-'));
  if (ownStuff.length > 0 || assumeYes) return;

  const answer = process.stdin.isTTY ? await prompt(t('dropin.empty', { dir: project })) : 'n';
  // English and German answers always work; dropin.yes adds those of the shown language.
  const accepted = new Set(['y', 'yes', 'j', 'ja']);
  for (const word of t('dropin.yes').split(',')) accepted.add(word.trim().toLowerCase());
  if (accepted.has(answer)) return;
  console.log(`\n${t('dropin.aborted')}`);
  process.exit(1);
}

/** Windows packages bring node.exe; keep a copy beside the workbench for later starts. */
function keepBundledNode(launcherDir, base) {
  if (process.platform !== 'win32') return;
  const bundled = path.join(launcherDir, 'runtime', 'node.exe');
  const runtimeDir = path.join(base, 'runtime');
  if (!fs.existsSync(bundled) || path.resolve(path.dirname(bundled)) === path.resolve(runtimeDir)) return;
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.copyFileSync(bundled, path.join(runtimeDir, 'node.exe'));
}

// ── the run ──────────────────────────────────────────────────────────────────

async function main() {
  const cli = parseCli(process.argv.slice(2));
  let t = forProject(cli.launcherDir);
  const greeting = t('dropin.hello');
  console.log(`\n${greeting}\n`);

  const where = locate(cli.launcherDir);
  if (where.nested) {
    t = forProject(where.project);
    liftFromSubfolder(where, cli.launcherDir, t);
  }
  console.log(`${indent(t('dropin.project', { dir: where.project }))}\n`);

  await confirmIfEmpty(where.project, cli.assumeYes, t);

  // Extracted straight into the project: only now, with the project confirmed, does the
  // engine move into trinity-workbench/.
  const looseEngine = path.join(where.project, '.trinity');
  if (!where.nested && !where.spread && fs.existsSync(looseEngine)) placeEngine(looseEngine, where.base, t);

  keepBundledNode(cli.launcherDir, where.base);

  // install-into is idempotent: a first install, a re-run and an update are the same call.
  const installer = path.join(where.base, '.trinity', 'trinity-app', 'engine', 'install-into.js');
  const layoutArgs = where.spread ? [] : ['--target', WORKBENCH, '--host', '..'];
  const install = spawnSync(process.execPath, [installer, ...layoutArgs], { cwd: where.project, stdio: 'inherit' });
  if (install.status !== 0) {
    console.error(`\n${t('dropin.installFailed')}`);
    process.exit(install.status || 1);
  }

  consoles(path.join(where.base, '.trinity', 'trinity-app'), t);

  if (cli.skipUi) {
    console.log(`\n${t('dropin.done')}`);
    return;
  }
  // The wizard keeps running until its browser window is closed.
  console.log(`\n${t('dropin.ui')}\n`);
  const wizard = spawnSync(process.execPath, [path.join(where.base, 'trinity.js'), 'ui'], { cwd: where.base, stdio: 'inherit' });
  process.exit(wizard.status ?? 0);
}

// ── node-pty ─────────────────────────────────────────────────────────────────

/** Folder holding node.h for the running Node, if its headers are installed. */
function nodeHeaders() {
  const prefix = path.dirname(path.dirname(process.execPath));
  const candidates = [path.join(prefix, 'include', 'node'), '/usr/include/node'];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'node.h')));
}

/**
 * The Werkzeuge consoles run on node-pty, which is native code. Its package ships binaries
 * for Windows and macOS only; on Linux it is compiled here once from the headers of the
 * installed Node (needs python3, make and a C++ compiler, but no network). If that fails,
 * only the consoles are unavailable. Returns 'ok', 'built' or 'missing'.
 */
function consoles(app, t) {
  if (process.platform === 'win32') return 'ok';
  const ptyLoads = () =>
    spawnSync(process.execPath, ['-e', "require('node-pty')"], { cwd: app, stdio: 'ignore' }).status === 0;
  if (ptyLoads()) return 'ok';

  const headers = nodeHeaders();
  const env = { ...process.env };
  if (headers) env.npm_config_nodedir = path.dirname(path.dirname(headers));
  console.log(`\n${t('dropin.pty.build')}`);
  spawnSync('npm', ['rebuild', 'node-pty'], { cwd: app, stdio: 'ignore', env });
  if (ptyLoads()) {
    console.log(t('dropin.pty.ok'));
    return 'built';
  }
  console.log(t('dropin.pty.missing', { dir: app }));
  return 'missing';
}

const startedDirectly = require.main === module;
if (startedDirectly) {
  main().catch((err) => {
    console.error(`\n${err.message}`);
    process.exit(1);
  });
}

module.exports = { rmForce, placeEngine, consoles };
