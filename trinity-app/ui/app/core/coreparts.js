import { reactive } from 'vue';
import { api } from './api.js';

/**
 * What Trinity brings (lib/core.js), per part — for the switches where each part lives, since the page
 * Einstellungen › trinity-core is gone (design entwicklung/design/wirkung.html): Skills „mit Trinity“,
 * Agents › Mitgelieferte, Hooks › Aufzeichnung. The setup slide „Was Trinity mitbringt“ keeps the whole list.
 *
 *   kernParts.byKey['skills:trinity-new-task'] → { key, kind, name, on, fixed }
 *   setPart(key, on)  switches one part (the files follow and the setting is committed, lib/core-actions.js)
 */
export const kernParts = reactive({ loaded: false, byKey: {}, busy: '' });

export async function loadKernParts() {
  try {
    const r = await api.kern();
    const by = {};
    for (const g of r.groups || []) for (const row of g.rows || []) for (const p of row.parts || []) by[p.key] = { ...p, row: row.row };
    kernParts.byKey = by; kernParts.loaded = true;
  } catch { kernParts.loaded = true; }
}

export async function setPart(key, on) {
  kernParts.busy = key;
  try { const r = await api.kernSet(key, on); if (r && r.ok !== false) await loadKernParts(); return r; } finally { kernParts.busy = ''; }
}

export const partsOf = kind => Object.values(kernParts.byKey).filter(p => p.kind === kind);
