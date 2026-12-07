import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Listen für die KI (engine/lib/registry.js): every REGISTRY.md with its state, shared by PFC (RegistryPanel),
 * the line above each list (RegistryHint) and the tab „Für die KI“ (RegistryEntry). One load serves all of them;
 * a live change (onLive in the components) loads again, several at once only once.
 *
 *   registry.data   { entry: { file, current }, lists: [{ key, name, file, count, current, files }], outdated, git }
 *   listOf(key)     one area's list, or null when it has none (nothing in that area yet)
 */
export const registry = reactive({ data: null, error: '', busy: false, msg: '' });

let pending = null, at = 0;

export function loadRegistry(again = false) {
  if (pending && (!again || Date.now() - at < 400)) return pending;
  at = Date.now();
  pending = api.registry()
    .then(r => { registry.data = r; registry.error = ''; })
    .catch(e => { registry.error = e.message; });
  return pending;
}

/** „Neu schreiben“: every registry that changed, and the Git hooks that are missing. → the files written */
export async function rebuildRegistry() {
  registry.busy = true; registry.msg = '';
  try {
    const r = await api.registryBuild();
    registry.data = r; registry.error = '';
    return [...(r.changed || []), ...(r.removed || [])];
  } catch (e) { registry.error = e.message; return null; } finally { registry.busy = false; }
}

export const listOf = key => (registry.data && registry.data.lists.find(l => l.key === key)) || null;
