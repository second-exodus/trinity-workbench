import { reactive, watch, onBeforeUnmount } from 'vue';

/**
 * Unsaved changes (design standard D): a page with a changed form says so; whoever leaves it
 * (Zurück, another tab, Lesen ↔ Bearbeiten, the navigation in Home and Einstellungen, ✕ / Esc of the
 * settings) is asked first: „Änderungen verwerfen? Verwerfen · Weiter bearbeiten“ (components/LeaveAsk.js,
 * mounted once in App.js).
 *
 *   import { useUnsaved, leaveOk, guarded } from '../core/leave.js';
 *   useUnsaved(() => st.dirty);                       // while true, leaving asks; ends with the component
 *   async function back() { if (await leaveOk()) st.one = null; }
 *   const setMode = guarded(m => { st.mode = m; });   // the same as a wrapper
 *
 * „Verwerfen“ lets the move happen: the page goes away, or (Lesen ↔ Bearbeiten) resets its draft itself;
 * „Weiter bearbeiten“ stays. The browser asks too when the tab is closed with unsaved changes.
 */
export const leave = reactive({ asking: false });

const dirty = new Map();   // id → getter
let seq = 0, answer = null;

export const isUnsaved = () => [...dirty.values()].some(get => { try { return !!get(); } catch { return false; } });

export function useUnsaved(get) {
  const id = ++seq;
  dirty.set(id, get);
  // keep Vue tracking the getter, so a dirty page is known even before anyone asks
  const stop = watch(get, () => {});
  onBeforeUnmount(() => { stop(); dirty.delete(id); });
  return () => dirty.delete(id);
}

/** Resolves true when there is nothing unsaved or the person chose „Verwerfen“. */
export function leaveOk() {
  if (!isUnsaved()) return Promise.resolve(true);
  if (answer) return answer.promise;
  let done;
  const promise = new Promise(r => { done = r; });
  answer = { promise, done };
  leave.asking = true;
  return promise;
}

/** Called by LeaveAsk: true = Verwerfen, false = Weiter bearbeiten. */
export function answerLeave(ok) {
  const a = answer;
  answer = null;
  leave.asking = false;
  if (a) a.done(!!ok);
}

/** fn only runs after leaveOk(). */
export const guarded = fn => async (...args) => { if (await leaveOk()) return fn(...args); return undefined; };

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('beforeunload', e => { if (isUnsaved()) { e.preventDefault(); e.returnValue = ''; } });
}
