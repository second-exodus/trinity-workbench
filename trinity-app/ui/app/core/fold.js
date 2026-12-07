import { load, store } from './storage.js';

/**
 * Blocks that fold (Einstellungen, screens/Settings.js): every block of a settings area — a box `.locks` with its
 * heading `h4` first, a group `.fks-grp` with its `h3` first — opens and closes with a click on its heading (or
 * Enter/Space on it). What is closed is kept per person and per area, by the heading's text.
 *
 *   const f = foldable(paneEl, () => app.settingsSection)
 *   f.all(open)   open or close every block of the area; f.state.closed = how many are closed, f.state.total
 *   f.destroy()
 * The areas render their blocks themselves; a MutationObserver gives new blocks their heading button and state.
 */
const KEY = 'trinity-settings-folded';
const HEAD = '.locks > h4:first-child, .fks-grp > h3:first-child';
const TOPIC = 'details[data-fold]';
// what is closed, per area and heading text — one copy for every foldable pane (setFolded writes into it)
let kept = null;
const keptAll = () => (kept = kept || load(KEY, {}) || {});

/** Opens or closes one block of an area by its heading text, before or after it is shown (e.g. a box that starts closed). */
export function setFolded(section, heading, closed) {
  const all = keptAll(), set = new Set(all[section] || []);
  if (closed) set.add(heading); else set.delete(heading);
  all[section] = [...set]; store(KEY, all);
}

export function foldable(pane, section, state) {
  // the heading's own text: a summary in a span (counters, „3 von 5“) changes and must not reopen a closed block
  const name = h => ([...h.childNodes].filter(n => !(n.nodeType === 1 && n.tagName === 'SPAN')).map(n => n.textContent).join('') || h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const closedSet = () => new Set(keptAll()[section()] || []);
  // a block that folds by itself (Hooks: its own button in the heading) keeps doing that
  const heads = () => [...pane.querySelectorAll(HEAD)].filter(h => !h.querySelector('.fold'));
  // topics that fold themselves (Einstellungen › Trinity: details[data-fold], their own remembered state) count too,
  // and „all“ opens or closes them; boxes inside a closed topic are not seen, so they do not count
  const topics = () => [...pane.querySelectorAll(TOPIC)];
  const hidden = h => { const d = h.parentElement.closest(TOPIC); return !!d && !d.open; };
  function save(set) { const all = keptAll(); all[section()] = [...set]; store(KEY, all); }
  function apply() {
    const shut = closedSet();
    let total = 0, closed = 0;
    for (const d of topics()) { total++; if (!d.open) closed++; }
    for (const h of heads()) {
      const box = h.parentElement, off = shut.has(name(h));
      if (!hidden(h)) { total++; if (off) closed++; }
      box.classList.add('foldable'); box.classList.toggle('folded', off);
      if (!h.hasAttribute('tabindex')) { h.setAttribute('tabindex', '0'); h.setAttribute('role', 'button'); }
      h.setAttribute('aria-expanded', String(!off));
    }
    if (state) { state.total = total; state.closed = closed; }
  }
  function toggle(h) {
    const set = closedSet(), n = name(h);
    if (set.has(n)) set.delete(n); else set.add(n);
    save(set); apply();
  }
  const click = e => { const h = e.target.closest(HEAD); if (h && pane.contains(h) && !h.querySelector('.fold') && !e.target.closest('button, a, input, select, textarea, label')) toggle(h); };
  const key = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches(HEAD)) { e.preventDefault(); toggle(e.target); } };
  pane.addEventListener('click', click);
  pane.addEventListener('keydown', key);
  let queued = false;
  const mo = new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; apply(); }); });
  mo.observe(pane, { childList: true, subtree: true });
  // a topic opened or closed (its own toggle event does not bubble: listen while capturing)
  const toggled = e => { if (e.target.matches && e.target.matches(TOPIC)) apply(); };
  pane.addEventListener('toggle', toggled, true);
  apply();
  return {
    apply,
    all(open) {
      const set = open ? new Set() : new Set(heads().map(name));
      save(set);
      // the topic's own toggle handler keeps its state (SettingsAi openTopic)
      for (const d of topics()) d.open = open;
      apply();
    },
    destroy() { mo.disconnect(); pane.removeEventListener('click', click); pane.removeEventListener('keydown', key); pane.removeEventListener('toggle', toggled, true); },
  };
}
