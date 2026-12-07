#!/usr/bin/env node
'use strict';

/**
 * modules.js — the module cards seen together, from the command line (engine/lib/module-findings.js,
 * module-draft.js, module-links.js). Docs: trinity-app/docs/module.md.
 *
 *   node trinity.js modules check [--json] [--strict]   what the cards say together: code files without a module,
 *                                                      files only a parent takes, files in two modules and who owns
 *                                                      them, cycles in „Abhängigkeiten“, broken links in the text
 *                                                      (and each card's own check when there is one). --strict: exit 1
 *                                                      when there is a warning
 *   node trinity.js modules draft [--apply] [--json]    module cards suggested from the code (workspaces and their
 *                                                      package.json, supabase, tools, rule files); first a preview,
 *                                                      --apply writes them as drafts (status: draft), never over a card
 *   node trinity.js modules links [--fix]               broken relative links in the cards' text; --fix takes the ones
 *                                                      with a clear fix (the card moved up or down)
 *   node trinity.js modules move <id> <new-id>          move a module with its sub-modules; links and other cards'
 *                                                      „Abhängigkeiten“ follow
 *
 * Nothing here commits; the registries follow what is written (as after a save in the workbench).
 */

const { findProjectRoot } = require('./lib/paths.js');

const ROOT = findProjectRoot(process.cwd());
const [, , ...args] = process.argv;
const cmd = args[0] && !args[0].startsWith('--') ? args[0] : 'check';
const has = f => args.includes(f);
const out = s => console.log(s);

function check() {
  const F = require('./lib/module-findings');
  const r = F.findings(ROOT);
  if (has('--json')) { out(JSON.stringify(r, null, 2)); return r.list; }
  const pct = r.files ? Math.round((r.covered / r.files) * 100) : 100;
  out(`Abdeckung: ${r.covered} von ${r.files} Code-Dateien gehören zu einem Modul (${pct} %).`);
  if (r.unowned.n) {
    out(`✗ ${r.unowned.n} ohne Modul:`);
    for (const f of r.unowned.folders) out(`    ${f.folder} — ${f.n}`);
    if (r.unowned.more) out(`    … und ${r.unowned.more} weitere Ordner`);
  }
  for (const p of r.parentOnly) {
    out(`i ${p.n} nur im Eltern-Modul ${p.name} (${p.id}), kein Untermodul nimmt sie:`);
    for (const f of p.folders.slice(0, 8)) out(`    ${f.folder} — ${f.n}`);
    if (p.folders.length > 8 || p.more) out('    …');
  }
  const open = r.overlaps.filter(o => !o.owner), decided = r.overlaps.filter(o => o.owner);
  if (open.length) {
    // by the modules that share them: one line per pair, then its files
    const by = new Map();
    for (const o of open) { const k = [...o.modules].sort().join(', '); if (!by.has(k)) by.set(k, []); by.get(k).push(o.file); }
    out(`✗ ${open.length} Dateien in zwei oder mehr Modulen, ohne Besitzer:`);
    for (const [k, files] of [...by.entries()].sort((a, b) => b[1].length - a[1].length)) {
      out(`    ${k} — ${files.length}`);
      for (const f of files.slice(0, 5)) out(`        ${f}`);
      if (files.length > 5) out(`        … und ${files.length - 5} weitere`);
    }
    out('  → einem Modul geben (genauerer Pfad, oder aus dem anderen nehmen: „!pfad“), oder als geteilt eintragen: config.json → modules.shared');
  }
  if (decided.length) out(`i ${decided.length} Dateien in zwei Modulen, Besitzer nach dem genaueren Pfad (--json zeigt sie)`);
  if (r.shared) out(`i ${r.shared} geteilte Dateien (config.json → modules.shared)`);
  const cyc = r.list.filter(x => x.code === 'cycle');
  if (cyc.length) {
    out(`✗ ${cyc.length} Zyklen in „Abhängigkeiten“ (heißt: der Code ruft auf oder importiert):`);
    for (const c of cyc.slice(0, 60)) out(`    ${c.way.join(' → ')}`);
    if (cyc.length > 60) out(`    … und ${cyc.length - 60} weitere`);
    for (const g of r.list.filter(x => x.code === 'cycle-group')) out(`  i ${g.n} Module hängen im Kreis voneinander ab, z. B. ${g.way.join(' → ')}`);
  }
  for (const l of r.links) {
    out(`✗ ${l.file}: ${l.broken.length} Link(s) führen ins Leere`);
    for (const b of l.broken.slice(0, 10)) out(`    Zeile ${b.line}: ${b.target}${b.fix ? '  → ' + b.fix : ''}`);
  }
  if (r.links.some(l => l.broken.some(b => b.fix))) out('  → node trinity.js modules links --fix');
  for (const c of r.cards) for (const w of c.warnings) out(`✗ ${c.id}: ${w.message || w.code}`);
  if (!r.list.some(x => x.level === 'warn')) out('✓ keine Befunde');
  return r.list;
}

function draft() {
  const D = require('./lib/module-draft');
  const plan = D.plan(ROOT);
  if (has('--json') && !has('--apply')) { out(JSON.stringify(plan, null, 2)); return; }
  if (!plan.drafts.length) { out('✓ nichts vorzuschlagen: ' + (plan.skipped.length ? `${plan.skipped.length} Vorschläge gibt es schon als Karte` : 'kein Workspace, kein Paket, kein Backend gefunden')); return; }
  const shown = plan.drafts;
  for (const d of shown) {
    const pad = '  '.repeat(d.id.split('/').length - 1);
    out(`${pad}+ ${d.id} — ${d.name} (${d.values.art || 'Modul'})${d.from ? ' · aus ' + d.from : ''}`);
    out(`${pad}    ${(d.values.paths || []).slice(0, 4).join(', ')}${(d.values.paths || []).length > 4 ? ', …' : ''}`);
  }
  for (const s of plan.skipped) out(`= ${s.id}: gibt es schon${s.as && s.as !== s.id ? ' (als ' + s.as + ')' : ''}`);
  for (const h of plan.hints) out(`i ${h}`);
  if (!has('--apply')) { out(`→ ${shown.length} Entwürfe. Schreiben: node trinity.js modules draft --apply`); return; }
  const r = D.apply(ROOT, plan);
  for (const f of r.files) out(`✓ ${f}`);
  out(`✓ ${r.files.length} Entwürfe geschrieben (status: draft). Freigeben: in der Karte den Status setzen.`);
}

function links() {
  const L = require('./lib/module-links');
  if (has('--fix')) {
    const r = L.repair(ROOT);
    for (const c of r) for (const f of c.fixed) out(`✓ ${c.file}: ${f.target} → ${f.to}`);
    if (!r.length) out('✓ nichts zu reparieren');
    try { require('./lib/registry').refresh(ROOT, r.map(c => c.file)); } catch { /* the cards stand */ }
  }
  const b = L.broken(ROOT);
  for (const c of b) for (const x of c.broken) out(`✗ ${c.file}:${x.line} ${x.target}${x.fix ? '  → ' + x.fix : ''}`);
  if (!b.length) out('✓ alle Links in den Karten führen zu einer Datei');
  return b.length;
}

function move() {
  const [, id, to] = args.filter(a => !a.startsWith('--'));
  if (!id || !to) { console.error('usage: node trinity.js modules move <id> <neue-id>'); process.exit(2); }
  const r = require('./lib/module-links').move(ROOT, id, to);
  if (!r.ok) { console.error(`✗ ${id} → ${to}: ${{ missing: 'kein Modul mit dieser id', exists: 'Ziel gibt es schon', parent: 'Eltern-Modul gibt es nicht', inside: 'nicht in sich selbst', name: 'Ordnername ungültig' }[r.error] || r.error}`); process.exit(1); }
  out(`✓ ${r.from} → ${r.id}: ${r.files.length} Dateien, ${r.links} Links umgeschrieben${r.uses.length ? ', „Abhängigkeiten“ nachgezogen in ' + r.uses.join(', ') : ''}`);
  for (const x of r.refs) out(`! ${x.kind === 'agent' ? 'Agent' : 'Skill'} ${x.name} nennt noch ${x.id} — dort von Hand ändern`);
}

if (cmd === 'check' || cmd === 'coverage') { const list = check(); if (has('--strict') && list.some(x => x.level === 'warn')) process.exit(1); }
else if (cmd === 'draft') draft();
else if (cmd === 'links') { const n = links(); if (has('--strict') && n) process.exit(1); }
else if (cmd === 'move') move();
else { console.error('usage: node trinity.js modules [check|draft|links|move] …'); process.exit(2); }
