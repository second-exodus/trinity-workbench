import { reactive } from 'vue';

/**
 * Fenster (design entwicklung/design/fenster-vollbild.html; server engine/lib/windows.js): anything of Trinity in a
 * window of its own. The list lives in Einstellungen › Fenster (components/SettingsWindows.js); „Als eigenes Fenster“
 * sits at each thing (a tool, a board, a widget, an own page, the chat) and uses openAs().
 */
export const windows = reactive({ list: [], dirs: {}, ready: false, error: '' });

async function call(route, body) {
  const r = await fetch(route, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}
function apply(r) { if (r && Array.isArray(r.windows)) { windows.list = r.windows; windows.dirs = r.dirs || {}; } }

export async function loadWindows() {
  try { apply(await call('/api/windows')); windows.error = ''; } catch (e) { windows.error = String(e.message || e); }
  windows.ready = true;
}
export async function saveWindow(w, scope = 'me', was = '') { const r = await call('/api/windows/save', { window: w, scope, was }); apply(r); return r; }
export async function removeWindow(id, scope) { const r = await call('/api/windows/remove', { id, scope }); apply(r); return r; }
export const openWindow = id => call('/api/windows/open', { id });
export const exportWindow = id => call('/api/windows/export', { id });
export async function importWindow(file, scope = 'me', addPage = false) { const r = await call('/api/windows/import', { file, scope, addPage }); apply(r); return r; }

const same = (a, b) => a.kind === b.kind && (a.id || '') === (b.id || '');
/**
 * „Als eigenes Fenster“: the window that shows this already (one of mine first), else a new one of mine, then open it.
 * shows: { kind: tool | board | widget | page | chat | workbench, id }.
 */
export async function openAs(shows, name) {
  if (!windows.ready) await loadWindows();
  let w = windows.list.find(x => same(x.shows, shows) && x.scope === 'me') || windows.list.find(x => same(x.shows, shows));
  if (!w) {
    const r = await saveWindow({ name, shows, place: 'last', size: shows.kind === 'widget' ? { w: 420, h: 520 } : { w: 1100, h: 760 } }, 'me');
    if (!r.ok) return r;
    w = r.window;
  }
  return openWindow(w.id);
}
