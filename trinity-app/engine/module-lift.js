#!/usr/bin/env node
'use strict';

/**
 * module-lift.js — own fields many modules have alike → into a project template (engine/lib/modules.js › liftLocal).
 * The modules' text stays as it is; only their head lines "template" and "local" change. Writes nothing without --apply.
 *
 *   node trinity.js module-lift                              plan: into the standard template
 *   node trinity.js module-lift --template mnemorya --name "Mnemorya"   plan: into a new template (a copy) or another one
 *   node trinity.js module-lift … --group "Weitere Felder" --min 3 --ids mobile-app,mobile-app/sync
 *   node trinity.js module-lift … --apply [--commit]        write the template and the modules (one commit with --commit)
 *
 * Docs: trinity-app/docs/module.md › Eigene Felder in die Vorlage heben
 */

const { findProjectRoot } = require('./lib/project-root.js');
const modules = require('./lib/modules');

const ROOT = findProjectRoot(process.cwd());
const [, , ...args] = process.argv;
const has = f => args.includes(f);
const val = f => { const i = args.indexOf(f); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : ''; };

const r = modules.liftLocal(ROOT, {
  template: val('--template'), name: val('--name'), group: val('--group'),
  min: Number(val('--min')) > 0 ? Number(val('--min')) : 2,
  ids: val('--ids') ? val('--ids').split(',').map(s => s.trim()).filter(Boolean) : null,
  apply: has('--apply'), commit: has('--commit'),
});
for (const c of r.conflicts || []) console.log(`i ${c.id}: ${c.why === 'template' ? 'steht schon in der Vorlage' : 'nicht überall gleich, bleibt eigenes Feld'}`);
if (!r.ok) {
  console.log(`✗ ${r.error === 'changes' ? `Der Text von ${(r.skipped || []).map(s => s.id).join(', ')} würde sich ändern; nichts geschrieben.` : r.error}`);
  process.exit(1);
}
if (!r.fields.length) { console.log('✓ Kein eigenes Feld, das mehrere Module gleich haben.'); process.exit(0); }
console.log(`${r.applied ? '✓' : '→'} Vorlage „${r.template}“ bekommt: ${r.fields.join(', ')}`);
console.log(`${r.applied ? '✓' : '→'} ${r.modules.length} Module, Text unverändert (nur template und local im Kopf)`);
for (const s of r.skipped || []) console.log(`i ${s.id} bleibt bei seiner Vorlage (${s.why})`);
if (r.applied) for (const f of r.files) console.log(`  ${f}`);
else console.log('Schreiben: dieselbe Zeile mit --apply');
