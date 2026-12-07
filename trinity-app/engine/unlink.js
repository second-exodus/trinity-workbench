/**
 * unlink.js
 *
 * Takes Trinity's pointers and parts out of the start folder again (lib/pointers.js): every file
 * listed in .zeiger.json that still carries the marker, and the part `trinity:zeiger` in the
 * instruction files, and Trinity's hooks and MCP entries. What the project wrote itself stays. Afterwards the folder trinity-workbench/
 * can simply be deleted. The next sync-skills writes the pointers again.
 *
 * Usage:
 *   node trinity.js unlink [--dry-run]
 */

const path = require('node:path');

const ROOT = require('./lib/project-root').findProjectRoot();
const DRY_RUN = process.argv.some(a => a === '--dry-run');
const fs = require('node:fs');
const r = require('./lib/pointers').unlink(ROOT, { dryRun: DRY_RUN });
const host = require('./lib/paths').paths(ROOT).host;

// hooks and MCP entries do not follow pointers: left behind they would call a trinity.js that is gone
if (!DRY_RUN) {
  const h = require('./lib/hooks').removeAll(ROOT);
  const m = require('./lib/mcp').apply(ROOT, { empty: true });
  for (const f of [...h.touched, ...m.touched].filter(f => !f.startsWith(path.resolve(ROOT) + path.sep))) {
    // a settings file that held nothing but Trinity's entries goes too
    let left = null;
    try { left = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* gone or not JSON */ }
    if (left && !Object.keys(left).length) fs.rmSync(f, { force: true });
    r.removed.push(path.relative(host, f).split(path.sep).join('/'));
  }
  // the marked part in the repo's own Git hooks (lib/registry.js): their own text stays
  for (const f of require('./lib/registry').removeGitHooks(ROOT)) r.removed.push(path.relative(host, f).split(path.sep).join('/'));
  for (const w of [...h.warnings, ...m.warnings]) console.log(`  ! ${w}`);
}

for (const f of r.removed) console.log(`  - ${path.relative(ROOT, path.join(host, f)).split(path.sep).join('/')}`);
if (DRY_RUN) console.log('[unlink] DRY RUN — no files written');
console.log(`[unlink] done — ${r.removed.length} removed`);
