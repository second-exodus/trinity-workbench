'use strict';

const fs   = require('node:fs');
const path = require('node:path');

/**
 * Checklists (design entwicklung/design/checklisten-aufgaben.html): what shall be done in the project itself — „images
 * load lazily“, „big tables have indexes“ — one Markdown file per list, next to the tasks (Aufgaben › Checklists). The
 * page ticks points and writes notes (how a point was done) straight into the file; everything written by hand stays.
 * A point may become a task („→ Aufgabe“): the task names its point (field `checklist`), the point its task; once the
 * task is finished (last step of its flow, or archived) sync() ticks the point.
 *
 *   trinity-memory/project/checklists/<id>/CHECKLIST.md   (a folder of its own, like a skill: so it can be shared, media/ beside it)
 *   ---
 *   title: Website · Performance
 *   description: What a fast website needs.          optional
 *   source: @lena · v3                                optional: where it came from
 *   ---
 *   ## Loading                                        a group
 *   - [x] Images below the fold load lazily           a point; [x] done, [ ] open
 *     > Lighthouse shows no offscreen images          optional: how to tell it is done
 *     task: T-K2M4 · done 2026-12-02                  optional: its task, and when that task ticked it
 *     Notes, indented by two spaces: how it was done, links, who …
 *
 *   list(root)                 [{ id, title, description, source, done, of, tasks, file }]
 *   one(root, id)              { …, text, groups: [{ name, items: [{ line, text, done, hint, notes, task }] }] }
 *   act(root, id, input)       { act: tick | notes | add | raw | create | remove | task | untask, … } → { ok, file, task? }
 *   sync(root)                 ticks the points whose task is finished → [files changed]
 *   template(text)             the list as it is shared and taken: every point open, no task lines, no notes (the hints stay)
 */
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE = 'CHECKLIST.md';
const ITEM = /^[-*] \[( |x|X)\] (.*)$/;
const TASK = /^task:\s*([A-Za-z0-9:-]{1,60})(?:\s*·\s*done\s+(\d{4}-\d{2}-\d{2}))?\s*$/;
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
const readText = f => { try { return fs.readFileSync(f, 'utf8').replace(/^﻿/, ''); } catch { return null; } };
const dirOf = root => path.join(require('./paths').paths(root).projectDir, 'checklists');
// the day here, not in UTC (a task finished just after midnight belongs to the new day)
const today = (d = new Date()) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');

/** Read a list: head, groups, points with their line (0-based), hint, task and notes. Never fails: what it does not know it leaves. */
function parse(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const head = {};
  let i = 0, title = '';
  if (lines[0] === '---') {
    for (i = 1; i < lines.length && lines[i] !== '---'; i++) { const m = /^([a-z]+):\s*(.*)$/.exec(lines[i]); if (m) head[m[1]] = m[2].trim(); }
    i++;
  }
  const groups = [];
  let group = null, item = null;
  const body = [];
  const close = () => {
    if (!item) return;
    while (body.length && !body[body.length - 1].trim()) body.pop();
    const hint = [], notes = [];
    for (const l of body) {
      const d = l.replace(/^ {2}/, ''), m = TASK.exec(d);
      if (!notes.length && /^>\s?/.test(d)) hint.push(d.replace(/^>\s?/, ''));
      else if (!notes.length && m && !item.task) item.task = { id: m[1], doneAt: m[2] || '' };
      else notes.push(d);
    }
    item.hint = hint.join(' ').trim();
    item.notes = notes.join('\n').replace(/^\n+/, '');
    item.end = item.line + body.length;
    item = null; body.length = 0;
  };
  for (; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if ((m = /^#\s+(.+)$/.exec(l)) && !title && !groups.length) { close(); title = m[1].trim(); continue; }
    if ((m = /^##\s+(.+)$/.exec(l))) { close(); group = { name: m[1].trim(), line: i, items: [] }; groups.push(group); continue; }
    if ((m = ITEM.exec(l))) {
      close();
      if (!group) { group = { name: '', line: -1, items: [] }; groups.push(group); }
      item = { line: i, text: m[2].trim(), done: m[1] !== ' ', task: null };
      group.items.push(item);
      continue;
    }
    if (item && (/^ {2,}\S/.test(l) || !l.trim())) { body.push(l); continue; }
    close();
  }
  close();
  const all = groups.flatMap(g => g.items);
  return { title: head.title || title, description: head.description || '', source: head.source || '', groups, done: all.filter(x => x.done).length, of: all.length, lines };
}

// the lines under a point: hint, task, then the notes (two spaces in)
function bodyOf(x, { hint = x.hint, task = x.task, notes = x.notes } = {}) {
  return [...(hint ? ['  > ' + hint] : []), ...(task ? ['  task: ' + task.id + (task.doneAt ? ' · done ' + task.doneAt : '')] : []),
    ...(notes ? String(notes).replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n').map(l => (l.trim() ? '  ' + l : '')) : [])];
}

const fileOf = (root, id) => (ID.test(String(id || '')) ? path.join(dirOf(root), id, FILE) : null);
const rel = (root, f) => path.relative(root, f).split(path.sep).join('/');

// the board's tasks by id: finished = the last step of its flow (lib/flows.js openTasks), or archived
function taskIndex(root) {
  const F = require('./flows'), out = new Map();
  try {
    const open = new Set(F.openTasks(root).map(t => t.id));
    for (const t of F.scanAllTasks(root)) if (t.id) out.set(t.id, { id: t.id, title: t.title, step: t.stepName || '', finished: !open.has(t.id) });
  } catch { /* no board */ }
  try { for (const { id } of require('./task-archive').ids(root)) if (id && !out.has(id)) out.set(id, { id, title: '', step: '', finished: true, archived: true }); } catch { /* no archive */ }
  return out;
}

function ids(root) {
  try { return fs.readdirSync(dirOf(root)).filter(n => ID.test(n) && fs.existsSync(path.join(dirOf(root), n, FILE))).sort(); } catch { return []; }
}

function list(root) {
  return ids(root).map(id => {
    const f = fileOf(root, id), p = parse(readText(f));
    const all = p.groups.flatMap(g => g.items);
    return { id, title: p.title || id, description: p.description, source: p.source, done: p.done, of: p.of, tasks: all.filter(x => x.task && !x.done).length, file: rel(root, f) };
  });
}

function one(root, id, tasks = taskIndex(root)) {
  const f = fileOf(root, id), text = f ? readText(f) : null;
  if (text === null) return null;
  const p = parse(text);
  const taskOf = x => { if (!x.task) return null; const t = tasks.get(x.task.id); return t ? { ...t, doneAt: x.task.doneAt } : { id: x.task.id, missing: true, doneAt: x.task.doneAt }; };
  return { id, title: p.title || id, description: p.description, source: p.source, done: p.done, of: p.of, file: rel(root, f), text,
    groups: p.groups.map(g => ({ name: g.name, line: g.line, items: g.items.map(x => ({ line: x.line, text: x.text, done: x.done, hint: x.hint, notes: x.notes, task: taskOf(x) })) })) };
}

/** Points whose task is finished get their tick (and the day) — after a task moved, or when the page loads. */
function sync(root, tasks = taskIndex(root)) {
  const changed = [];
  for (const id of ids(root)) {
    const f = fileOf(root, id), p = parse(readText(f));
    let edits = 0;
    // from the end, so earlier line numbers stay right
    for (const x of p.groups.flatMap(g => g.items).reverse()) {
      if (!x.task || x.done) continue;
      const t = tasks.get(x.task.id);
      if (!t || !t.finished) continue;
      p.lines[x.line] = p.lines[x.line].replace(/^([-*]) \[ \]/, '$1 [x]');
      p.lines.splice(x.line + 1, x.end - x.line, ...bodyOf(x, { task: { id: x.task.id, doneAt: today() } }));
      edits++;
    }
    if (edits) { fs.writeFileSync(f, p.lines.join('\n')); changed.push({ file: f, id, title: p.title || id, n: edits }); }
  }
  return changed;
}

const oneLine = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

function act(root, id, input = {}, { commitTask = false } = {}) {
  const what = input.act;
  if (what === 'create') {
    const title = oneLine(input.title, 120);
    const nid = slug(input.id || title);
    if (!title || !nid) return { ok: false, error: 'title' };
    const f = path.join(dirOf(root), nid, FILE);
    if (fs.existsSync(f)) return { ok: false, error: 'exists', id: nid };
    const text = typeof input.text === 'string' && input.text.trim() ? input.text.replace(/\r\n/g, '\n')
      : ['---', 'title: ' + title, ...(oneLine(input.description, 300) ? ['description: ' + oneLine(input.description, 300)] : []), '---', '', '## ' + (oneLine(input.group, 120) || 'Points'), '', '- [ ] ' + (oneLine(input.first, 300) || '…'), ''].join('\n');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text.endsWith('\n') ? text : text + '\n');
    return { ok: true, id: nid, file: f };
  }
  const f = fileOf(root, id), text = f ? readText(f) : null;
  if (text === null) return { ok: false, error: 'missing' };
  if (what === 'remove') { fs.rmSync(path.dirname(f), { recursive: true, force: true }); return { ok: true, file: path.dirname(f), removed: true }; }
  if (what === 'raw') {
    if (typeof input.text !== 'string' || input.text.length > 500000) return { ok: false, error: 'text' };
    fs.writeFileSync(f, input.text.replace(/\r\n/g, '\n'));
    return { ok: true, file: f };
  }
  const p = parse(text), lines = p.lines;
  const write = extra => { fs.writeFileSync(f, lines.join('\n')); return { ok: true, file: f, ...extra }; };
  // a point is named by its line and its text: if the file changed in between, nothing is written over
  const find = () => {
    for (const g of p.groups) for (const x of g.items) if (x.line === Number(input.line) && x.text === String(input.text || '')) return x;
    return null;
  };
  const rewrite = (x, parts) => lines.splice(x.line + 1, x.end - x.line, ...bodyOf(x, parts));
  if (what === 'tick') {
    const x = find();
    if (!x) return { ok: false, error: 'changed' };
    lines[x.line] = lines[x.line].replace(/^([-*]) \[( |x|X)\]/, '$1 [' + (input.done ? 'x' : ' ') + ']');
    return write();
  }
  if (what === 'notes') {
    const x = find();
    if (!x) return { ok: false, error: 'changed' };
    rewrite(x, { notes: String(input.notes || '').slice(0, 20000) });
    return write();
  }
  // → Aufgabe: a task with the point as its title, „how to tell“ in its text and the point as field `checklist`
  if (what === 'task') {
    const x = find();
    if (!x) return { ok: false, error: 'changed' };
    if (x.task) return { ok: false, error: 'has-task', task: x.task.id };
    const F = require('./flows');
    const title = oneLine(input.title, 200) || x.text;
    const tr = require('./i18n').forProject(root);
    const body = [x.hint ? tr('cl.task.hint', { hint: x.hint }) : '', tr('cl.task.from', { name: p.title || id })].filter(Boolean).join('\n\n');
    let t;
    try { t = F.addNewTask(root, { title, flow: String(input.flow || ''), body, fields: { checklist: id + ' › ' + x.text }, commit: commitTask, push: false }); }
    catch (e) { return { ok: false, error: 'task', detail: e.message }; }
    rewrite(x, { task: { id: t.id, doneAt: '' } });
    return write({ task: t.id, taskFiles: [t.dir, t.file].filter(Boolean) });
  }
  if (what === 'untask') {
    const x = find();
    if (!x) return { ok: false, error: 'changed' };
    rewrite(x, { task: null });
    return write();
  }
  if (what === 'add') {
    const t = oneLine(input.text, 300);
    if (!t) return { ok: false, error: 'text' };
    const g = p.groups[Number(input.group)];
    const hint = oneLine(input.hint, 300);
    const add = ['- [ ] ' + t, ...(hint ? ['  > ' + hint] : [])];
    if (!g) {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      const name = oneLine(input.groupName, 120);
      lines.push('', ...(name ? ['## ' + name, ''] : []), ...add, '');
      return write();
    }
    const last = g.items.length ? g.items[g.items.length - 1] : null;
    const at = last ? last.end + 1 : g.line + 1;
    lines.splice(at, 0, ...(last ? [] : ['']), ...add);
    return write();
  }
  return { ok: false, error: 'act' };
}

/** What travels when a list is shared or taken: the same file with every point open, without task lines and notes. */
function template(text) {
  const p = parse(text), lines = p.lines;
  for (const x of p.groups.flatMap(g => g.items).reverse()) {
    lines[x.line] = lines[x.line].replace(/^([-*]) \[(x|X)\]/, '$1 [ ]');
    lines.splice(x.line + 1, x.end - x.line, ...bodyOf(x, { task: null, notes: '' }));
  }
  return lines.join('\n');
}

module.exports = { parse, list, one, act, sync, template, dirOf, ids, taskIndex, FILE };
