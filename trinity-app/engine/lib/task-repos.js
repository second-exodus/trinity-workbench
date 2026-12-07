'use strict';

/**
 * task-repos.js — tasks across the company's repos (place.yaml siblings, found by lib/siblings.js).
 *
 * A reference to a task in another repo is written `<repo>:T-XXXX` (e.g. `trinity-design:T-7K3Q`) in `parent:` and
 * `links:`. It is checked only when that repo lies on this computer (siblings.find → its workbench): then the task must
 * exist there. A repo nobody knows (not in place.yaml, not in the personal mapping) is a problem; a known one that is
 * not here is fine — another person has it.
 *
 *   parseRef(s)                → { repo, id } for "repo:T-XXXX" (repo lower case, id upper case), else null
 *   normRef(s)                 → the written form "repo:T-XXXX", or '' when it is no such reference
 *   lookup(root, ref, cache)   → { ref, repo, id, known, here, found, title, rel, file }
 *   planMoveTo(root, id, repo) → what `task move <id> --to <repo>` would do — writes nothing, throws with a sentence
 *   moveTo(root, id, repo, { commit, push }) → do it
 *
 * Moving a task to another repo (decided 2026-11-24): its whole folder (task.md and every other file) is copied into
 * the other repo's board — same step name when that flow has it, else the first step of its default flow, else
 * without a flow — keeping its number when it is free there. Its head gets `movedFrom: <this repo>:T-OLD`; parent and
 * links that pointed into this repo become `<this repo>:T-…`; its sprint is dropped (sprints belong to one repo). Only
 * when the copy is there (scanned in the other repo) does the folder go here. Here, every task that pointed to it
 * (parent:, links:) now points to `<repo>:T-NEW`. No stub stays behind: the board would keep a card nobody can work on.
 * Both repos commit on their own ("task: moved T-OLD → repo:T-NEW" / "task: from repo:T-OLD"); git keeps the history.
 */

const fs = require('node:fs');
const path = require('node:path');

const REF = /^([a-z0-9][a-z0-9._-]*):(t-[0-9a-z]{4})$/i;
const ID_RE = new RegExp('^T-[0-9A-Z]{4}$');

function parseRef(s) {
  const m = REF.exec(String(s == null ? '' : s).trim());
  return m ? { repo: m[1].toLowerCase(), id: m[2].toUpperCase() } : null;
}
const normRef = s => { const r = parseRef(s); return r ? `${r.repo}:${r.id}` : ''; };

/** One reference, looked up (cache: a Map shared over a whole check, one scan per repo). */
function lookup(root, ref, cache = new Map()) {
  const r = parseRef(ref);
  if (!r) return null;
  const S = require('./siblings');
  // the own repo's name in front: just a task here
  if (S.own(root) && S.own(root) === r.repo) {
    let t = null;
    try { t = require('./flows').lookupTaskById(root, r.id); } catch { /* gone */ }
    return { ref: `${r.repo}:${r.id}`, ...r, known: true, here: true, found: !!t, title: t ? t.title : '', rel: t ? t.rel : '', file: t ? t.file : '' };
  }
  if (!cache.has(r.repo)) {
    const sib = S.find(root, r.repo);
    let tasks = null;
    if (sib && sib.workbench) { try { tasks = require('./flows').scanAllTasks(sib.workbench); } catch { tasks = null; } }
    cache.set(r.repo, { sib, tasks });
  }
  const { sib, tasks } = cache.get(r.repo);
  const t = tasks ? tasks.find(x => x.id === r.id) : null;
  return {
    ref: `${r.repo}:${r.id}`, ...r, known: !!sib, here: !!tasks, found: tasks ? !!t : null,
    title: t ? t.title : '', rel: t ? path.relative(sib.workbench, t.file).split(path.sep).join('/') : '', file: t ? t.file : '',
  };
}

// ── moving a task to another repo ──

const fmOf = text => /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
/** Set (or with value null take away) lines of a head. */
function setHead(text, values) {
  const m = fmOf(text);
  if (!m) return text;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  let lines = m[1].split(/\r?\n/);
  for (const [k, v] of Object.entries(values)) {
    const at = lines.findIndex(l => l.startsWith(k + ':'));
    if (v === null || v === '') { if (at >= 0) lines.splice(at, 1); continue; }
    const line = `${k}: ${require('./flows').headValue(v)}`;
    if (at >= 0) lines[at] = line; else lines.push(line);
  }
  return text.replace(m[0], () => `---${nl}${lines.join(nl)}${nl}---`);
}

/** parent/links of a task that point into the repo it leaves: "T-AB12" → "<from>:T-AB12"; refs to the target become local. */
function carryRefs(fields, from, to) {
  const H = require('./hierarchy');
  const conv = x => { const r = parseRef(x); if (r) return r.repo === to ? r.id : `${r.repo}:${r.id}`; return ID_RE.test(String(x).toUpperCase()) ? `${from}:${String(x).toUpperCase()}` : x; };
  const out = {};
  if (String(fields.parent || '').trim()) out.parent = conv(fields.parent);
  if (String(fields.links || '').trim()) out.links = H.idList(fields.links).map(conv).join(', ');
  return out;
}

function planMoveTo(root, id, repo) {
  const flows = require('./flows'), S = require('./siblings');
  const task = flows.lookupTaskById(root, id);
  if (!task.id) throw new Error(`${id} trägt noch keine Nummer (alte Form) – zuerst übernehmen, danach verschieben.`);
  const from = S.own(root);
  if (!from) throw new Error('Dieses Projekt kennt seinen eigenen Repo-Namen nicht (trinity-memory/place.yaml → repo:).');
  const sib = S.find(root, repo);
  if (!sib) throw new Error(`Ein Repo „${repo}“ kennt dieses Projekt nicht (place.yaml siblings/elsewhere oder die persönliche Zuordnung).`);
  if (sib.name === from) throw new Error(`${task.id} liegt schon in ${from}.`);
  if (!sib.dir) throw new Error(`${sib.name} liegt nicht auf diesem Rechner (weder neben diesem Repo noch in der Zuordnung). Zuordnen: node trinity.js task repos --set ${sib.name}=<ordner>`);
  if (!sib.workbench) throw new Error(`${sib.name} (${sib.dir}) hat keine Trinity-Workbench (trinity.config.json).`);
  const target = sib.workbench;
  const cfg = flows.loadWorkflowConfig(target);
  const there = flows.scanAllTasks(target, cfg);
  let archived = [];
  try { archived = require('./task-archive').ids(target); } catch { /* none */ }
  const used = new Set([...there.map(t => t.id), ...archived.map(t => t.id)].filter(Boolean));
  const newId = used.has(task.id) ? flows.generateTaskId([...there, ...archived]) : task.id;
  const flow = flows.selectWorkflowFlow(cfg);
  const step = flow ? (flow.steps.find(s => flows.toTaskSlug(s.name) === flows.toTaskSlug(task.stepName || '')) || flow.steps[0]) : null;
  const base = require('./paths').paths(target).tasksDir;
  const dir = step ? path.join(base, flow.id, flows.stepFolderName(step), newId) : path.join(base, newId);
  // who points at it here: their parent/links follow it
  const pointing = flows.scanAllTasks(root).filter(t => t.id && t.id !== task.id && (String(t.fields.parent || '').toUpperCase() === task.id || require('./hierarchy').idList(t.fields.links).includes(task.id)));
  return { task, from, sib, target, newId, flow, step, dir, pointing, ref: `${sib.name}:${newId}` };
}

function moveTo(root, id, repo, { commit = true, push = false } = {}) {
  const flows = require('./flows.js');
  const p = planMoveTo(root, id, repo);
  if (fs.existsSync(p.dir)) throw new Error(`${path.relative(p.target, p.dir)} gibt es in ${p.sib.name} schon.`);
  // 1. the copy there: every file of the folder; its head names where it came from
  const flat = path.dirname(p.task.file) !== p.task.dir;   // the old form: one file
  fs.mkdirSync(flat ? p.dir : path.dirname(p.dir), { recursive: true });
  if (flat) fs.copyFileSync(p.task.file, path.join(p.dir, 'task.md'));
  else fs.cpSync(p.task.dir, p.dir, { recursive: true });
  const main = flat ? path.join(p.dir, 'task.md') : path.join(p.dir, path.relative(p.task.dir, p.task.file));
  let text = fs.readFileSync(main, 'utf8');
  if (!fmOf(text)) text = `---\nid: ${p.newId}\n---\n\n` + text;
  text = setHead(text, { id: p.newId, movedFrom: `${p.from}:${p.task.id}`, iteration: null, ...carryRefs(p.task.fields || {}, p.from, p.sib.name), ...(p.step ? {} : { status: null }) });
  fs.writeFileSync(main, text, 'utf8');
  if (p.step) flows.writeStatus(main, p.step.name);
  // only when the other board really has it does it go here
  let made;
  try { made = flows.lookupTaskById(p.target, p.newId); } catch { made = null; }
  if (!made || path.resolve(made.dir) !== path.resolve(p.dir)) {
    fs.rmSync(p.dir, { recursive: true, force: true });
    throw new Error(`In ${p.sib.name} ist die Aufgabe nicht angekommen; hier bleibt alles, wie es war.`);
  }
  flows.board(p.target);
  const there = commit ? flows.commitChangedFiles(p.target, [p.dir], `task: from ${p.from}:${p.task.id}`, push, 'board') : {};
  // 2. here: the folder goes, whoever pointed at it points there
  const touched = [flat ? p.task.file : p.task.dir];
  const H = require('./hierarchy');
  for (const t of p.pointing) {
    const f = t.fields || {};
    const next = {};
    if (String(f.parent || '').toUpperCase() === p.task.id) next.parent = p.ref;
    if (H.idList(f.links).includes(p.task.id)) next.links = H.idList(f.links).map(x => (x === p.task.id ? p.ref : x)).join(', ');
    fs.writeFileSync(t.file, setHead(fs.readFileSync(t.file, 'utf8'), next), 'utf8');
    touched.push(t.file);
  }
  if (flat) fs.rmSync(p.task.file, { force: true });
  else fs.rmSync(p.task.dir, { recursive: true, force: true });
  touched.push(...flows.board(root));
  const here = commit ? flows.commitChangedFiles(root, touched, `task: moved ${p.task.id} → ${p.ref}`, push, 'board') : {};
  return { id: p.task.id, to: p.ref, repo: p.sib.name, newId: p.newId, file: made.rel, step: made.stepName || '', repointed: p.pointing.map(t => t.id), here, there };
}

module.exports = { parseRef, normRef, lookup, planMoveTo, moveTo, setHead, REF };
