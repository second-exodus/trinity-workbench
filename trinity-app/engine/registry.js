#!/usr/bin/env node
'use strict';

/**
 * registry.js — write the REGISTRY.md files (engine/lib/registry.js).
 *
 *   node trinity.js registry               write every registry that changed, and the pointer in every instruction file;
 *                                          says whether the repo's Git hooks carry the registry part (writes none)
 *   node trinity.js registry --git-hooks   the same, and put the marked part into the repo's Git hooks (pre-commit,
 *                                          post-merge, post-checkout) — only when asked, they lie outside the workbench
 *   node trinity.js registry --check       write nothing; exit 1 and list what is outdated
 *   node trinity.js registry --hold [min]  an import is about to write many brain files: the running workbench and the
 *                                          AI hooks leave the registries alone (default 10 min, at most until --release)
 *   node trinity.js registry --release     end the hold and write the registries once
 *
 * A script that writes brain or memory files directly (without Trinity's save) runs `node trinity.js registry` after it:
 * the same lists a save in the workbench would have written. Docs: trinity-app/docs/registry.md
 */

const path = require('node:path');

const registry = require('./lib/registry');

const ROOT = require('./lib/project-root').findProjectRoot();
const args = [...process.argv.slice(2)];
const has = f => args.includes(f);
const rel = f => path.relative(ROOT, f).split(path.sep).join('/');

if (has('--hold')) {
  const min = Number(args[args.indexOf('--hold') + 1]);
  registry.hold(ROOT, { reason: 'node trinity.js registry --hold', ms: (Number.isFinite(min) && min > 0 ? min : 10) * 60000, pid: 0 });
  console.log(`✓ Registries gehalten bis ${new Date(registry.held(ROOT).until).toLocaleTimeString()} — Ende: node trinity.js registry --release`);
  process.exit(0);
}
const check = has('--check');
const r = has('--release') ? registry.release(ROOT) : registry.build(ROOT, { check });
if (check) {
  for (const f of r.outdated) console.log(`✗ ${f}`);
  if (r.outdated.length) console.log('→ node trinity.js registry');
  else console.log('✓ registries up to date');
  process.exit(r.outdated.length ? 1 : 0);
}
for (const f of r.changed) console.log(`✓ ${rel(f)}`);
for (const f of r.removed) console.log(`− ${rel(f)}`);
if (!r.changed.length && !r.removed.length) console.log('✓ registries up to date');
// Git keeps them current while no workbench and no AI runs (before a commit, after a merge and a checkout). The hooks
// lie in the repo (often above the workbench), so this command puts them there only when asked (T5, 2026-11-24); the
// workbench and the AI's session start still do it when the kern part record:registry-git is on.
if (has('--git-hooks')) {
  const g = registry.gitHookState(ROOT);
  if (g.off) console.log('i Git-Hooks der Registry sind ausgeschaltet: Kern-Teil „Registry bei jedem Commit mitnehmen“ (record:registry-git, config.json → kern.off).');
  for (const f of registry.installGitHooks(ROOT)) console.log(`✓ ${rel(f)}`);
} else {
  const g = registry.gitHookState(ROOT);
  if (g.where && !g.off && !g.own && g.missing.length) console.log(`i Git-Hooks ohne Registry-Teil (${g.missing.join(', ')} in ${g.where}). Einrichten: node trinity.js registry --git-hooks`);
}
