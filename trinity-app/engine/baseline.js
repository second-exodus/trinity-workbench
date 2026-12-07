#!/usr/bin/env node
'use strict';

/**
 * baseline.js — Baseline and Bestandsaufnahme in a terminal, for assistants that have no Trinity MCP
 * (Copilot without MCP, a bare shell).
 *
 *   node trinity.js baseline          short view: the Baseline plus the most recent Bestandsaufnahme
 *   node trinity.js baseline bestand  take the Bestandsaufnahme now (writes trinity-memory/project/baseline.md, committed)
 *   node trinity.js baseline --json   the full data as JSON
 *
 * Decisions (tasks, picking a side of a difference, a way forward) are made in Übersicht › Baseline
 * or through the MCP tool trinity_baseline, not here.
 */

const nodePath = require('node:path');
const paths = require('./lib/paths.js');
const basisCheck = require('./lib/basis.js');
const stocktake = require('./lib/stocktake.js');
const i18n = require('./lib/i18n.js');

const projectDir = paths.findProjectRoot(process.cwd());
const cliArgs = process.argv.slice(2);
const tr = i18n.forProject(projectDir);
const workLang = i18n.resolveLang(projectDir);
const takeNow = cliArgs.includes('bestand');

function insideGitRepo() {
  try { return require('./lib/flows.js').isGitRepository(projectDir); } catch { return false; } // git missing
}

const baselineResult = basisCheck.check(projectDir, { lang: workLang });
const stockResult = stocktake.run(projectDir, { lang: workLang, write: takeNow, commit: insideGitRepo() });

function detailsOf(item) {
  const bits = [];
  if (item.who) bits.push(tr('bs.who.' + item.who));
  if (item.size) bits.push(item.size);
  if (item.taskId) bits.push(item.taskId);
  if (item.kind === 'diff' && item.pick) bits.push('✓ ' + item.data.labels[item.pick]);
  return bits.join(' · ');
}

function printSummary() {
  const shownTotal = baselineResult.items.length - baselineResult.counts.no;
  console.log(tr('bs.cli.head', { pct: baselineResult.pct, ok: baselineResult.counts.ok, n: shownTotal }));
  const day = (stockResult.at || new Date().toISOString()).slice(0, 10);
  console.log(tr('bs.r.head', { pct: stockResult.pct, after: stockResult.after, at: day }));

  for (const group of stockResult.groups) {
    console.log(`\n${tr('bs.g.' + group.group)}`);
    for (const item of group.items) {
      const extra = detailsOf(item);
      console.log(`  - ${stocktake.textOf(tr, item).title}` + (extra ? ` · ${extra}` : ''));
      if (item.kind !== 'diff') continue;
      for (const spot of item.data.files) console.log(`      ${spot.path}:${spot.line}  ${spot.text.split('\n')[0]}`);
    }
  }

  if (!takeNow) { console.log(`\n${tr('bs.cli.hint')}`); return; }
  const rel = nodePath.relative(projectDir, stocktake.reportFile(projectDir)).split(nodePath.sep).join('/');
  console.log(`\n${tr('bs.cli.wrote', { file: rel })}`);
}

// --json goes out via stdout.write with no process.exit afterwards: exiting early truncated piped output at 64 KB
if (cliArgs.includes('--json')) {
  process.stdout.write(JSON.stringify({ baseline: baselineResult, bestand: stockResult }, null, 2) + '\n');
} else {
  printSummary();
}
