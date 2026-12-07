/**
 * scan-coverage.js — rebuilds the task overview (taskboard.md) on request.
 *
 * The board lists every task: each flow with its steps, the tasks that belong to no flow, and the
 * old planned/ doing/ done/ folders for as long as a task still sits in one of them. Its text is
 * produced by lib/taskboard.js, which Trinity already runs after every task change; this command
 * just writes it deliberately (and creates the file if it is not there yet).
 *
 *   node trinity.js scan-coverage
 */

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = require('./lib/project-root');
const taskboard = require('./lib/taskboard');
const flowsLib = require('./lib/flows');

const ROOT = projectRoot.findProjectRoot();
const BOARD_FILE = taskboard.file(ROOT);
const TASK_ROOT = path.dirname(BOARD_FILE);
const relSlash = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');

if (!fs.existsSync(TASK_ROOT)) {
  console.error(`[scan-coverage] no task folder at ${TASK_ROOT}`);
  console.error('  Make a first task (node trinity.js task new "…") or set the project up with node trinity.js init-project');
  process.exit(1);
}

// With a flow in place the old planned/ doing/ done/ are dropped when empty (git still has whatever they held).
for (const gone of flowsLib.removeEmptyLegacy(ROOT)) console.log(`[scan-coverage] removed empty ${relSlash(gone)}/`);
fs.writeFileSync(BOARD_FILE, taskboard.build(ROOT), 'utf8');

console.log(`[scan-coverage] taskboard.md written anew (${new Date().toISOString().slice(0, 10)})`);

// one count per flow step (old buckets and loose tasks get their own label)
const labelOf = (t) => {
  if (t.legacy) return `${t.step}/ (alt)`;
  return t.flowName ? `${t.flowName} › ${t.stepName}` : 'Ohne Ablauf';
};
const counts = new Map();
const everyTask = flowsLib.scanAllTasks(ROOT);
for (const t of everyTask) counts.set(labelOf(t), (counts.get(labelOf(t)) || 0) + 1);
for (const [label, n] of counts) console.log(`  ${label}: ${n}`);
if (everyTask.length === 0) console.log('  no tasks yet');
