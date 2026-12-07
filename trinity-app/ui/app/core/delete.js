import { reactive, computed } from 'vue';
import { t } from './i18n.js';
import { api } from './api.js';
import { leaveOk } from './leave.js';

/**
 * Löschen auf den Detailseiten, einmal für alle Puzzles (Wortregel: Löschen = danach weg). Der Knopf ist
 * components/SegButton.js, die Rückfrage components/DeleteAsk.js; hier stehen ihr Zustand und ihre Sätze.
 *
 *   const del = useDelete();
 *   askFor(del, 'skill', id)                         // fragt zuerst nach Ungespeichertem, liest, wer es nutzt
 *   runDelete(del, () => api.skillRemove(id), done)  // Laufzeit (busy), Fehler rot, danach zurück zur Liste
 *
 * Die Wörter kommen aus „Genutzt von“ (engine/lib/references.js): usedLine sagt, wo es ausgetragen wird,
 * keepLine, wo der Name stehen bleibt (Workflow, Aufgaben-Typ).
 */
export const useDelete = () => reactive({ open: false, busy: false, error: '', users: [], facts: {}, what: '' });

/** Opens the question; a changed form asks first (core/leave.js). kind: null when nothing can hang on it. */
export async function askFor(del, kind, id, { what = '', type = false } = {}) {
  if (!(await leaveOk())) return;
  del.error = ''; del.users = []; del.facts = {}; del.what = what;
  if (kind) {
    try { const r = await api.references(kind, id, type); del.users = r.users || []; del.facts = r; } catch { /* asks without the names */ }
  }
  del.open = true;
}

export async function runDelete(del, go, done) {
  del.busy = true; del.error = '';
  try {
    const r = await go();
    if (r && r.ok === false) throw new Error(r.error || '');
    del.open = false;
    await done(r);
  } catch (e) { del.error = e.message || t('del.err.todo'); } finally { del.busy = false; }
}

/** „vom Agent a und von den Skills b, c“ */
export function usersText(list) {
  const groups = {};
  for (const u of list) (groups[u.kind] = groups[u.kind] || []).push(u.name);
  const parts = Object.entries(groups).map(([k, names]) => t(`del.users.${k}${names.length > 1 ? '.n' : ''}`, { names: names.join(', ') }));
  return parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + ' ' + t('del.users.and') + ' ' + parts[parts.length - 1];
}

/** „ Benutzt vom Agent a. Dort wird er mit ausgetragen.“ ('' when nothing). key: the sentence with {users}. */
export function usedLine(users, key = 'del.used') {
  const l = users.filter(u => !u.keep);
  return l.length ? ' ' + t(key, { users: usersText(l) }) : '';
}
export function keepLine(users) {
  const l = users.filter(u => u.keep);
  return l.length ? ' ' + t('del.keep', { users: usersText(l) }) : '';
}

/**
 * Hook and MCP server: one way for the page (Brain, its head next to „Lesen · Bearbeiten“) and for the editor in the
 * settings. one() → { id, name, origin, overrides }; done(result, message) when it is gone.
 *   const hd = useHookDelete(() => st.one, removed)   // hd.can, hd.label, hd.question, hd.ask(), hd.run(), hd.del
 */
function headDelete({ kind, one, can, isRef, label, question, remove, removeRef, gone }, done) {
  const del = useDelete();
  return reactive({
    del,
    can: computed(() => !!one() && can(one())),
    label: computed(() => (one() ? label(one()) : '')),
    question: computed(() => (one() ? question(one(), del.users) : '')),
    ask: () => askFor(del, isRef(one()) ? null : kind, one().id),
    run: () => runDelete(del, () => (isRef(one()) && removeRef ? removeRef(one().id) : remove(one().id)), r => done(r, gone(one()))),
  });
}
export const useHookDelete = (one, done) => headDelete({
  kind: 'hook', one, can: h => h.origin === 'own' || h.origin === 'ref', isRef: h => h.origin === 'ref',
  label: h => t(h.origin === 'ref' ? 'shk.ref.remove' : h.overrides ? 'shk.removeCopy' : 'ds.delete'),
  question: (h, users) => (h.origin === 'ref' ? t('ep.hk.ask.ref', { name: h.name }) : h.overrides ? t('ep.hk.ask.copy') : t('ep.hk.ask.hook', { name: h.name }) + usedLine(users)),
  remove: api.hookRemove, removeRef: api.hookRefRemove, gone: h => t(h.origin === 'ref' ? 'shk.ref.removed' : 'cv.removed'),
}, done);
export const useMcpDelete = (one, done) => headDelete({
  kind: 'mcp', one, can: s => s.origin !== 'trinity', isRef: s => s.origin === 'ref',
  label: s => t(s.origin === 'ref' ? 'mcp.ref.remove' : 'ds.delete'),
  question: (s, users) => (s.origin === 'ref' ? t('ep.hk.ask.ref', { name: s.name }) : t('ep.hk.mcp.ask', { name: s.name }) + usedLine(users)),
  remove: api.mcpRemove, gone: () => t('cv.removed'),
}, done);
