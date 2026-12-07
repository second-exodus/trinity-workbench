import { reactive, watch } from 'vue';
import { app, show } from './store.js';
import { openPlace } from './areas.js';

/**
 * Trinity points at things in the app (Trinity MCP: trinity_point; components/PointOverlay.js draws it).
 * A step = { target, say, tab?, settings? }:
 *   target  a named place (data-trinity="chat.neu"), or "css:<selector>", or "text:<visible text>"
 *   tab / settings  open that Home tab or Einstellungen section first; settings may name a part:
 *                   internal/connection, community/profile, workbench/keys (core/areas.js openPlace)
 * The page also tells the server which named places it shows right now, so she can list them before pointing.
 */
export const point = reactive({ steps: [], at: -1, el: null, miss: false });

export function onPointEvent(data) {
  if (!data) return;
  if (data.close) return stopPoint();
  point.steps = Array.isArray(data.steps) ? data.steps : [];
  go(0);
}
export function stopPoint() { point.at = -1; point.el = null; point.steps = []; }
export function nextPoint() { go(point.at + 1); }
export function prevPoint() { if (point.at > 0) go(point.at - 1); }

const visible = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };

/** The element a target means, or null. */
export function find(target) {
  const t = String(target || '');
  try {
    if (t.startsWith('css:')) return [...document.querySelectorAll(t.slice(4))].find(visible) || null;
    if (t.startsWith('text:')) {
      const want = t.slice(5).trim().toLowerCase();
      if (!want) return null;
      // the smallest visible element whose own text has it; buttons, links and headings first
      const all = [...document.querySelectorAll('button, a, h1, h2, h3, h4, label, summary, [role=tab], b, span, p, li, td, small')]
        .filter(e => visible(e) && e.textContent.trim().toLowerCase().includes(want));
      all.sort((a, b) => a.textContent.length - b.textContent.length);
      return all[0] || null;
    }
    return [...document.querySelectorAll(`[data-trinity="${CSS.escape(t)}"]`)].find(visible) || null;
  } catch { return null; }
}

function go(i) {
  if (i < 0 || i >= point.steps.length) return stopPoint();
  const s = point.steps[i];
  point.at = i; point.el = null; point.miss = false;
  if (s.settings) openPlace(s.settings);
  else if (s.tab) { app.homeTab = s.tab; if (app.screen !== 'home') show('home'); }
  // the page may need a moment after opening something
  let tries = 0;
  const look = () => {
    if (point.at !== i) return;
    const el = find(s.target);
    if (el) { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); point.el = el; return; }
    if (++tries < 15) setTimeout(look, 120); else point.miss = true;
  };
  setTimeout(look, s.settings || s.tab ? 250 : 0);
}

// ── the named places this page shows, for trinity_point list ──
let sent = '';
function report() {
  const anchors = [...document.querySelectorAll('[data-trinity]')].filter(visible).map(e => ({ name: e.dataset.trinity, label: (e.getAttribute('aria-label') || e.title || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80) }));
  const where = app.screen === 'home' ? 'home:' + app.homeTab : app.screen === 'settings' ? 'settings:' + app.settingsSection : app.screen;
  const key = where + '|' + anchors.map(a => a.name).join(',');
  if (key === sent) return;
  sent = key;
  fetch('/api/point/anchors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anchors, where }) }).catch(() => {});
}
let timer = 0;
export function startAnchors() {
  // at most once every 0.6 s (a console changes the page all the time; waiting for quiet would never end)
  const soon = () => { if (!timer) timer = setTimeout(() => { timer = 0; report(); }, 600); };
  watch(() => [app.screen, app.homeTab, app.settingsSection], soon);
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
  soon();
}
