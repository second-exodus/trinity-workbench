#!/usr/bin/env node
/**
 * scan-tests.js — which test IDs do the specs promise, which ones exist, which ran green?
 *
 *   node trinity.js scan-tests [--tests-dir <path>] [--results <path>]
 *
 *   --tests-dir  folder searched for test files, relative to the project (default: pilot/tests)
 *   --results    a Playwright results.json; its green tests feed verified-behavior.md (optional)
 *
 * A test ID looks like `<module>-<area>-<nnn>` (e.g. `login-ui-001`). Specs declare
 * them as the first cell of a table row in modules/<module>/{api,ui,spec}.md; tests
 * carry them in brackets at the start of their title: test('[login-ui-001] …').
 *
 * Writes, on every run, into <memoryDir>/tests/:
 *   inventory.md          every ID known from specs or tests, side by side (rebuilt)
 *   verified-behavior.md  IDs that passed at some point (rows are kept and updated)
 */

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = require('./lib/project-root');

/** Value following `flag` on the command line, or `fallback` when absent. */
function option(argv, flag, fallback) {
  const at = argv.indexOf(flag);
  const value = at < 0 ? undefined : argv[at + 1];
  return value ? value : fallback;
}

const cli = process.argv.slice(2);
const PROJECT     = projectRoot.findProjectRoot();
const SEARCH_ROOT = path.resolve(PROJECT, option(cli, '--tests-dir', 'pilot/tests'));
const RESULTS     = option(cli, '--results', null);
const OUT_DIR     = path.join(require('./lib/paths').paths(PROJECT).memoryDir, 'tests');
const MODULE_ROOT = require('./lib/modules').dir(PROJECT);   // Memory › Module, or the configured folder

const ID = '[a-z][a-z0-9]+-[a-z]+-\\d{3}';
const SPEC_FILES = ['api.md', 'ui.md', 'spec.md'];

// Test stacks we know how to read. Both use the same title convention today;
// a new stack only needs its own entry here.
const STACKS = [
  { name: 'playwright', suffixes: ['.spec.ts', '.spec.js', '.test.ts', '.test.js'], titleId: `(?:test|it)\\s*\\(\\s*['"\`]\\[(${ID})\\]` },
  { name: 'vitest',     suffixes: ['.spec.ts', '.spec.js', '.test.ts', '.test.js'], titleId: `(?:test|it)\\s*\\(\\s*['"\`]\\[(${ID})\\]` },
];

const dateStamp = () => new Date().toISOString().slice(0, 10);

/** Every capture group 1 of `pattern` (a source string) in `text`. */
function capturesOf(pattern, flags, text) {
  return [...text.matchAll(new RegExp(pattern, flags))].map(m => m[1]);
}

function filesBelow(dir, accept) {
  if (!fs.existsSync(dir)) return []; // no tests folder, no tests
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesBelow(entryPath, accept);
    return accept(entry.name) ? [entryPath] : [];
  });
}

/** id → { module, file } for every ID a module spec table lists. */
function declaredIds() {
  const declared = {};
  if (!fs.existsSync(MODULE_ROOT)) return declared;
  for (const moduleName of fs.readdirSync(MODULE_ROOT)) {
    const moduleDir = path.join(MODULE_ROOT, moduleName);
    if (!fs.statSync(moduleDir).isDirectory()) continue;
    const present = SPEC_FILES.filter(name => fs.existsSync(path.join(moduleDir, name)));
    for (const specName of present) {
      const text = fs.readFileSync(path.join(moduleDir, specName), 'utf8');
      for (const id of capturesOf(`^\\|\\s*(${ID})\\s*\\|`, 'gm', text)) {
        declared[id] = { module: moduleName, file: specName };
      }
    }
  }
  return declared; // id → the module and spec file that declare it
}

/** id → { file } for every ID found in a test title below SEARCH_ROOT. */
function implementedIds() {
  const allSuffixes = new Set(STACKS.flatMap(s => s.suffixes));
  const endsWithAny = (name, list) => [...list].some(sfx => name.endsWith(sfx));
  const found = {};
  for (const testFile of filesBelow(SEARCH_ROOT, name => endsWithAny(name, allSuffixes))) {
    const text = fs.readFileSync(testFile, 'utf8');
    for (const stack of STACKS.filter(s => endsWithAny(testFile, s.suffixes))) {
      for (const id of capturesOf(stack.titleId, 'g', text)) {
        found[id] = { file: path.relative(PROJECT, testFile) };
      }
    }
  }
  return found;
}

/** id → { date, status: 'green', title } for tests that passed in the given results.json. */
function greenThisRun(resultsFile) {
  if (!resultsFile || !fs.existsSync(resultsFile)) return {};
  const report = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
  const green = {};
  const pending = [report];
  while (pending.length) {
    const suite = pending.pop();
    for (const t of suite.tests || []) {
      const title = t.title || '';
      const hit = new RegExp(`\\[(${ID})\\]`).exec(title);
      if (hit && t.results?.[0]?.status === 'passed') {
        green[hit[1]] = { date: dateStamp(), status: 'green', title };
      }
    }
    pending.push(...[...(suite.suites || [])].reverse());   // depth-first, in file order
  }
  return green;
}

function inventoryMarkdown(declared, implemented) {
  const ids = [...new Set([...Object.keys(declared), ...Object.keys(implemented)])].sort();
  const row = id => {
    const spec = declared[id];
    const impl = implemented[id];
    return [
      id,
      spec?.module || id.split('-')[0],
      spec ? `✓ (${spec.file})` : '—',
      impl ? '✓' : '—',
      impl ? `\`${impl.file}\`` : '—',
    ];
  };
  const missing = ids.filter(id => declared[id] && !implemented[id]);
  const orphans = ids.filter(id => implemented[id] && !declared[id]);

  const md = [
    '# Test ID Inventory',
    '',
    `Generated: ${dateStamp()}  `,
    `Tests dir: \`${path.relative(PROJECT, SEARCH_ROOT)}\``,
    '',
    '| ID | Module | Spec | Implemented | File |',
    '|----|--------|------|-------------|------|',
    ...ids.map(id => `| ${row(id).join(' | ')} |`),
    '',
    '## Summary',
    `- Declared in specs: ${Object.keys(declared).length}`,
    `- Implemented in tests: ${Object.keys(implemented).length}`,
    `- Missing (declared, not implemented): ${missing.length}`,
    `- Orphan (implemented, not in spec): ${orphans.length}`,
  ];
  if (missing.length) {
    md.push('', '### Missing', ...missing.map(id => `- \`${id}\` (${declared[id].module}/${declared[id].file})`));
  }
  if (orphans.length) {
    md.push('', '### Orphan (no spec entry)', ...orphans.map(id => `- \`${id}\` → \`${implemented[id].file}\``));
  }
  return md.join('\n') + '\n';
}

/** Rows already in verified-behavior.md, so earlier green runs are not forgotten. */
function previousVerified(file) {
  if (!fs.existsSync(file)) return {};
  const known = {};
  const rowPattern = new RegExp(`^\\|\\s*(${ID})\\s*\\|\\s*(\\S+)\\s*\\|\\s*(\\S+)\\s*\\|\\s*(.+?)\\s*\\|`, 'gm');
  for (const [, id, date, status, title] of fs.readFileSync(file, 'utf8').matchAll(rowPattern)) {
    known[id] = { date, status, title: title.trim() };
  }
  return known;
}

function verifiedMarkdown(rows) {
  const body = Object.keys(rows).sort().map(id => {
    const r = rows[id];
    return `| ${id} | ${r.date} | ${r.status} | ${r.title} |`;
  });
  return [
    '# Verified Behavior',
    '',
    `Last updated: ${dateStamp()}`,
    '',
    '| ID | Date | Status | Description |',
    '|----|------|--------|-------------|',
    ...body,
  ].join('\n') + '\n';
}

function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true }); // first run: tests/ may not exist yet

  const declared    = declaredIds();
  const implemented = implementedIds();
  const green       = greenThisRun(RESULTS);

  fs.writeFileSync(path.join(OUT_DIR, 'inventory.md'), inventoryMarkdown(declared, implemented), 'utf8');

  const verifiedFile = path.join(OUT_DIR, 'verified-behavior.md');
  const merged = Object.assign(previousVerified(verifiedFile), green);
  fs.writeFileSync(verifiedFile, verifiedMarkdown(merged), 'utf8');

  console.log(`[scan-tests] wrote inventory.md and verified-behavior.md (${dateStamp()})`);
  console.log(`  Declared: ${Object.keys(declared).length}  Implemented: ${Object.keys(implemented).length}  Green this run: ${Object.keys(green).length}`);
}

run();
