import { onMounted, onBeforeUnmount, watch } from 'vue';
import { app } from './store.js';
import { I18n } from './i18n.js';
import { Theme, themeById, specOfTheme } from './theme.js';
import { startDesignWorkbench } from './design-workbench.js';
import { refreshVerlauf } from './history.js';
import { onStageEvent, onBoardEvent } from './stage.js';
import { onFokusEvent, onFokusEnd, onFokusData, onFokusView } from './focus.js';
import { onPointEvent } from './point.js';
import { openPlace } from './areas.js';
import { onToolEvent, onToolStatus, onToolHand, onToolKids, onToolMsg } from './tools.js';
import { onFreiEvent } from '../components/RoamView.js';
import { runChanged } from './sounds.js';

/**
 * Live updates from the server (/api/live, see engine/lib/live.js).
 *   'data' → project files changed: the project state and every open view fetch again.
 *   'history' → the AI did something: the Live tab fetches its session (onVerlauf).
 *   'block' → a block of the Übersicht reacts (Hook → Bedingung, engine/lib/channels.js): onBlock.
 *   'show' → the AI asked to show something (trinity_show): the workbench opens the tab, its view the item (onShow).
 *   'code' → the workbench itself changed. Only what changed is renewed:
 *            a stylesheet is swapped, texts are reloaded in place; only changed
 *            scripts need a reload, and that one skips the splash and comes back
 *            on the same screen, tab and scroll position.
 * A view that shows server data registers its loader with onLive(fn).
 * When the server comes back after a restart, the data is fetched again.
 */

const loaders = new Set();
const verlaufLoaders = new Set();
const agentRunLoaders = new Set();
const KEEP = 'trinity-live-keep';

export function onLive(fn) {
  onMounted(() => loaders.add(fn));
  onBeforeUnmount(() => loaders.delete(fn));
}

/** 'block' → a Hook fired and a part's Bedingung held: fn(['<block>/<part>', …]). */
const blockLoaders = new Set();
export function onBlock(fn) {
  onMounted(() => blockLoaders.add(fn));
  onBeforeUnmount(() => blockLoaders.delete(fn));
}

/** 'show' → the view of this tab opens the item the AI asked for: fn(id). */
export function onShow(tab, fn) {
  const take = () => { const s = app.showItem; if (s && s.tab === tab) { app.showItem = null; if (s.id) fn(s.id); } };
  onMounted(take);
  const stop = watch(() => app.showItem, take);
  onBeforeUnmount(stop);
}

/** 'history' → the AI did something (a line in .cache/verlauf): only the Live tab fetches again. */
export function onVerlauf(fn) {
  onMounted(() => verlaufLoaders.add(fn));
  onBeforeUnmount(() => verlaufLoaders.delete(fn));
}

/** 'server-prefill' → Trinity filled fields of the open slide of „Server einrichten“ (lib/server-assist.js): fn({ step, fields }). */
const prefillLoaders = new Set();
export function onServerPrefill(fn) { prefillLoaders.add(fn); return () => prefillLoaders.delete(fn); }

/** 'weights' → the check entries and commit after a Gewichtung (engine/lib/weights-commit.js): fn({ job, key, state, … }). */
const weightLoaders = new Set();
export function onWeights(fn) {
  onMounted(() => weightLoaders.add(fn));
  onBeforeUnmount(() => weightLoaders.delete(fn));
}

export function onAgentRuns(fn) {
  onMounted(() => agentRunLoaders.add(fn));
  onBeforeUnmount(() => agentRunLoaders.delete(fn));
}

function swapStyles() {
  const old = document.querySelector('link[rel="stylesheet"][href*="app.css"]');
  if (!old) return;
  const fresh = old.cloneNode();
  fresh.href = './app.css?v=' + Date.now();
  fresh.onload = () => old.remove();   // the old one stays until the new one is there: no flash
  old.after(fresh);
}

/** Where the person is, for the next load of this tab (sessionStorage: gone with the tab). code: a reload for changed code. */
function keepPlace(code = false) {
  try {
    sessionStorage.setItem(KEEP, JSON.stringify({
      screen: app.screen, homeTab: app.homeTab, settingsSection: app.settingsSection, y: window.scrollY, code,
    }));
  } catch { /* reload with the splash then */ }
}
function reloadQuietly() {
  keepPlace(true);
  location.reload();
}
// F5 / reload by the person: the same page comes back (2026-11-26, Thomas: F5 always showed the start page)
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => keepPlace(false));

// the pages of the workbench a reload brings back; setup, explanation and the like start as the opening rules say
const BACK = ['home', 'settings', 'live', 'platform', 'community'];

/**
 * After a reload: no splash, same screen and tab. For changed code always; after F5 only a page of the workbench,
 * and only when the opening rules chose the workbench too (a project not set up keeps its setup). Call after openApp().
 */
export function restoreAfterReload() {
  let keep = null;
  try { keep = JSON.parse(sessionStorage.getItem(KEEP)); sessionStorage.removeItem(KEEP); } catch { /* nothing kept */ }
  if (!keep || !keep.screen || keep.screen === 'loading') return;
  if (!keep.code && (app.screen !== 'home' || !BACK.includes(keep.screen))) return;
  app.splash = false;
  app.screen = keep.screen;
  if (keep.homeTab) app.homeTab = keep.homeTab;
  if (keep.settingsSection) app.settingsSection = keep.settingsSection;
  setTimeout(() => window.scrollTo(0, keep.y || 0), 50);
}

function onCode(files) {
  const css = files.filter(f => f.endsWith('.css'));
  const texts = files.filter(f => /\/locales\/[^/]+\.json$/.test(f));
  const rest = files.filter(f => !css.includes(f) && !texts.includes(f));
  if (rest.length) return reloadQuietly();
  if (css.length) swapStyles();
  if (texts.length) I18n.init(I18n.state.lang);
}

export function startLive(refresh) {
  if (!window.EventSource) return;
  const data = () => {
    refresh();
    Theme.reload();
    for (const fn of loaders) { try { fn(); } catch { /* the next change tries again */ } }
  };
  let lost = false;
  const es = new EventSource('/api/live');
  es.addEventListener('code', e => { let files = []; try { files = JSON.parse(e.data).files || []; } catch { /* treat as script */ } onCode(files.length ? files : ['?']); });
  es.addEventListener('data', data);
  es.addEventListener('agent-runs', e => {
    let change;
    try { change = JSON.parse(e.data); } catch { return; }
    runChanged(change);   // a run that ends: „erledigt“ or „fehler“ (core/sounds.js)
    for (const fn of agentRunLoaders) fn(change);
  });
  es.addEventListener('weights', e => { let w = null; try { w = JSON.parse(e.data); } catch { return; } for (const fn of weightLoaders) { try { fn(w); } catch { /* the next event tries again */ } } });
  es.addEventListener('server-prefill', e => { let p = null; try { p = JSON.parse(e.data); } catch { return; } if (p && p.step) for (const fn of prefillLoaders) fn(p); });
  es.addEventListener('block', e => { let parts = []; try { parts = JSON.parse(e.data).files || []; } catch { return; } for (const fn of blockLoaders) { try { fn(parts); } catch { /* the next event tries again */ } } });
  es.addEventListener('show', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } if (!s || !s.tab) return; app.splash = false;
    // trinity_show puzzle settings: a place in the settings of a part (core/areas.js, design einstellungen-je-bereich)
    if (s.tab === 'settings') { openPlace(s.id || ''); return; }
    if (s.tab === 'designs') {
      const own = s.id && themeById(s.id);
      if (!s.id) startDesignWorkbench();
      else if (own && !own.builtin) startDesignWorkbench({ design: { ...specOfTheme(own), theme: s.id } });
      return;
    }
    // trinity_show puzzle call: a call Trinity started, offered with „Beitreten“ (core/call.js offer); joining is the person's
    if (s.tab === 'call') { import('./call.js').then(m => m.offer(s.id)).catch(() => {}); return; }
    app.screen = 'home'; app.homeTab = s.tab; app.showItem = { tab: s.tab, id: s.id || '' }; });
  // Trinity opens her stage (engine/lib/stage.js over trinity_stage)
  es.addEventListener('stage', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onStageEvent(s); });
  // … or works at the drawing board (trinity_board)
  es.addEventListener('board', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onBoardEvent(s); });
  // the Fokus clock (engine/lib/focus.js): a phase ended, or someone (Trinity too) started, paused, skipped
  es.addEventListener('focus', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onFokusEvent(s); });
  // … a phase is over: the tone, „Fokus geschafft“, the break actions; settings, profiles or the board changed
  es.addEventListener('focus-end', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onFokusEnd(s); });
  es.addEventListener('focus-data', () => onFokusData());
  // music on/off and volume, set in another page or the Fokus window
  es.addEventListener('focus-view', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onFokusView(s); });
  es.addEventListener('focus-window', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } if (s && s.close && location.hash === '#fokus') { try { window.close(); } catch { /* the server ends it */ } } });
  // Trinity frei: what she says in her small window on the desktop (engine/lib/roam.js)
  es.addEventListener('roam', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } if (location.hash === '#frei') onFreiEvent(s); });
  // Trinity opens or closes a tool in the dock (trinity_tool)
  es.addEventListener('tool', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onToolEvent(s); });
  // a console's status (Konsolen-Board): work, wait, done
  es.addEventListener('tool-status', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onToolStatus(s); });
  // Verbindungen: an Übergabe ran (the line flows), Unter-Agenten of a Claude console came or went
  es.addEventListener('tool-hand', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onToolHand(s); });
  es.addEventListener('tool-msg', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onToolMsg(s); });
  es.addEventListener('tool-kids', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onToolKids(s); });
  // Trinity points at something (trinity_point): outline and speech bubble (components/PointOverlay.js)
  es.addEventListener('point', e => { let s = null; try { s = JSON.parse(e.data); } catch { return; } onPointEvent(s); });
  es.addEventListener('history', () => { app.verlaufAt = Date.now(); refreshVerlauf(); for (const fn of verlaufLoaders) { try { fn(); } catch { /* the next line tries again */ } } });
  es.onerror = () => { lost = true; };
  es.onopen = () => { if (lost) { lost = false; data(); } };
}
