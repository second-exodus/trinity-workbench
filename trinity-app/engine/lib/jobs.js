'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * Aufträge: a task type can name its agent workflow and the step that starts it (TYPE.md
 * workflow: / start-at:, lib/kinds.js). A task moved into that step hands the AI its job,
 * like "An die KI geben" does by hand:
 *
 *   Auftrag: T-142 „Login-Tests“ ist jetzt in „In Arbeit“. Arbeite sie mit dem Workflow
 *   „Tests für eine Spec“ ab: trinity-brain/agents/workflows/tests-fuer-spec.md
 *
 * Moved by the AI (node trinity.js task move, the MCP tool) it reads the job in the answer.
 * Moved in the workbench, the job waits on this machine (.cache/jobs.json) until the
 * next session starts (task summary start) — or someone copies it from the board.
 */

const fileOf = root => require('./storage-names').sibling(root, path.join(root, '.cache'), 'auftraege.json', 'jobs.json');
const rel = (root, p) => path.relative(root, p).split(path.sep).join(path.posix.sep);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** The workflow a task type names, with its agents in order: { id, name, file, steps: [[agent, …], …] } or null. */
function workflowOf(root, kind) {
  if (!kind || !kind.workflow) return null;
  const wfs = require('./workflows');
  const wf = wfs.list(root).find(w => w.id === kind.workflow);
  if (!wf) return null;
  const byId = Object.fromEntries(wf.nodes.map(n => [n.id, n.agent]));
  return { id: wf.id, name: wf.name, file: rel(root, path.join(wfs.dir(root), wf.id + '.md')),
    steps: wfs.plan(wf).steps.map(s => s.map(id => byId[id]).filter(Boolean)) };
}

/** Does this step start the type's workflow? start-at names the step's folder or its name. */
function starts(kind, step) {
  if (!kind || !kind.workflow || !kind.startAt || !step) return false;
  const flows = require('./flows.js');
  const want = String(kind.startAt).toLowerCase();
  return want === flows.stepFolderName(step).toLowerCase() || want === flows.toTaskSlug(step.name);
}

/** A task that just arrived in a step → its job, or null when its type starts nothing there. */
function forMove(root, task, step) {
  const kinds = require('./kinds.js');
  const kind = kinds.lookupTaskType(root, task.kind || 'standard');
  if (!starts(kind, step)) return null;
  const wf = workflowOf(root, kind);
  if (!wf) return null;
  const t = require('./i18n').forProject(root);
  return { aufgabe: task.id, titel: task.title || '', schritt: step.name, workflow: wf.id, workflowName: wf.name, datei: wf.file, fuer: kind.jobFor || 'hier',
    text: textOf(root, { aufgabe: task.id, titel: task.title, schritt: step.name, workflowName: wf.name, datei: wf.file }) };
}
const textOf = (root, a) => require('./i18n').forProject(root)('auftrag.text', { id: a.aufgabe, title: a.titel || a.aufgabe, step: a.schritt, workflow: a.workflowName, file: a.datei });

// ── a job that travels with the task (auftrag-fuer: alle | erster): AUFTRAG.json in its folder, in git ──

const CARRIED = 'JOB.json';
const carriedFile = (root, dir) => require('./storage-names').sibling(root, dir, 'AUFTRAG.json', CARRIED);
const takenFile = root => require('./storage-names').sibling(root, path.join(root, '.cache'), 'auftraege-genommen.json', 'taken-jobs.json');
const takenList = root => { const l = readJson(takenFile(root)); return Array.isArray(l) ? l : []; };
const keyOf = a => `${a.aufgabe}|${a.workflow}|${a.t}`;
function markTaken(root, a) {
  try { fs.mkdirSync(path.dirname(takenFile(root)), { recursive: true }); fs.writeFileSync(takenFile(root), JSON.stringify([...takenList(root), keyOf(a)].slice(-500)), 'utf8'); } catch { /* handed again next time */ }
}

/**
 * Before the move is committed: an old job in the task's folder goes (the task moved on), a new one
 * that travels is written. Moved by the AI, it already has the job: "alle" keeps it for the others,
 * "erster" is done. → the file written, or ''.
 */
function carry(root, dir, a, { byAi = false } = {}) {
  const f = carriedFile(root, dir);
  try { fs.unlinkSync(f); } catch { /* none */ }
  if (!a || a.fuer === 'hier' || (byAi && a.fuer === 'erster')) return '';
  const { text, ...job } = a;
  const out = { ...job, t: new Date().toISOString() };
  fs.writeFileSync(f, JSON.stringify(out, null, 2) + '\n', 'utf8');
  if (byAi) markTaken(root, out);
  return f;
}

/** The jobs travelling with tasks that this machine has not taken yet. */
function carried(root) {
  const out = [], taken = new Set(takenList(root));
  let tasks = [];
  try { tasks = require('./flows').scanAllTasks(root); } catch { /* none */ }
  for (const task of tasks) {
    if (!task.dir) continue;
    const file = carriedFile(root, task.dir);
    const a = readJson(file);
    if (a && a.aufgabe && !taken.has(keyOf(a))) out.push({ ...a, file });
  }
  return out;
}

/** The jobs waiting on this machine. */
function pending(root) { const l = readJson(fileOf(root)); return Array.isArray(l) ? l : []; }

/** Keep a job until the next session; the same task and workflow only once. */
function queue(root, a) {
  if (!a) return;
  const l = pending(root).filter(x => !(x.aufgabe === a.aufgabe && x.workflow === a.workflow));
  l.push({ ...a, t: new Date().toISOString() });
  try { fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true }); fs.writeFileSync(fileOf(root), JSON.stringify(l, null, 2), 'utf8'); } catch { /* the board still shows it */ }
}

/**
 * The waiting jobs, handed over once: this machine's list is empty afterwards. Jobs travelling with a
 * task come too — "alle": once per machine; "erster": the file goes and that is committed, so after
 * the next pull nobody else gets it.
 */
function take(root) {
  const l = pending(root);
  if (l.length) { try { fs.unlinkSync(fileOf(root)); } catch { /* read again next time */ } }
  const gone = [];
  for (const a of carried(root)) {
    const { file, ...job } = a;
    l.push({ ...job, text: textOf(root, job) });
    markTaken(root, job);
    if (job.fuer === 'erster') { try { fs.unlinkSync(file); gone.push(file); } catch { /* taken here anyway */ } }
  }
  if (gone.length) {
    const flows = require('./flows.js');
    try { flows.commitChangedFiles(root, gone, `task: auftrag ${l.filter(x => x.fuer === 'erster').map(x => x.aufgabe).join(' ')}`, false); } catch { /* the next commit takes it along */ }
  }
  return l;
}

module.exports = { CARRIED, workflowOf, starts, forMove, pending, queue, take, carry, carried };
