'use strict';

/**
 * Ergebnisse von Agents (Entwurf trinity-design screens/agents/ergebnisse.html v3, bestätigt 2026-11-25).
 *
 * A run may lay down results next to its report: `results.json` in its outbox, moved into the run's folder at the
 * end like report.md (lib/agent-run-start.js finish). Each result is one thing the person decides on — a report to
 * sort, a mail to answer, an appointment — with a title, a tag, where it comes from, a text, pictures (files of the
 * run's artifacts), the agent's suggestion and buttons. The page shows them in the run's Artifacts tab.
 *
 *   results.json   [{ id, title, tag?, tone?: 'accent', from?, text?, images?: [artifact], file?: artifact, suggest?,
 *                     buttons?: ['task' | 'reject' | 'done'], actions?: [{ label, url | file }], task?: { title, kind, body } }]
 *                  (or { results: [...] }); everything else is dropped, at most 100 results
 *   results-state.json  { <result id>: { state: 'task' | 'rejected' | 'done', by, at, task? } }
 *                  what happened to them; a file of its own, since run.json is written during the run and travels
 *
 * Buttons: "Als Aufgabe anlegen" (task: a task in this project with the text and pictures), "Ablehnen", "Erledigt";
 * the agent's own (actions) only open a link or a file of the run and close nothing. Open is every result without a
 * state. The agent itself never closes its own results (agent-run-actions.js refuses inside a run). The next run of
 * the agent reads what became of the earlier ones (forPrompt), so it can tell its source (a task number back to the
 * community) and does not bring the same thing twice.
 *
 *   read(root, id, run)              { items: [{ ...result, state, by, at, task }], open }
 *   act(root, id, run, rid, how, { by })   how: task | reject | done | reopen
 *   counts(root)                     { open, agents: { <id>: n }, runs: { '<id>/<run>': n } }
 *   forPrompt(root, id)              lines for the next run: '- <rid> „title“: <what became of it>'
 */
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'results.json';
const STATE = 'results-state.json';
const MAX = 100;
const BUTTONS = ['task', 'reject', 'done'];
const STATES = { task: 'task', reject: 'rejected', done: 'done' };
const RID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const URL_OK = /^https?:\/\/[^\s]{1,1990}$/i;

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const text = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
// a file of the run's artifacts, as the run names it (artifacts/x.png or x.png); never a path out of the folder
function artifactName(v) {
  let n = String(v ?? '').trim().replace(/\\/g, '/').replace(/^\.?\//, '');
  if (n.startsWith('artifacts/')) n = n.slice('artifacts/'.length);
  if (!n || n.length > 200 || n.split('/').some(p => !p || p === '.' || p === '..')) return '';
  return n;
}

/** The results a run wrote, cleaned; ids made unique (r1, r2 … where the run gave none). */
function clean(raw) {
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.results) ? raw.results : [];
  const seen = new Set();
  const out = [];
  for (const [i, r] of list.entries()) {
    if (!r || typeof r !== 'object' || out.length >= MAX) continue;
    const title = str(r.title, 160);
    if (!title) continue;
    let id = RID.test(String(r.id || '')) ? String(r.id) : 'r' + (i + 1);
    while (seen.has(id)) id += '-' + (i + 1);
    seen.add(id);
    const buttons = Array.isArray(r.buttons) ? [...new Set(r.buttons.map(String).filter(b => BUTTONS.includes(b)))] : ['task', 'reject'];
    const actions = (Array.isArray(r.actions) ? r.actions : []).map(a => {
      if (!a || typeof a !== 'object') return null;
      const label = str(a.label, 40);
      const url = URL_OK.test(String(a.url || '')) ? String(a.url) : '';
      const file = url ? '' : artifactName(a.file);
      return label && (url || file) ? { label, ...(url ? { url } : { file }) } : null;
    }).filter(Boolean).slice(0, 3);
    const task = r.task && typeof r.task === 'object' ? { title: str(r.task.title, 160), kind: str(r.task.kind, 40), body: text(r.task.body, 8000) } : null;
    out.push({
      id, title, tag: str(r.tag, 40), tone: r.tone === 'accent' ? 'accent' : '', from: str(r.from, 200), text: text(r.text, 2000),
      images: (Array.isArray(r.images) ? r.images : []).map(artifactName).filter(Boolean).slice(0, 6),
      file: artifactName(r.file), suggest: str(r.suggest, 200), buttons, actions,
      ...(task && (task.title || task.body || task.kind) ? { task } : {}),
    });
  }
  return out;
}

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function dirOf(root, id, run) {
  const A = require('./agent-runs');
  if (!A.ID.test(String(id || '')) || !A.RUN.test(String(run || ''))) return null;
  return A.runDirOf(root, id, run);
}
function stateOf(dir) {
  const s = readJson(path.join(dir, STATE));
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
}

/** The results of one run with what happened to each. */
function read(root, id, run) {
  const dir = dirOf(root, id, run);
  if (!dir) return { items: [], open: 0 };
  return readDir(dir);
}
function readDir(dir) {
  const raw = readJson(path.join(dir, FILE));
  if (!raw) return { items: [], open: 0 };
  const st = stateOf(dir);
  const items = clean(raw).map(r => {
    const s = st[r.id];
    return s && Object.values(STATES).includes(s.state) ? { ...r, state: s.state, by: String(s.by || ''), at: String(s.at || ''), ...(s.task ? { taskId: String(s.task) } : {}) } : { ...r, state: 'open' };
  });
  return { items, open: items.filter(r => r.state === 'open').length };
}

/** A person decides on a result: as a task, rejected, done — or open again. */
function act(root, id, run, rid, how, { by = '' } = {}) {
  const dir = dirOf(root, id, run);
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: 'missing' };
  const { items } = readDir(dir);
  const r = items.find(x => x.id === String(rid || ''));
  if (!r) return { ok: false, error: 'result' };
  const st = stateOf(dir);
  if (how === 'reopen') {
    delete st[r.id];
  } else {
    if (!STATES[how]) return { ok: false, error: 'invalid' };
    if (r.state !== 'open') return { ok: false, error: 'result-closed' };
    const entry = { state: STATES[how], by: str(by, 80), at: new Date().toISOString() };
    if (how === 'task') entry.task = makeTask(root, id, run, dir, r);
    st[r.id] = entry;
  }
  fs.writeFileSync(path.join(dir, STATE), JSON.stringify(st, null, 2) + '\n');
  const now = readDir(dir);
  return { ok: true, id, run, result: now.items.find(x => x.id === r.id), open: now.open };
}

/** The task of a result, in this project: its text, where it comes from, the suggestion, the pictures next to it. */
function makeTask(root, id, run, dir, r) {
  const t = require('./i18n').forProject(root);
  const flows = require('./flows.js');
  const runRel = path.relative(root, dir).split(path.sep).join('/');
  const body = [r.task && r.task.body ? r.task.body : r.text, r.from ? t('arl.res.task.from', { from: r.from }) : '', r.suggest ? t('arl.res.task.suggest', { text: r.suggest }) : ''].filter(Boolean);
  const made = flows.addNewTask(root, { title: (r.task && r.task.title) || r.title, kind: (r.task && r.task.kind) || '', body: body.join('\n\n') + '\n', commit: false });
  // the pictures into the task's folder, linked in its text
  const pics = [];
  for (const name of r.images) {
    const src = require('./agent-runs').fileOf(root, id, run, name);
    if (!src || !made.dir) continue;
    const to = path.basename(name).replace(/[^A-Za-z0-9._-]/g, '_');
    try { fs.copyFileSync(src, path.join(made.dir, to)); pics.push(`![${to}](${to})`); } catch { /* the text stays */ }
  }
  const tail = [pics.join('\n'), t('arl.res.task.run', { run: runRel, id: r.id })].filter(Boolean).join('\n\n');
  try { fs.appendFileSync(made.file, '\n' + tail + '\n'); } catch { /* the task stands without */ }
  return made.id || '';
}

/** How many results wait, in all, per agent and per run (the number at Brain › Agents, Läufe, the run rows). */
function counts(root, { days = 90 } = {}) {
  const A = require('./agent-runs');
  const out = { open: 0, agents: {}, runs: {} };
  const since = Date.now() - days * 864e5;
  let agents = [];
  try { agents = fs.readdirSync(A.runsRoot(root)).filter(n => A.ID.test(n)); } catch { return out; }
  for (const id of agents) {
    let runs = [];
    try { runs = fs.readdirSync(path.join(A.runsRoot(root), id)).filter(n => A.RUN.test(n)); } catch { continue; }
    for (const run of runs.sort().reverse().slice(0, 300)) {
      const dir = A.runDirOf(root, id, run);
      const f = path.join(dir, FILE);
      let st = null;
      try { st = fs.statSync(f); } catch { continue; }
      if (st.mtimeMs < since) continue;
      const n = readDir(dir).open;
      if (!n) continue;
      out.open += n;
      out.agents[id] = (out.agents[id] || 0) + n;
      out.runs[id + '/' + run] = n;
    }
  }
  // out.open is the grand total, the two maps break it down
  return out;
}

/** For the next run: what became of the results of the last runs (newest first, at most 50 lines). */
function forPrompt(root, id, { runs = 5, max = 50 } = {}) {
  const A = require('./agent-runs');
  const t = require('./i18n').forProject(root);
  let names = [];
  try { names = fs.readdirSync(path.join(A.runsRoot(root), id)).filter(n => A.RUN.test(n)); } catch { return []; }
  const lines = [];
  let used = 0;
  for (const run of names.sort().reverse()) {
    if (used >= runs || lines.length >= max) break;
    const { items } = readDir(A.runDirOf(root, id, run));
    if (!items.length) continue;
    used++;
    for (const r of items) {
      if (lines.length >= max) break;
      const what = r.state === 'task' ? t('arl.res.was.task', { task: r.taskId || '' }) : t('arl.res.was.' + r.state);
      lines.push(`- ${r.id} „${r.title}“ (${run}): ${what}`);
    }
  }
  return lines;
}

module.exports = { FILE, STATE, BUTTONS, STATES, clean, read, act, counts, forPrompt, artifactName };
