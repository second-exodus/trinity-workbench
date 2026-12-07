'use strict';

const fs = require('node:fs');
const path = require('node:path');

const flows = require('./flows.js');

/**
 * Das Aufgaben-Archiv: <tasks>/archiv/T-XXXX/. Der Ordner zieht mit git mv dorthin, die Nummer bleibt, und
 * .archiv.json merkt sich Ablauf und Status für den Rückweg. flows.scanAllTasks lässt den Ordner aus, also tauchen
 * archivierte Aufgaben nicht auf Board, Liste, Filtern, Zählern und in trinity_list auf; newId kennt ihre Nummern.
 *
 *   list(root)                  die Archivierten: [{ id, title, kind, flow, flowName, step, stepName, at, rel }]
 *   one(root, id)               eine zum Lesen: { task, files }
 *   ids(root)                   [{ id }] für newId
 *   archive / restore / remove  mit { commit }; remove nimmt eine aktive oder eine archivierte Aufgabe
 *
 * Wiederherstellen legt sie in den alten Status; gibt es den nicht mehr, in den ersten Status des Standard-Ablaufs.
 */

const FOLDER = 'archiv';
const NOTE = '.archiv.json';
const ID_RE = flows.ID_RE;

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const fail = (error, detail) => ({ ok: false, error, ...(detail ? { detail } : {}) });
const msg = (root, key, vars) => 'trinity: ' + require('./i18n').commitMsg(root, key, vars);

// task.md first, then spec.md, else the first Markdown file the folder lists
const mainOf = dir => {
  const named = ['task.md', 'spec.md'].map(n => path.join(dir, n)).find(f => fs.existsSync(f));
  if (named) return named;
  let names;
  try { names = fs.readdirSync(dir); } catch { return null; }
  const md = names.find(n => n.endsWith('.md'));
  return md ? path.join(dir, md) : null;
};

function entries(root) {
  const out = [];
  for (const base of flows.taskBases(root)) {
    const dir = path.join(base, FOLDER);
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && ID_RE.test(e.name.toUpperCase())).map(e => e.name); } catch { continue; }
    for (const n of names) out.push({ id: n.toUpperCase(), base, dir: path.join(dir, n) });
  }
  return out;
}

const ids = root => entries(root).map(e => ({ id: e.id }));

function view(root, e) {
  const file = mainOf(e.dir);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* an empty folder still shows its number */ }
  const fm = flows.parseTaskHeader(text);
  const heading = (text.match(/^# (.+)$/m) || [])[1];
  const note = readJson(path.join(e.dir, NOTE));
  return { id: e.id, key: e.id, title: fm.title || (heading ? heading.trim() : '') || e.id, kind: fm.kind || fm.type || '', fields: fm, flow: note.flow || '', flowName: note.flowName || '', step: note.step || '',
    stepName: note.stepName || fm.status || '', at: note.at || '', archived: true, rel: file ? path.relative(root, file).split(path.sep).join('/') : '' };
}

/** Newest first. */
function list(root) {
  return entries(root).map(e => view(root, e)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

const find = (root, id) => entries(root).find(e => e.id === String(id || '').toUpperCase()) || null;

/** One archived task to read: its main file first, then the other markdown files. */
function one(root, id) {
  const e = find(root, id);
  if (!e) return fail('missing');
  const main = mainOf(e.dir);
  const name = main ? path.basename(main) : '';
  const others = fs.readdirSync(e.dir).filter(n => n.endsWith('.md') && n !== name).sort();
  const files = (name ? [name, ...others] : others).map(n => ({ name: n, text: fs.readFileSync(path.join(e.dir, n), 'utf8') }));
  return { ok: true, task: view(root, e), files };
}

function archive(root, id, { commit = false } = {}) {
  let t;
  try { t = flows.lookupTaskById(root, id); } catch (e) { return fail('missing', e.message); }
  if (!t.id) return fail('noid');
  const to = path.join(flows.baseOf(root, t.dir), FOLDER, t.id);
  if (fs.existsSync(to)) return fail('exists');
  const flat = path.dirname(t.file) !== t.dir;   // the old form: a single file
  const from = flat ? t.file : t.dir;
  if (flat) { fs.mkdirSync(to, { recursive: true }); fs.renameSync(t.file, path.join(to, 'task.md')); }
  else flows.gitMoveFolder(root, t.dir, to);
  const note = { flow: t.flow, flowName: t.flowName, step: t.step, stepName: t.stepName, legacy: !!t.legacy, at: new Date().toISOString() };
  fs.writeFileSync(path.join(to, NOTE), JSON.stringify(note, null, 2) + '\n', 'utf8');
  const r = flows.saved(root, commit, [from, to], msg(root, 'task.archived', { id: t.id }), false);
  return { ok: true, id: t.id, committed: !!r.committed, error: r.error || null };
}

/** Where a restored task goes: its old step, else the first step of the default flow, else straight in tasks/. */
function target(root, e, note) {
  const cfg = flows.loadWorkflowConfig(root);
  if (note.legacy && note.step) return { dir: path.join(e.base, note.step, e.id), stepName: '' };
  if (!note.flow && !note.step) return { dir: path.join(e.base, e.id), stepName: '' };
  const flow = cfg.flows.find(f => f.id === note.flow);
  const step = flow && flow.steps.find(s => flows.stepFolderName(s) === note.step);
  if (step) return { dir: path.join(e.base, flow.id, note.step, e.id), stepName: step.name };
  const std = flows.selectWorkflowFlow(cfg);
  if (std && std.steps[0]) return { dir: path.join(e.base, std.id, flows.stepFolderName(std.steps[0]), e.id), stepName: std.steps[0].name, moved: true };
  return { dir: path.join(e.base, e.id), stepName: '', moved: true };
}

function restore(root, id, { commit = false } = {}) {
  const e = find(root, id);
  if (!e) return fail('missing');
  if (flows.scanAllTasks(root).some(t => t.id === e.id)) return fail('exists');
  const note = readJson(path.join(e.dir, NOTE));
  const to = target(root, e, note);
  if (fs.existsSync(to.dir)) return fail('exists');
  flows.gitMoveFolder(root, e.dir, to.dir);
  fs.rmSync(path.join(to.dir, NOTE), { force: true });
  if (to.stepName) { const f = mainOf(to.dir); if (f) flows.writeStatus(f, to.stepName); }
  const r = flows.saved(root, commit, [e.dir, to.dir], msg(root, 'task.restored', { id: e.id }), false);
  return { ok: true, id: e.id, stepName: to.stepName, moved: !!to.moved, committed: !!r.committed, error: r.error || null };
}

/** The task's folder with everything in it is gone. */
function remove(root, id, { commit = false } = {}) {
  let t = null;
  try { t = flows.lookupTaskById(root, id); } catch { /* maybe archived */ }
  if (t) {
    if (!t.id) return fail('noid');
    const flat = path.dirname(t.file) !== t.dir;
    const gone = flat ? t.file : t.dir;
    fs.rmSync(gone, { recursive: true, force: true });
    const r = flows.saved(root, commit, [gone], msg(root, 'task.deleted', { id: t.id }), false);
    return { ok: true, id: t.id, committed: !!r.committed, error: r.error || null };
  }
  const e = find(root, id);
  if (!e) return fail('missing');
  fs.rmSync(e.dir, { recursive: true, force: true });
  const r = flows.saved(root, commit, [e.dir], msg(root, 'task.deleted', { id: e.id }), false);
  return { ok: true, id: e.id, committed: !!r.committed, error: r.error || null };
}

module.exports = { list, one, ids, archive, restore, remove, FOLDER, NOTE };
