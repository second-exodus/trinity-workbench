import { reactive } from 'vue';
import { api } from './api.js';
import { load, store } from './storage.js';
import { play } from './sounds.js';

/**
 * Aufgaben in the workbench: flows and tasks from the server (engine/lib/flows.js).
 * A move goes through the server's task move (git mv + commit + push), never in the page.
 */
const WIDTH_KEY = 'trinity-colwidths-v1';   // per person: dragged column widths
const FILTER_KEY = 'trinity-taskfilter-v1';  // per person: the filter over board and list (design aufgaben-filter.html)
const EMPTY_FILTER = () => ({ q: '', person: [], kind: [], fields: {}, iteration: '' });
const SORT_KEY = 'trinity-tasksort-v1';      // per person: the order of board and list (Sortieren; not a filter, „Filter entfernen“ keeps it)
const SUB_KEY = 'trinity-tasksub-v1';        // per person: sub-tasks „in der Karte“ (in) or „als Karten“ (cards)
const TREE_KEY = 'trinity-tasktree-v1';      // per person: the list as a tree or flat

export const tasks = reactive({
  data: null,          // { flows, defaultFlow, tasks, duplicates }
  error: '',
  tab: null,           // a flow id, 'list', 'archiv' or 'checklists'
  picked: {},          // key → true (list selection)
  open: null,          // the task shown in detail
  openData: null,      // { task, files }
  mode: 'detail',      // detail | raw
  busy: '',
  msg: '',
  auftrag: null,       // the job a move started (TYPE.md start-at:): waits for the next session, or is copied now
  widths: load(WIDTH_KEY, {}) || {},
  filter: { ...EMPTY_FILTER(), ...(load(FILTER_KEY, null) || {}) },
  sort: { by: '', desc: false, ...(load(SORT_KEY, null) || {}) },
  sub: load(SUB_KEY, 'in') === 'cards' ? 'cards' : 'in',
  tree: load(TREE_KEY, true) !== false,
});

/** Keep the filter for this person (the search text too); nothing is committed. */
export function saveFilter() { store(FILTER_KEY, tasks.filter); }
export function clearFilter() { tasks.filter = EMPTY_FILTER(); saveFilter(); }
/** Sortieren: the same choice again turns it round; '' = as the folders have them. */
export function setSort(by) {
  tasks.sort = by && by === tasks.sort.by ? { by, desc: !tasks.sort.desc } : { by: by || '', desc: false };
  store(SORT_KEY, tasks.sort);
}
export function setSub(v) { tasks.sub = v === 'cards' ? 'cards' : 'in'; store(SUB_KEY, tasks.sub); }
export function setTree(v) { tasks.tree = !!v; store(TREE_KEY, tasks.tree); }

/** The filter as the rules take it: „aktuell“ is the sprint of today (none: no task passes). */
export function effectiveFilter(f = tasks.filter) {
  if (f.iteration !== 'aktuell') return f;
  return { ...f, iteration: tasks.data?.current || '#keiner' };
}

/**
 * The tree of the tasks (engine/lib/hierarchy.js has the same rules): id → task, parent → [children], done.
 * isDone: in the last step of its flow.
 */
export function treeOf(list = tasks.data?.tasks || []) {
  const lastStep = Object.fromEntries((tasks.data?.flows || []).map(f => [f.id, f.steps[f.steps.length - 1]?.folder]));
  const isDone = x => (x.legacy ? x.step === 'done' : !!x.flow && lastStep[x.flow] === x.step);
  const byId = new Map(), kids = new Map();
  for (const x of list) if (x.id) byId.set(x.id, x);
  const up = x => String((x.fields || {}).parent || '').toUpperCase();
  for (const x of list) { const p = up(x); if (p && x.id) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(x); } }
  const chain = x => { const out = []; let at = byId.get(up(x)); while (at && !out.includes(at) && at !== x) { out.unshift(at); at = byId.get(up(at)); } return out; };
  const progress = x => { const k = kids.get(x.id) || []; return { n: k.filter(isDone).length, m: k.length }; };
  return { byId, kids, up, chain, isDone, progress, parentOf: x => byId.get(up(x)) || null, childrenOf: x => kids.get(x.id) || [] };
}

/**
 * The board with what others changed and Git has not brought here yet (engine/lib/platform-board-abo.js, design
 * board-schicht-v1.html): a moved card stands where they put it, a new one shows without a file, a removed one stays
 * pale where it was. Each of them carries ol: { type, by, at }; the files are not touched.
 */
export function withOthers(list, others, flows = []) {
  const layer = (others && others.layer) || [];
  if (!layer.length) return list;
  const stepName = (f, folder) => (((flows.find(x => x.id === f) || {}).steps || []).find(s => s.folder === folder) || {}).name || folder;
  const byKey = new Map(list.map(x => [x.key, x]));
  for (const e of layer) {
    const here = byKey.get(e.key), ol = { type: e.type, by: e.by || {}, at: e.at };
    if (e.type === 'removed') { if (here) byKey.set(e.key, { ...here, ol }); continue; }
    const c = e.card || {}, base = here || { key: e.key, fields: {} };
    byKey.set(e.key, { ...base, ...(c.id ? { id: c.id } : {}), title: c.title || base.title, kind: c.kind || base.kind,
      flow: c.flow || base.flow, step: c.step || base.step, stepName: stepName(c.flow || base.flow, c.step || base.step),
      fields: { ...(base.fields || {}), ...(c.fields || {}) }, ol: here ? ol : { ...ol, type: 'added' } });
  }
  return [...byKey.values()];
}

/** „Ausblenden“ on a hint over the board: only in this workbench. */
export async function hideHint(n) {
  try { await api.taskHint(n); } catch { /* shows again on the next load */ }
  if (tasks.data && tasks.data.others) tasks.data.others.hints = tasks.data.others.hints.filter(h => h.n !== n);
}

export const activeFlows = () =>(tasks.data?.flows || []).filter(f => f.on);

export async function loadTasks() {
  try {
    tasks.data = await api.tasks();
    tasks.error = '';
    const on = activeFlows().map(f => f.id);
    if (!tasks.tab || (tasks.tab !== 'list' && tasks.tab !== 'archiv' && tasks.tab !== 'checklists' && !on.includes(tasks.tab))) tasks.tab = on[0] || 'list';
    noteDone();
  } catch (e) { tasks.error = e.message; }
}

/**
 * „erledigt“ (core/sounds.js): a task that stood before and now stands in the last step of its flow, whoever moved it
 * (the person on the board, the AI, a pull). Compared with the last load; the first load is not news.
 */
let doneBefore = null;   // task id → done at the last load
function noteDone() {
  const { isDone } = treeOf();
  const now = new Map((tasks.data?.tasks || []).filter(x => x.id).map(x => [x.id, isDone(x)]));
  const moved = !!doneBefore && [...now].some(([id, done]) => done && doneBefore.get(id) === false);
  doneBefore = now;
  if (moved) play('erledigt');
  return moved;
}

export async function openTask(key) {
  tasks.open = key;
  tasks.openData = null;
  tasks.mode = 'detail';
  try { const r = await api.task(key); tasks.openData = r.ok ? r : null; if (!r.ok) tasks.msg = r.error; }
  catch (e) { tasks.msg = e.message; }
}

export function closeTask() { tasks.open = null; tasks.openData = null; }

/** Change a task's status; the server moves and commits. */
export async function moveTask(id, step) {
  tasks.busy = id; tasks.msg = '';
  try {
    const r = await api.taskMove(id, step);
    if (!r.ok) { tasks.msg = r.error; return false; }
    tasks.auftrag = r.auftrag || null;
    await loadTasks();
    if (tasks.open === id) await openTask(id);
    return true;
  } catch (e) { tasks.msg = e.message; return false; }
  finally { tasks.busy = ''; }
}

/** Set one field of the open task (a tick, a choice, a date …); the server writes it in its type and commits. */
export async function setField(id, name, value) {
  tasks.busy = id; tasks.msg = '';
  try {
    const r = await api.taskFields(id, { [name]: value });
    if (!r.ok) { tasks.msg = r.error; return false; }
    await loadTasks();
    // read the task again without closing it, so the page does not flicker
    if (tasks.open) { const o = await api.task(tasks.open); if (o.ok) tasks.openData = o; }
    return true;
  } catch (e) { tasks.msg = e.message; return false; }
  finally { tasks.busy = ''; }
}

export function setWidth(key, value) {
  tasks.widths[key] = value;
  store(WIDTH_KEY, { ...tasks.widths });
}

/** "Mach T-7K3Q und T-9PX2 fertig" — what the selection hands to the assistant. */
export function sentence(ids, t) {
  if (!ids.length) return '';
  const list = ids.length === 1 ? ids[0] : ids.slice(0, -1).join(', ') + ' ' + t('tasks.and') + ' ' + ids[ids.length - 1];
  return t('tasks.say', { ids: list });
}

// the Markdown renderer lives in core/markdown.js (tables, nested lists, alerts, documents like a README); it is
// passed on from here, where the app has always imported it
export { mdToHtml } from './markdown.js';
