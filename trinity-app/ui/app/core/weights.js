import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Gewichtung (engine/lib/weights.js) for the whole workbench: every item's own weight, loaded once
 * and kept fresh after each change, so every badge on every card shows the same.
 * A key is "<art>:<id>" — skill, rule, convention, module, agent.
 */
export const weights = reactive({ map: {}, scripts: [], loaded: false });

let loading = null;
export function loadWeights(force = false) {
  if (loading && !force) return loading;
  loading = api.weights().then(r => { weights.map = r.weights || {}; weights.scripts = r.scripts || []; weights.loaded = true; }).catch(() => { weights.loaded = true; });
  return loading;
}
/** Shown at once, before the engine answers: a click never waits for the one before (design gewichtung-auswahl). */
export async function saveWeight(key, weight) {
  const before = weights.map[key];
  const next = { ...weights.map };
  if (!weight || weight.level === 'may') delete next[key]; else next[key] = { check: 'before-write', for: 'linked', ...weight };
  weights.map = next;
  let r;
  try { r = await api.weightSet(key, weight); } catch (e) { r = { ok: false, error: e.message }; }
  if (r.ok) weights.map = r.weights || {};
  else { const back = { ...weights.map }; if (before) back[key] = before; else delete back[key]; weights.map = back; }
  return r;
}
export const weightOf = key => { if (!weights.loaded) loadWeights(); return weights.map[key] || null; };

/** The five ways to weigh something, as one choice: optional, should, must+tell, must+block. */
export const CHOICES = ['may', 'should', 'must-tell', 'must-block'];
export const choiceOf = w => (!w ? 'may' : w.level === 'should' ? 'should' : w.missing === 'block' ? 'must-block' : 'must-tell');
/** "Prüfen durch": whether it was followed — nothing, a script on the changed files, or a Prüf-Agent. */
export const VERIFY = ['none', 'script', 'agent'];
export function fromChoice(c, base = {}) {
  if (c === 'may') return { level: 'may' };
  if (c === 'should') return { ...base, level: 'should', missing: 'tell' };
  return { ...base, level: 'must', missing: c === 'must-block' ? 'block' : 'tell' };
}
