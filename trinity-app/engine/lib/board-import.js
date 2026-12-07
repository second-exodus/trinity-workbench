'use strict';

/**
 * board-import.js — tasks out of a hand-kept Markdown board (a TASKBOARD.md with tables under status headings), read
 * only: the file is never changed.
 *
 *   ## In Progress                          a heading names the status of the tables below it:
 *   | ID | Titel | Typ | Notiz |             done  … done, erledigt, fertig, abgeschlossen, closed, completed
 *   |----|-------|-----|-------|             doing … in progress, doing, in arbeit, wip, review, aktiv, active
 *   | #26 | Export als CSV | Bug | … |       open  … open, offen, to do, planned, geplant, backlog, neu, new
 *
 *   Columns by their name (any case): id (ID, #, Nr, Key), title (Titel, Title, Name, Aufgabe, Task — required: a
 *   table without it, like a sync log, is left out), type (Typ, Type, Art, Kind), note (Notiz, Note, Beschreibung,
 *   Description, Details, Kommentar). Every other column goes into the text as "- **Name:** value".
 *   A heading without a status word (e.g. "Buckets (Container, keine Tasks)") is skipped; map gives a heading its
 *   status by hand: { "<part of the heading>": "open" | "doing" | "done" | "skip" }.
 *
 *   parse(text, map)        → [{ heading, status, columns, rows: [{ id, title, type, note, extra: [[name, value]] }] }]
 *   plan(root, file, opts)  → { file (from the project), flow: { id, name, create }, items, sections } — writes nothing
 *       items: [{ key, source, title, type, kind, status, step, section, exists (the task that has it), dup }]
 *   apply(root, file, opts) → plan + created: [ids], one commit "trinity: … übernommen"
 *   opts: { flow, map, commit, push }
 *
 * Every task gets "source: md:<file>#<key>" in its head — key = the row's id, else its title as a slug — so a second
 * run creates only rows that are new (also against archived tasks). The status picks the step of the flow: open → first,
 * doing → second, done → last. Without any flow the Kanban starter is set up first (as task migrate does).
 * Docs: trinity-app/docs/flows.md › Import from a Markdown board.
 */

const fs = require('node:fs');
const path = require('node:path');
const flows = require('./flows.js');

const COLS = {
  id: /^(id|#|nr\.?|no\.?|nummer|key|schlüssel)$/i,
  title: /^(titel|title|name|aufgabe|task|summary|thema)$/i,
  type: /^(typ|type|art|kind|sorte)$/i,
  note: /^(notiz|notizen|note|notes|beschreibung|description|details|kommentar|comment|text)$/i,
};
// checked in this order: "Sprint 1 (abgeschlossen)" is done, "In Progress" doing
const STATUS = [
  ['done', /\b(done|erledigt|fertig|abgeschlossen|closed|completed?|resolved)\b/i],
  ['doing', /\b(in progress|doing|in arbeit|wip|review|aktiv|active|ongoing)\b/i],
  ['open', /\b(open|offen|to ?do|planned|geplant|backlog|neu|new|ideen|ideas)\b/i],
];
const PLACES = { open: 'first', doing: 'doing', done: 'last' };
const EMPTY_ID = /^(_?neu_?|_?new_?|[-–—]|tbd|\?)?$/i;

const slash = p => p.split(path.sep).join(path.posix.sep);
/** Cells of one table line: split at "|" that are not escaped, the outer pipes dropped. */
function cells(line) {
  const out = [];
  let cur = '';
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (s[i] === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += s[i];
  }
  out.push(cur.trim());
  return out;
}
const isRule = line => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const plain = s => String(s || '').replace(/[*_`~]/g, '').trim();

function statusOf(heading, map = {}) {
  for (const [part, st] of Object.entries(map || {})) if (part && heading.toLowerCase().includes(String(part).toLowerCase())) return st;
  for (const [st, re] of STATUS) if (re.test(heading)) return st;
  return 'skip';
}

function parse(text, map = {}) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
  const sections = [];
  let heading = '', status = 'skip', inCode = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { inCode = !inCode; continue; }
    if (inCode) continue;
    const h = /^(#{2,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) { heading = h[2].trim(); status = statusOf(heading, map); continue; }
    if (!/^\s*\|/.test(line) || !isRule(lines[i + 1] || '')) continue;
    // a table: its head, the rule, its rows
    const head = cells(line);
    const col = {};
    head.forEach((name, n) => { for (const [k, re] of Object.entries(COLS)) if (col[k] === undefined && re.test(plain(name))) col[k] = n; });
    const rows = [];
    let j = i + 2;
    for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
      const c = cells(lines[j]);
      const title = col.title !== undefined ? c[col.title] || '' : '';
      if (!plain(title)) continue;
      const extra = head.map((name, n) => [plain(name), c[n] || '', n]).filter(([name, v, n]) => name && v && !Object.values(col).includes(n)).map(([name, v]) => [name, v]);
      rows.push({ id: col.id !== undefined ? plain(c[col.id]) : '', title: title.trim(), type: col.type !== undefined ? plain(c[col.type]) : '', note: col.note !== undefined ? (c[col.note] || '').trim() : '', extra });
    }
    sections.push({ heading, status: col.title === undefined ? 'skip' : status, noTitle: col.title === undefined, columns: head.map(plain), rows });
    i = j - 1;
  }
  return sections;
}

// "#26" → "26" (the source reads md:<file>#26); a row without an id is known by its title
const keyOf = row => (EMPTY_ID.test(row.id) ? flows.toTaskSlug(plain(row.title)).slice(0, 60) : row.id.replace(/\s+/g, '').replace(/^#+/, '') || flows.toTaskSlug(plain(row.title)).slice(0, 60));

function relFile(root, file) {
  const abs = path.resolve(root, file);
  return { abs, rel: slash(path.relative(root, abs)) };
}

function plan(root, file, { flow: flowRef, map } = {}) {
  const { abs, rel } = relFile(root, file);
  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch (e) { throw new Error(`${rel}: ${e.code === 'ENOENT' ? 'gibt es nicht' : e.message}`); }
  const sections = parse(text, map);
  const cfg = flows.loadWorkflowConfig(root);
  const target = flowRef ? flows.selectWorkflowFlow(cfg, flowRef) : flows.selectWorkflowFlow(cfg);
  const flow = target || flows.normalizeWorkflowConfig({ flows: [flows.kanbanFor(root)] }).flows[0];
  // what is there already: active tasks and archived ones, by their source
  const have = new Map();
  for (const t of flows.scanAllTasks(root, cfg)) if (t.fields && t.fields.source) have.set(t.fields.source, t.id || t.key);
  try { for (const t of require('./task-archive').list(root)) if (t.fields && t.fields.source) have.set(t.fields.source, t.id); } catch { /* no archive */ }
  const items = [], seen = new Set();
  for (const s of sections) {
    if (s.status === 'skip') continue;
    for (const row of s.rows) {
      const key = keyOf(row);
      const source = `md:${rel}#${key}`;
      const step = flows.stepAt(flow, PLACES[s.status]);
      items.push({ key, source, title: row.title.replace(/\*\*/g, '').trim(), type: row.type, id: EMPTY_ID.test(row.id) ? '' : row.id,
        status: s.status, step: step.name, section: s.heading, exists: have.get(source) || '', dup: seen.has(source), row });
      seen.add(source);
    }
  }
  return {
    file: rel, flow: { id: flow.id, name: flow.name, create: !target }, items,
    sections: sections.map(s => ({ heading: s.heading, status: s.status, rows: s.rows.length, noTitle: !!s.noTitle })),
  };
}

/** The text of one task: the note, the other columns, where it came from. */
function bodyOf(root, p, it) {
  const tw = require('./i18n').forProject(root);
  const where = ['`' + p.file + '`', it.section, it.id].filter(Boolean).join(' › ');
  const extra = it.row.extra.map(([n, v]) => `- **${n}:** ${v}`);
  return [it.row.note, extra.join('\n'), tw('bimp.source', { where })].filter(Boolean).join('\n\n');
}

function apply(root, file, { flow: flowRef, map, commit = false, push = false } = {}) {
  const p = plan(root, file, { flow: flowRef, map });
  const todo = p.items.filter(it => !it.exists && !it.dup);
  if (!todo.length) return { ...p, created: [] };
  const touched = [];
  if (p.flow.create) {
    const cfg = flows.loadWorkflowConfig(root);
    // the starter flow on the way; CLAUDE.md & co. stay as they are (task sync writes the part when asked)
    flows.storeWorkflowConfig(root, { flows: [...cfg.flows, { ...flows.kanbanFor(root), default: !cfg.flows.some(f => f.default) }] }, { instructions: false });
    const P = require('./paths').paths(root);
    touched.push(path.join(P.projectDir, 'workflow.json'), path.join(P.tasksDir, p.flow.id));
  }
  const created = [];
  for (const it of todo) {
    // the type column: a task type of the project when it has one by that name, else kept as a plain label (createTask)
    const t = flows.addNewTask(root, { title: it.title.slice(0, 200), flow: p.flow.id, kind: it.type, at: PLACES[it.status], body: bodyOf(root, p, it), fields: { source: it.source } });
    created.push(t.id);
    touched.push(t.dir);
  }
  touched.push(require('./taskboard').file(root));
  const res = commit ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'board.imported', { n: created.length, file: p.file }), push, 'board') : {};   // asked for by a person, like task new
  return { ...p, created, ...res };
}

// ── a batch from JSON: many tasks in one process and one commit ──

/**
 * task import <file.json> — what the helper who filled 290 tasks needed instead of ~900 node starts:
 *   [ { key?, title, body?, kind?, label?, flow?, step?, parent?, iteration?, links?, set?: { field: value }, source? } ]
 *   or { "tasks": [ … ] }
 *   kind     a task type of the project (else a problem; label: true keeps it as a plain label)
 *   step     number or name of a step in its flow (default: the first)
 *   parent / links   a task here (T-XXXX), in another repo (repo:T-XXXX) or another item of the file ("@key"; it is
 *            created first)
 *   set      fields of its type, checked like task set
 *   source   (else "json:<file>#<key>" when it has a key): a second run skips what is there already
 * Everything is checked before anything is written; one problem and nothing happens.
 */
function readBatch(abs) {
  let data;
  try { data = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new Error(`${path.basename(abs)}: ${e.code === 'ENOENT' ? 'gibt es nicht' : 'kein gültiges JSON (' + e.message + ')'}`); }
  const list = Array.isArray(data) ? data : Array.isArray(data && data.tasks) ? data.tasks : null;
  if (!list) throw new Error(`${path.basename(abs)}: erwartet eine Liste von Aufgaben oder { "tasks": [ … ] }`);
  return list;
}
const refsOf = it => [it.parent, ...(Array.isArray(it.links) ? it.links : String(it.links || '').split(/[\s,;]+/))].map(x => String(x || '').trim()).filter(x => x.startsWith('@')).map(x => x.slice(1));

function planJson(root, file, { flow: flowRef } = {}) {
  const K = require('./kinds'), H = require('./hierarchy');
  const { abs, rel } = relFile(root, file);
  const list = readBatch(abs);
  const cfg = flows.loadWorkflowConfig(root);
  const starter = cfg.flows.length ? null : flows.normalizeWorkflowConfig({ flows: [flows.kanbanFor(root)] }).flows[0];
  const have = new Map();
  for (const t of flows.scanAllTasks(root, cfg)) if (t.fields && t.fields.source) have.set(t.fields.source, t.id || t.key);
  try { for (const t of require('./task-archive').list(root)) if (t.fields && t.fields.source) have.set(t.fields.source, t.id); } catch { /* no archive */ }
  const keys = new Map(), seen = new Set(), tasks = flows.scanAllTasks(root, cfg);
  const items = list.map((raw, n) => {
    const it = raw && typeof raw === 'object' ? raw : {};
    const problems = [];
    const title = String(it.title || '').replace(/\r?\n/g, ' ').trim();
    if (!title) problems.push('ohne Titel');
    const key = it.key != null ? String(it.key) : '';
    if (key) { if (keys.has(key)) problems.push(`Schlüssel „${key}“ doppelt`); keys.set(key, n); }
    const source = it.source ? String(it.source) : key ? `json:${rel}#${key}` : '';
    const k = it.kind ? K.lookupTaskType(root, it.kind) : null;
    if (it.kind && !k && !it.label) problems.push(`keine Sorte „${it.kind}“ (label: true nimmt sie als Bezeichnung)`);
    let flow = null;
    try { flow = it.flow || flowRef ? flows.selectWorkflowFlow(cfg, it.flow || flowRef) : (k && k.flow && cfg.flows.find(f => f.id === k.flow && f.on)) || flows.selectWorkflowFlow(cfg) || starter; } catch (e) { problems.push(e.message); }
    const step = flow ? flows.stepAt(flow, it.step == null || it.step === '' ? 'first' : String(it.step)) : null;
    if (flow && !step) problems.push(`kein Schritt „${it.step}“ in „${flow.name}“`);
    const fv = flows.fieldValues(root, k || K.STANDARD, it.set || {});
    for (const x of fv.problems) problems.push(flows.fieldMessage(root, x));
    // parent, sprint and links that are not other items: checked as for one new task
    const plain = {};
    if (it.parent && !String(it.parent).startsWith('@')) plain.parent = it.parent;
    if (it.iteration) plain.iteration = it.iteration;
    const ls = (Array.isArray(it.links) ? it.links : String(it.links || '').split(/[\s,;]+/)).filter(x => x && !String(x).startsWith('@'));
    if (ls.length) plain.links = ls.join(', ');
    for (const x of H.problems(root, { id: null, kind: k ? k.id : it.kind }, plain, tasks)) problems.push(H.message(root, x));
    const dup = !!source && seen.has(source);
    if (source) seen.add(source);
    return { n, key, title, source, exists: source ? have.get(source) || '' : '', dup, kind: k ? k.id : it.kind || '', flow: flow ? flow.id : '', step: step ? step.name : '', refs: refsOf(it), problems, raw: it };
  });
  // "@key" must name an item of the file, and no item may wait for itself
  for (const it of items) for (const r of it.refs) if (!keys.has(r)) it.problems.push(`„@${r}“ gibt es in der Datei nicht`);
  const order = [], state = new Map();
  const visit = it => {
    if (state.get(it.n) === 'done') return;
    if (state.get(it.n) === 'busy') { it.problems.push('wartet über @-Verweise auf sich selbst'); return; }
    state.set(it.n, 'busy');
    for (const r of it.refs) if (keys.has(r)) visit(items[keys.get(r)]);
    state.set(it.n, 'done');
    order.push(it.n);
  };
  items.forEach(visit);
  return { file: rel, flow: starter ? { id: starter.id, name: starter.name, create: true } : null, items, order, problems: items.reduce((a, it) => a + it.problems.length, 0) };
}

function applyJson(root, file, { flow: flowRef, commit = false, push = false } = {}) {
  const p = planJson(root, file, { flow: flowRef });
  if (p.problems) { const it = p.items.find(x => x.problems.length); throw new Error(`Nichts angelegt: Eintrag ${it.n + 1} (${it.title || '–'}): ${it.problems[0]}${p.problems > 1 ? ` (und ${p.problems - 1} weitere)` : ''}`); }
  const touched = [];
  if (p.flow && p.flow.create && p.items.some(it => !it.exists && !it.dup)) {
    flows.storeWorkflowConfig(root, { flows: [{ ...flows.kanbanFor(root), default: true }] }, { instructions: false });
    const P = require('./paths').paths(root);
    touched.push(path.join(P.projectDir, 'workflow.json'), path.join(P.tasksDir, p.flow.id));
  }
  const ids = new Map(), created = [];
  for (const it of p.items) if (it.exists && it.key) ids.set(it.key, it.exists);
  const swap = x => (String(x || '').startsWith('@') ? ids.get(String(x).slice(1)) || '' : x);
  for (const n of p.order) {
    const it = p.items[n];
    if (it.exists || it.dup) continue;
    const r = it.raw;
    const links = (Array.isArray(r.links) ? r.links : String(r.links || '').split(/[\s,;]+/)).map(swap).filter(Boolean).join(', ');
    const t = flows.addNewTask(root, { title: it.title.slice(0, 200), body: String(r.body || ''), kind: r.kind || '', flow: it.flow || undefined, at: it.step || 'first',
      parent: swap(r.parent), iteration: r.iteration || '', links, set: r.set || {}, fields: it.source ? { source: it.source } : {}, board: false });
    if (it.key) ids.set(it.key, t.id);
    created.push(t.id);
    touched.push(t.dir);
  }
  touched.push(...flows.board(root));
  const res = commit && created.length ? flows.commitChangedFiles(root, touched, 'trinity: ' + require('./i18n').commitMsg(root, 'board.imported', { n: created.length, file: p.file }), push, 'board') : {};
  return { ...p, created, ...res };
}

module.exports = { parse, plan, apply, cells, statusOf, keyOf, planJson, applyJson, readBatch };
