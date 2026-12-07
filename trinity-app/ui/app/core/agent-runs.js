import { onMounted, reactive } from 'vue';
import { t } from './i18n.js';
import { onAgentRuns, onLive } from './live.js';

export const artifactKinds = ['markdown', 'html', 'pdf', 'csv', 'json', 'image', 'files'];

export function formatId(name) {
  return name.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
}

export const arText = (key, vars) => t('arl.ui.' + key, vars);
/** The word for an artifact's kind; a template file's extension (xlsx, docx …) shows as itself. */
export const kindLabel = kind => { const k = String(kind || ''); const x = t('arl.ui.kind.' + k); return x === 'arl.ui.kind.' + k ? k.toUpperCase() : x; };
export const arUrl = (route = '', query) => '/api/agent-runs' + route + (query ? '?' + new URLSearchParams(query) : '');

export async function arRequest(route, { query, body } = {}) {
  const response = await fetch(arUrl(route, query), body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.message || (result.error === 'missing' ? t('arl.err.missing') : arText('error')));
  return result;
}

/**
 * Ergebnisse von Agents (lib/agent-results.js): how many wait, in all and per agent and run; one store for the left
 * bar (screens/Home.js), the tab Läufe and the run rows, fresh on every change of the runs.
 */
export const agentResults = reactive({ open: 0, agents: {}, runs: {} });
let resultsRevision = 0, resultsWatched = false;
export async function loadAgentResults() {
  const current = ++resultsRevision;
  try {
    const r = await arRequest('/results');
    if (current === resultsRevision) Object.assign(agentResults, { open: r.open || 0, agents: r.agents || {}, runs: r.runs || {} });
  } catch { /* the number stays as it was */ }
}
export function useAgentResults() {
  onMounted(loadAgentResults);
  if (!resultsWatched) { resultsWatched = true; onAgentRuns(loadAgentResults); onLive(loadAgentResults); }
  return agentResults;
}
/** "3 Ergebnisse offen" / "1 Ergebnis offen". */
export const openText = n => arText(n === 1 ? 'res.openOne' : 'res.openMany', { n });

export function useAgentRuns() {
  const state = reactive({ data: { defs: [], runs: [], missed: [], agents: [], events: [], sources: [], mcp: [], skills: [], keys: [], formats: [], programs: {} }, loading: true, error: '' });
  let revision = 0;
  async function refresh() {
    const current = ++revision;
    try {
      const data = await arRequest('');
      if (current === revision) { state.data = data; state.error = ''; }
    } catch (e) {
      if (current === revision) state.error = e.message;
    } finally {
      if (current === revision) state.loading = false;
    }
  }
  state.refresh = refresh;
  onMounted(refresh);
  onLive(refresh);
  onAgentRuns(refresh);
  return state;
}

/**
 * T-QBSY: the runs for the Trinity page (GET /all, the newest 50) and „Braucht dich“ (GET /needs) — one store each
 * for the whole page, fresh on every change of the runs and after a reconnect.
 */
export const runIndex = reactive({ rows: [], loaded: false });
export const needs = reactive({ items: [], count: 0 });
let indexRevision = 0, needsRevision = 0, runsWatched = false;
export async function loadRunIndex() {
  const current = ++indexRevision;
  try { const r = await arRequest('/all', { query: { limit: 50 } }); if (current === indexRevision) Object.assign(runIndex, { rows: r.rows || [], loaded: true }); }
  catch { /* the list stays as it was */ }
}
export async function loadNeeds() {
  const current = ++needsRevision;
  try { const r = await arRequest('/needs'); if (current === needsRevision) Object.assign(needs, { items: r.items || [], count: r.count || 0 }); }
  catch { /* the number stays as it was */ }
}
function watchRuns() {
  if (runsWatched) return;
  runsWatched = true;
  const both = () => { void loadRunIndex(); void loadNeeds(); };
  onAgentRuns(both); onLive(both);
}
export function useRunIndex() { onMounted(loadRunIndex); watchRuns(); return runIndex; }
export function useNeeds() { onMounted(loadNeeds); watchRuns(); return needs; }

