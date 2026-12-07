import { reactive } from 'vue';

/**
 * Room for the chat on the Trinity page (design entwicklung/design/fenster-vollbild.html):
 *   thin  the chat column shrinks to „+“ and the tools' icons
 *   nav   the menu on the left (Übersicht, Trinity, Brain …) shrinks to a strip with » — on every page
 *   full  Vollbild: the head bar, the menu on the left and the chat column go; the chat and the Werkzeug-Leiste fill
 *         the window. Esc or ⤡ bring them back; Ctrl+Shift+F switches.
 * Both stay in this browser. Vollbild only applies while the Trinity page shows (html.t-full, set by AiChat.js), so
 * the other pages keep their menu. The input stays where it is: the column of the conversation keeps its width and
 * only gains room around it.
 */
const KEY = 'trinity-room';
export const room = reactive({ thin: false, full: false, nav: false, here: false });
try { const v = JSON.parse(localStorage.getItem(KEY) || '{}'); room.thin = v.thin === true; room.full = v.full === true; room.nav = v.nav === true; } catch { /* a fresh room */ }

const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ thin: room.thin, full: room.full, nav: room.nav })); } catch { /* not kept */ } };
const paint = () => { document.documentElement.classList.toggle('t-full', room.full && room.here); document.documentElement.classList.toggle('t-navthin', room.nav); };
paint();

export function setThin(on) { room.thin = !!on; keep(); }
export function setNav(on) { room.nav = !!on; keep(); paint(); }
export function setFull(on) { room.full = !!on; keep(); paint(); }

// a console takes its own keys (Esc clears a line in PowerShell): those never switch the room
const inConsole = e => !!(e.target && e.target.closest && e.target.closest('.tl-term, .kb-term, .tl-editor'));
function keys(e) {
  if (!room.here || inConsole(e)) return;
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.key === 'F' || e.key === 'f')) { e.preventDefault(); setFull(!room.full); return; }
  if (e.key === 'Escape' && room.full && !e.defaultPrevented && !document.querySelector('.ask, .modal, [role="dialog"], [aria-modal="true"]')) setFull(false);
}

/** The Trinity page shows (AiChat.js, not as mini chat): Vollbild may apply, the keys listen. */
export function enter() { if (!room.here) { room.here = true; addEventListener('keydown', keys); } paint(); }
export function leave() { room.here = false; removeEventListener('keydown', keys); paint(); }
