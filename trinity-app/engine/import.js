#!/usr/bin/env node
'use strict';

/**
 * import.js — the project's own skills, agents and rule files into the brain, from the command line
 * (skill trinity-import, lib/puzzle-import.js). A name is "<kind>:<name>" (skills, agents, rules) or a bare name.
 *
 *   node trinity.js import check [name …] [--json]   the check: reads only, scripts are never run
 *   node trinity.js import take <name>               into the brain (committed; the original stays in git); a rule file
 *                                                    as a draft beside its original; where the brain has it already,
 *                                                    the original gives way to Trinity's pointer (switch)
 */

const { findProjectRoot } = require('./lib/paths.js');
const im = require('./lib/puzzle-import');
const { forProject } = require('./lib/i18n.js');

const ROOT = findProjectRoot(process.cwd());
const [, , ...args] = process.argv;
const json = args.includes('--json');
const [what, ...names] = args.filter(a => a !== '--json');
const t = forProject(ROOT);

if (what === 'take') (async () => {
  if (!names[0]) { console.error(t('im.cli.usage')); process.exit(2); }
  const r = await im.take(ROOT, names[0]);
  if (json) { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); }
  if (!r.ok) { console.error(r.error); process.exit(1); }
  console.log(t(r.mode === 'switch' ? 'im.cli.switched' : r.draft ? 'im.cli.draft' : 'im.cli.took', { name: r.name, path: r.path }));
  process.exit(0);
})(); else {
if (what && what !== 'check') { console.error(t('im.cli.usage')); process.exit(2); }

const r = im.check(ROOT, names);
if (json) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
if (!r.items.length) { console.log(t('im.cli.none')); process.exit(0); }
for (const x of r.items) {
  console.log(`${x.key} → ${x.target} · ${t('im.res.' + x.result)}${x.mode === 'switch' ? ' · ' + t(x.ready ? 'bs.im.switch' : 'bs.im.notready') : ''}`);
  for (const c of x.checks) console.log(`  ${c.ok === 'y' ? '✓' : c.ok === 'stop' ? '✗' : '–'} ${t('im.c.' + c.key)}: ${t('im.w.' + c.key + '.' + c.why, { n: c.n || '' })}`);
}
}
