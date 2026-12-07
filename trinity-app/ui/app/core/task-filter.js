// The task filter of the page: the same rules as engine/lib/task-filter.js (keep both alike; engine/test/task-filter.test.js checks they match).
/**
 * The task filter (design entwicklung/design/aufgaben-filter.html): the same rules for the board, the list
 * and trinity_list { puzzle: 'tasks', filter }. The page has the same functions in ui/app/core/task-filter.js.
 *
 *   filter = { q?, person?: [name | '-'], kind?: [kind id], fields?: { fieldId: [value] }, iteration?: sprint id | '-' }
 *   Values inside one filter are „or“, different filters are „and“. '-' = without a person / without a value.
 *
 * Who is on a task: every field of type person of its type; a type without one: owner · assignee · wer ·
 * zuständig · verantwortlich (the same rule as lib/platform-work.js).
 */
const OWNER = ['owner', 'assignee', 'wer', 'zuständig', 'zustaendig', 'verantwortlich'];
const YES = /^(true|1|yes|ja)$/i;
const low = s => String(s == null ? '' : s).trim().toLowerCase();
const split = v => String(v == null ? '' : v).split(/\s*[,;]\s*/).map(s => s.trim()).filter(Boolean);

function kindOf(kinds, x) { return (kinds || []).find(k => k.id === x.kind) || null; }

/** The people on a task, as written in its fields. */
function people(x, kinds) {
  const f = x.fields || {};
  const k = kindOf(kinds, x);
  const ids = k && (k.fields || []).some(y => y.type === 'person') ? k.fields.filter(y => y.type === 'person').map(y => y.id) : OWNER;
  return [...new Set(ids.flatMap(id => split(f[id])))];
}

/** A date field's state: over (before today), soon (today … 7 days), later, none. */
function dateState(v, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  if (!m) return 'none';
  const d = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return d < today ? 'over' : d <= today + 7 * 864e5 ? 'soon' : 'later';
}

/** The value(s) of one field of a task, in the words the filter uses. */
function fieldValues(x, id, type) {
  const v = (x.fields || {})[id];
  if (type === 'check') return [YES.test(String(v || '')) ? 'ja' : 'nein'];
  if (type === 'date') return [dateState(v)];
  const vs = type === 'multi' ? split(v) : (String(v == null ? '' : v).trim() ? [String(v).trim()] : []);
  return vs.length ? vs : ['-'];
}

/** The type of a field id across the kinds (the first kind that has it). */
function fieldType(kinds, id) {
  for (const k of kinds || []) { const f = (k.fields || []).find(y => y.id === id); if (f) return f.type || 'text'; }
  return 'text';
}

/** Does a task pass the filter? me = the own name (git user.name) for the person „ich“. */
function match(x, filter, { kinds = [], me = '' } = {}) {
  const fl = filter || {};
  const q = low(fl.q);
  if (q && ![x.id, x.title, x.kind, ...Object.values(x.fields || {})].map(low).join(' ').includes(q)) return false;
  if (Array.isArray(fl.kind) && fl.kind.length && !fl.kind.map(low).includes(low(x.kind))) return false;
  if (Array.isArray(fl.person) && fl.person.length) {
    const ps = people(x, kinds).map(low);
    const want = fl.person.map(p => (low(p) === 'ich' && me ? low(me) : low(p)));
    if (!want.some(p => (p === '-' ? !ps.length : ps.includes(p)))) return false;
  }
  for (const [id, vals] of Object.entries(fl.fields || {})) {
    if (!Array.isArray(vals) || !vals.length) continue;
    const have = fieldValues(x, id, fieldType(kinds, id)).map(low);
    if (!vals.map(low).some(v => have.includes(v))) return false;
  }
  // the iteration (lib/hierarchy.js): a sprint id, '-' = in none (the caller turns „aktuell“ into the sprint's id)
  if (fl.iteration) {
    const it = low((x.fields || {}).iteration);
    if (fl.iteration === '-' ? it : it !== low(fl.iteration)) return false;
  }
  return true;
}

/**
 * The order of tasks (Sortieren in the filter row, trinity_list { filter: { sort } }): sort = { by, desc }.
 *   by ''           as the folders have them (no change)
 *   by 'new'        newest first (created)
 *   by 'title'      title A–Z
 *   by 'f:<id>'     a field of the types: choice and multi by the order of the values in the type („P1 | P2 | P3“:
 *                   P1 first), date early → late, number small → big
 * desc turns it round; a task without a value stays at the end either way. Equal ones keep their order.
 */
const SORT_TYPES = ['choice', 'multi', 'date', 'number'];
function sortValue(x, id, kinds) {
  const v = (x.fields || {})[id];
  const raw = String(v == null ? '' : v).trim();
  if (!raw) return null;
  const k = kindOf(kinds, x);
  const def = ((k && k.fields) || []).find(y => y.id === id) || { type: fieldType(kinds, id), values: [] };
  if (def.type === 'number') { const n = parseFloat(raw.replace(',', '.')); return Number.isFinite(n) ? n : null; }
  if (def.type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null;
  if (def.type === 'choice' || def.type === 'multi') {
    const vals = (def.values || []).map(low);
    const ranks = (def.type === 'multi' ? split(raw) : [raw]).map(s => vals.indexOf(low(s))).map(i => (i < 0 ? vals.length : i));
    return Math.min(...ranks);
  }
  return low(raw);
}
function sortTasks(list, sort, { kinds = [] } = {}) {
  const s = sort || {}, by = String(s.by || ''), dir = s.desc ? -1 : 1;
  if (!by) return list;
  const key = by === 'new' ? x => String(x.created || '') || null
    : by === 'title' ? x => low(x.title) || null
    : by.startsWith('f:') ? x => sortValue(x, by.slice(2), kinds)
    : null;
  if (!key) return list;
  const rows = list.map((x, i) => ({ x, i, v: key(x) }));
  // newest first is the natural way round for „new“
  const way = by === 'new' ? -dir : dir;
  rows.sort((a, b) => {
    if (a.v === null || b.v === null) return (a.v === null) - (b.v === null) || a.i - b.i;
    const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v));
    return c * way || a.i - b.i;
  });
  return rows.map(r => r.x);
}

/** Is anything set? */
function active(filter) {
  const fl = filter || {};
  return !!(low(fl.q) || (fl.person || []).length || (fl.kind || []).length || fl.iteration || Object.values(fl.fields || {}).some(v => (v || []).length));
}

export { OWNER, people, fieldValues, fieldType, dateState, match, active, SORT_TYPES, sortValue, sortTasks };
