#!/usr/bin/env node
'use strict';

/**
 * select-discipline.js — record which work areas from the catalogue a project wants.
 *
 * Turns a choice like "the testing area" into trinity-memory/project/workbench.json,
 * the file resolve-workspaces.js and apply-workspaces.js then install from. Running
 * those two is left to the caller (the setup flow); this script only writes the file.
 *
 *   node trinity-app/engine/select-discipline.js --area testing/core [--area other/x]
 *        [--registry <registry.json>] [--workbench <workbench.json>]
 *        [--assistant claude-code] [--spec api --spec playwright] [--list]
 *
 *   --list              show the catalogue's work areas and stop
 *   --area <id>         a work area to install; may be given several times
 *   --spec <name>       a specialization to switch on; may be given several times
 *   --registry <path>   catalogue file; otherwise $TRINITY_REGISTRY, the cache written by
 *                       resolve-registry.js, or a trinity-registry/ checkout beside/inside the repo
 *   --workbench <path>  output file; default trinity-memory/project/workbench.json
 *   --assistant <id>    the AI assistant; default: whatever the file already says, else claude-code
 */

const fs   = require('node:fs');
const path = require('node:path');
const projectRoot = require('./lib/project-root.js');

const ROOT = projectRoot.findProjectRoot();

const REPEATABLE = { '--area': 'areas', '--spec': 'specs' };
const SINGLE = { '--registry': 'registry', '--workbench': 'workbench', '--assistant': 'assistant' };

function readOptions(argv) {
  const opts = { areas: [], specs: [], registry: null, workbench: null, assistant: null, list: false };
  let i = 0;
  while (i < argv.length) {
    const token = argv[i];
    if (token === '--list') {
      opts.list = true;
      i += 1;
    } else if (REPEATABLE[token]) {
      opts[REPEATABLE[token]].push(argv[i + 1]);
      i += 2;
    } else if (SINGLE[token]) {
      opts[SINGLE[token]] = argv[i + 1];
      i += 2;
    } else {
      console.error(`Unknown argument: ${token}`);
      process.exit(2);
    }
  }
  return opts;
}

function findCatalogue(explicit) {
  const tried = [
    explicit,
    process.env.TRINITY_REGISTRY || null,
    path.join(ROOT, '.cache', 'registry', 'registry.json'), // where resolve-registry.js puts it
    path.join(ROOT, '..', 'trinity-registry', 'registry.json'),
    path.join(ROOT, 'trinity-registry', 'registry.json'),
  ].filter(Boolean);
  const hit = tried.find(file => fs.existsSync(file));
  if (hit) return hit;
  throw new Error(
    `registry.json not found. Looked at:\n  ${tried.join('\n  ')}\n` +
    '  Fix: pass --registry <path> or set TRINITY_REGISTRY.'
  );
}

function readCatalogue(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read/parse registry at ${file}: ${err.message}`);
  }
  if (!Array.isArray(data.workAreas)) throw new Error(`Registry at ${file} has no "workAreas" array.`);
  return data;
}

function showCatalogue({ workAreas }) {
  console.log('Work areas in the catalogue:\n');
  workAreas.forEach(area => {
    const skillCount = area.provides?.skills?.length ?? 0;
    const version = area.latestVersion ?? '?';
    console.log(`  ${area.id}  —  ${area.displayName ?? ''}  (v${version}, ${skillCount} skills)`);
    if (area.description) console.log(`      ${area.description}`);
  });
}

/** Look up each requested id; every one must exist and name a repo and a tag. */
function pickAreas(catalogue, ids) {
  const byId = new Map(catalogue.workAreas.map(area => [area.id, area]));
  return ids.map(id => {
    const area = byId.get(id);
    if (!area) {
      throw new Error(`Work area "${id}" not in registry. Available: ${[...byId.keys()].join(', ')}`);
    }
    if (!area.repo || !area.latestTag) throw new Error(`Registry entry "${id}" is missing "repo" or "latestTag".`);
    return { name: area.id, repo: area.repo, ref: area.latestTag, status: 'active' };
  });
}

function previousAssistant(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).assistant;
  } catch {
    return undefined; // missing or unreadable: it gets replaced anyway
  }
}

function run(opts) {
  const catalogue = readCatalogue(findCatalogue(opts.registry));
  if (opts.list) {
    showCatalogue(catalogue);
    return;
  }
  if (!opts.areas.length) {
    console.error('Name at least one --area (see --list for what the catalogue offers).');
    process.exit(2);
  }

  const chosen = pickAreas(catalogue, opts.areas);
  const target = opts.workbench
    ? path.resolve(opts.workbench)
    : path.join(ROOT, 'trinity-memory', 'project', 'workbench.json');

  const workbench = {
    schemaVersion: 1,
    assistant: opts.assistant || previousAssistant(target) || 'claude-code',
    workAreas: chosen,
    activeSpecializations: opts.specs,
  };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(workbench, null, 2)}\n`, 'utf8');

  console.log(`✓ workbench.json written: ${target}`);
  console.log(`  AI assistant: ${workbench.assistant}`);
  chosen.forEach(area => console.log(`  + ${area.name} @ ${area.ref}  (${area.repo})`));
  if (opts.specs.length) console.log(`  specializations: ${opts.specs.join(', ')}`);
  console.log('\nNext: resolve-workspaces.js → apply-workspaces.js → sync-skills.js');
}

try {
  run(readOptions(process.argv.slice(2)));
} catch (err) {
  console.error(`\n${err.message}`);
  process.exit(1);
}
