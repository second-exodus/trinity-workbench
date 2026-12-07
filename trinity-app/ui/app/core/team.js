import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Teilen + Verlauf: what the team shares through git, what this person takes over, and
 * what happened in the project (read from git by the server — engine/lib/sharing.js).
 */
export const team = reactive({
  sharing: null,     // GET /api/sharing
  history: null,     // GET /api/history: { events, pending, personal }
  seenAt: null,      // last visit when the Verlauf was opened — splits "neu" from "davor"
  busy: '',          // area id being fetched / skipped
  error: '',
  autoTried: false,
});

/** "testing/core" → "Testing · Core" (until the catalogue says otherwise). */
export const areaLabel = id => String(id).split('/').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' · ');

export async function loadSharing() {
  try { team.sharing = await api.sharing(); } catch { team.sharing = null; }
  return team.sharing;
}

/** What still waits for this person: per their choice, ask (shown) or never (hidden). */
export function waiting() {
  const h = team.history;
  if (!h) return [];
  return h.pending.filter(p => (p.kind === 'new' ? h.personal.newAreas : h.personal.updates) === 'ask');
}

/** Team events since the last visit (own ones are no news). */
export function newsSince(at) {
  const h = team.history;
  if (!h || !h.personal.feed || !at) return [];
  return h.events.filter(e => !e.me && Date.parse(e.at) > Date.parse(at));
}

/** The dot on the Verlauf tab. */
export const hasNews = () => !!team.history?.personal.feed && (newsSince(team.history.personal.lastSeen).length > 0 || waiting().length > 0);

export async function loadHistory() {
  try { team.history = await api.history(); } catch { team.history = null; return; }
  // First time: nothing counts as new; from now on everything after this moment does.
  if (!team.history.personal.lastSeen) await markSeen();
  if (!team.autoTried) { team.autoTried = true; await autoTake(); }
}

export async function markSeen() {
  try { const r = await api.historySeen(); if (team.history) team.history.personal = r.personal; } catch { /* next time */ }
}

/** "Automatisch holen": new areas / new versions come without asking. */
async function autoTake() {
  const h = team.history;
  const auto = h.pending.filter(p => (p.kind === 'new' ? h.personal.newAreas : h.personal.updates) === 'auto');
  if (auto.length) await takeArea(auto[0].area);
}

export async function takeArea(area) {
  team.busy = area; team.error = '';
  try {
    const r = await api.areaFetch(area);
    if (!r.ok) team.error = r.detail || r.step || 'error';
    if (team.history) { team.history.pending = r.pending; team.history.personal = r.personal; }
  } catch (e) { team.error = e.message; }
  team.busy = '';
}

export async function skipArea(area) {
  team.busy = area; team.error = '';
  try {
    const r = await api.areaSkip(area);
    if (team.history) { team.history.pending = r.pending; team.history.personal = r.personal; }
  } catch (e) { team.error = e.message; }
  team.busy = '';
}
