import { defineAsyncComponent } from 'vue';

/**
 * A screen or tab that is loaded when it is first shown, not at start: the workbench starts with about 140 modules
 * instead of 320. Once the first screen stands, preloadLater() fetches the rest one by one in idle time, so a later
 * click finds the module already there and the tab opens at once.
 *
 *   const TasksView = lazy(() => import('../components/TasksView.js'));
 */

const loaders = [];

export function lazy(load) {
  let once = null;
  const get = () => (once = once || load().catch(err => { once = null; throw err; }));
  loaders.push(get);
  return defineAsyncComponent({ loader: () => get().then(m => m.default) });
}

let started = false;
/** After the first screen: every lazy module, one after the other, in idle time (at most one every 30 ms). */
export function preloadLater(wait = 1500) {
  if (started || typeof window === 'undefined') return;
  started = true;
  const idle = window.requestIdleCallback ? f => window.requestIdleCallback(f, { timeout: 2000 }) : f => setTimeout(f, 50);
  let i = 0;
  const next = () => {
    if (i >= loaders.length) return;
    const get = loaders[i++];
    get().catch(() => { /* loaded again when it is shown */ }).finally(() => setTimeout(() => idle(next), 30));
  };
  setTimeout(() => idle(next), wait);
}
