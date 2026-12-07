import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Nutzung (engine/lib/usage.js) for the whole workbench: how many runs of the last 30 days used
 * each item, counted from the run summaries in git. Loaded once, renewed when files change.
 * A key is "<art>:<id>" — skill, rule, convention, module, agent, mcp, hook.
 */
export const usage = reactive({ items: {}, runs: 0, days: 30, loaded: false });

let loading = null, at = 0;
export function loadUsage(force = false) {
  // every badge asks when files change: one fetch for all of them
  if (loading && (!force || Date.now() - at < 2000)) return loading;
  at = Date.now();
  loading = api.nutzung(usage.days).then(r => { usage.items = r.items || {}; usage.runs = r.runs || 0; usage.loaded = true; }).catch(() => { usage.loaded = true; });
  return loading;
}

/** How many runs used it, or null while nothing is known (no runs yet). */
export const usageOf = key => { if (!usage.loaded) loadUsage(); return usage.runs ? usage.items[key] || 0 : null; };
