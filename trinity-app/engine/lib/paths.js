'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findProjectRoot } = require('./project-root.js');
// loading git-guard keeps git from ever treating the home folder as the project repo
require('./git-guard');

/**
 * Single source of truth for Trinity's folder layout.
 *
 * Scripts must not look up memoryDir / brainDir in trinity.config.json themselves: the program
 * lives at <root>/trinity-app/ while developing Trinity, but at <root>/.trinity/trinity-app/
 * once installed, so a path written out by hand works in one place and quietly fails in the
 * other. Everything asks here instead.
 *
 *   appDir     the program (engine, ui, locales, setup) — replaced on every update
 *   brainDir   the library (rules, skills, agents, conventions, templates, themes)
 *              — committed in the project, survives every update
 *   memoryDir  what happens in this project (project, docs, modules, tasks, results)
 *   hostDir    the start folder: where the AI starts and the project's code lives. "." = this
 *              folder (Trinity spread over the project root); ".." = Trinity sits in its own
 *              folder (trinity-workbench/) and the start folder only gets pointers (lib/pointers.js).
 *              Set once in the setup.
 *
 * Projects from an older layout kept the program inside the brain (<brain>/engine,
 * <brain>/templates). If no program is found at appDir, the brain is used instead, so such a
 * project still runs until someone moves it.
 */

const DEFAULTS = { appDir: 'trinity-app', brainDir: 'trinity-brain', memoryDir: 'trinity-memory', hostDir: '.' };

/** Parse a JSON file; undefined when it is absent or unreadable. */
function loadJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
}

/** Layout config (trinity.config.json) laid over the defaults. */
function readTrinityConfig(dir) {
  const layout = loadJson(path.join(dir, 'trinity.config.json'));
  return Object.assign({}, DEFAULTS, layout);
}

/** The start folder of a workbench root (hostDir), absolute. */
function hostOf(root, cfg = readTrinityConfig(root)) {
  const d = typeof cfg.hostDir === 'string' && cfg.hostDir.trim() ? cfg.hostDir.trim() : '.';
  return path.resolve(root, d);
}

/** The workbench folder seen from the start folder: '' when both are one, else e.g. 'trinity-workbench'. */
function fromHost(root, cfg = readTrinityConfig(root)) {
  return path.relative(hostOf(root, cfg), path.resolve(root)).split(path.sep).join('/');
}

/** How a command run in the start folder calls Trinity: 'node trinity.js' or 'node trinity-workbench/trinity.js'. */
function call(root, cfg = readTrinityConfig(root)) {
  const back = fromHost(root, cfg);
  return back ? `node ${back}/trinity.js` : 'node trinity.js';
}

/** The answers given in the setup (project config) — null when there are none yet. */
function readProjectConfig(dir) {
  const answers = loadJson(paths(dir).projectConfigFile);
  return answers === undefined ? null : answers;
}

/** Where the program lives: appDir, else (older layout) inside the brain. */
function appOf(root, cfg) {
  const app = path.join(root, cfg.appDir);
  if (fs.existsSync(path.join(app, 'engine'))) return app;
  const legacy = path.join(root, cfg.brainDir);
  return fs.existsSync(path.join(legacy, 'engine')) ? legacy : app;
}

/**
 * config.json → folders: { rules, skills, agents, conventions, hooks, modules, tasks } as absolute paths. Relative to
 * Trinity's folder; a folder of the project above it ("../.claude/rules") is fine, nothing outside the project.
 */
function ownFolders(root, file, host) {
  const f = (loadJson(file) || {}).folders;
  if (!f || typeof f !== 'object') return {};
  const out = {};
  for (const k of ['rules', 'skills', 'agents', 'conventions', 'hooks', 'modules', 'tasks']) {
    const v = typeof f[k] === 'string' ? f[k].trim().replace(/\\/g, '/') : '';
    const abs = v && !path.isAbsolute(v) ? path.resolve(root, v) : '';
    const back = abs && path.relative(host, abs);
    if (abs && !back.startsWith('..') && !path.isAbsolute(back)) out[k] = abs;
  }
  return out;
}

/*
 * paths() runs constantly (once per history line, once per list entry). Re-reading both config files
 * and probing folders on every call added up to seconds per request, so the computed layout is cached
 * per root. A cache entry stays valid while trinity.config.json and the project's config.json keep
 * their size and modification time; each caller receives a fresh copy so it can't spoil the cache.
 */
const layoutCache = new Map();
function fileStamp(file) {
  try {
    const st = fs.statSync(file);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return 'none';
  }
}
const handOut = value => Object.assign({}, value, { config: Object.assign({}, value.config) });

function paths(dir) {
  const root = dir === undefined ? findProjectRoot() : dir;
  // stamps are taken before reading, so an edit that lands mid-read just causes a re-read next time
  const layoutStamp = fileStamp(path.join(root, 'trinity.config.json'));
  const cached = layoutCache.get(root);
  if (cached && cached.layoutStamp === layoutStamp && cached.projectStamp === fileStamp(cached.value.projectConfigFile)) {
    return handOut(cached.value);
  }
  const layout = readTrinityConfig(root);
  const projectStamp = fileStamp(path.join(root, layout.memoryDir, 'project', 'config.json'));
  const value = computeLayout(root, layout);
  layoutCache.set(root, { layoutStamp, projectStamp, value });
  return handOut(value);
}

/** Theme and design folders of the person (not the project): $TRINITY_HOME or ~/.trinity. */
function personalDesignPaths() {
  const home = process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
  const personal = loadJson(path.join(home, 'config.json')) || {};
  const chosen = typeof personal.designsDir === 'string' && personal.designsDir ? personal.designsDir : 'designs';
  return { themesDir: path.join(home, 'themes'), designsDir: path.resolve(home, chosen) };
}

function computeLayout(root, layout) {
  const program = appOf(root, layout);
  // old installs ship templates/ instead of setup/
  const setupName = fs.existsSync(path.join(program, 'templates')) && !fs.existsSync(path.join(program, 'setup')) ? 'templates' : 'setup';
  const setup = path.join(program, setupName);
  const library = path.join(root, layout.brainDir);
  const memoryRoot = path.join(root, layout.memoryDir);
  const projectFolder = path.join(memoryRoot, 'project');
  const inRoot = (...parts) => path.join(root, ...parts);
  const inProgram = name => path.join(program, name);
  const inProject = name => path.join(projectFolder, name);

  const start = hostOf(root, layout);
  // folders.<kind> in config.json may move a puzzle kind elsewhere (puzzle-map.js keeps map.json in step)
  const chosen = ownFolders(root, inProject('config.json'), start);
  const folderFor = (kind, fallback) => chosen[kind] || fallback;

  return {
    root,
    config: layout,
    host: start,                         // start folder; differs from root only when Trinity has its own folder
    inFolder: start !== path.resolve(root),
    fromHost: fromHost(root, layout),

    appDir: program,
    scriptsDir: inProgram('engine'),
    uiDir: inProgram('ui'),
    localesDir: inProgram('locales'),
    setupDir: setup,
    coreTemplate: path.join(setup, 'CLAUDE.md.template.core'),
    appPackage: inProgram('package.json'),
    appModules: inProgram('node_modules'),
    appSettings: inProgram('settings.json'),

    brainDir: library,
    rulesDir: folderFor('rules', path.join(library, 'rules')),
    skillsDir: folderFor('skills', path.join(library, 'skills')),
    agentsDir: folderFor('agents', path.join(library, 'agents')),
    conventionsDir: folderFor('conventions', path.join(library, 'conventions')),
    templatesDir: path.join(library, 'templates'),   // team-made modules, documents, doc-types, task-types
    themesDir: path.join(library, 'themes'),
    // config designsDir (relative to the root) wins, else designs/ in the brain
    designsDir: typeof layout.designsDir === 'string' && layout.designsDir ? path.resolve(root, layout.designsDir) : path.join(library, 'designs'),
    hooksDir: folderFor('hooks', path.join(library, 'hooks')),
    // the brain delivered with the program (.trinity/trinity-brain when installed; the project brain in the dev repo)
    deliveredDir: path.join(path.dirname(program), 'trinity-brain'),

    memoryDir: memoryRoot,
    projectDir: projectFolder,
    modulesDir: folderFor('modules', path.join(memoryRoot, 'modules')),   // Memory › Module
    projectConfigFile: inProject('config.json'),
    workbenchFile: inProject('workbench.json'),
    ledgerFile: inProject('setup-state.json'),
    taskboardFile: path.join(projectFolder, 'tasks', 'taskboard.md'),   // read by lib/taskboard.js and the skills
    tasksDir: folderFor('tasks', inProject('tasks')),

    claudeMd: inRoot('CLAUDE.md'),
    claudeDir: inRoot('.claude'),
    claudeSkills: inRoot('.claude', 'skills'),
    waManifest: inRoot('.claude', '.wa-manifest.json'),
    registryFile: inRoot('.cache', 'registry', 'registry.json'),
    sourcesDir: inRoot('.cache', 'sources'),
    envFile: inRoot('.env'),
    launcher: inRoot('trinity.js'),
  };
}

module.exports = { paths, personalDesignPaths, readTrinityConfig, readProjectConfig, findProjectRoot, hostOf, fromHost, call, DEFAULTS };
