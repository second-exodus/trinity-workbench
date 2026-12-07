import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Updates of Trinity itself (docs/updates.md; engine/lib/self-update.js). The workbench looks once at the start (the
 * engine asks GitHub then, and once a day); a newer version puts a dot on the gear (App.js) and shows on
 * Einstellungen › Updates (components/SettingsUpdates.js), where „Aktualisieren“ takes it:
 *   fetch → the engine takes the newest version (git, fast-forward) → it starts again on the same port → the page waits
 *   until the new version answers and loads anew; after that the page says „Aktualisiert auf …“ once.
 */
export const updates = reactive({ loaded: false, ok: true, current: '', latest: null, newer: false, canUpdate: false, why: '', phase: '', step: 0, error: '', done: null });

const DONE_KEY = 'trinity-updated';
let asking = null;
export function loadUpdates(force = false) {
  if (asking && !force) return asking;
  asking = api.updates(force).then(r => {
    Object.assign(updates, { loaded: true, ok: r.ok !== false, current: r.current || '', latest: r.latest || null, newer: !!r.newer, canUpdate: !!r.canUpdate, why: r.why || '' });
  }).catch(() => { updates.loaded = true; updates.ok = false; }).finally(() => { asking = null; });
  return asking;
}

/** Once after the reload that an update caused: what it updated to (and its notes). */
export function takeDone() {
  try {
    const raw = sessionStorage.getItem(DONE_KEY);
    if (!raw) return;
    sessionStorage.removeItem(DONE_KEY);
    updates.done = JSON.parse(raw);
  } catch { /* nothing kept */ }
}

const wait = ms => new Promise(r => setTimeout(r, ms));

/** Take the newest version: steps 1 fetch, 2 start again, 3 load the page anew. */
export async function runUpdate() {
  if (updates.phase === 'running') return;
  Object.assign(updates, { phase: 'running', step: 1, error: '' });
  const target = updates.latest ? updates.latest.version : '';
  const notes = updates.latest ? updates.latest.notes || [] : [];
  const r = await api.updatesRun().catch(() => ({ ok: false, error: 'unreachable' }));
  if (!r.ok) return Object.assign(updates, { phase: 'error', error: r.error || 'git' });
  updates.step = 2;
  await api.updatesRestart().catch(() => null);
  // the old process ends, the new one comes up on the same port: ask until it answers with the new version
  for (let i = 0; i < 60; i++) {
    await wait(1000);
    const now = await api.updates(false).catch(() => null);
    if (now && now.current && (!target || now.current === target || now.current === r.to)) {
      updates.step = 3;
      try { sessionStorage.setItem(DONE_KEY, JSON.stringify({ version: now.current, notes })); } catch { /* the page just loads */ }
      await wait(300);
      location.reload();
      return;
    }
  }
  Object.assign(updates, { phase: 'error', error: 'restart' });
}
