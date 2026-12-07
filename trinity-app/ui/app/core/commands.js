import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Befehle im Chat (engine/lib/commands.js; design entwicklung/design/chat-befehle.html): the list of everything that
 * can be started with / in Trinity's chat, the person's order, hidden, pinned and shortcuts, and running one.
 * The chat (AiChat.js) shows the menu at its input and the cards; „Alle Befehle“ (CommandsModal.js) the whole list.
 */
export const cmds = reactive({ list: [], prefs: { order: [], hidden: [], pinned: [], shortcuts: {} }, ready: false, modal: false, pending: null, owner: '' });

export async function loadCommands() {
  try { const r = await api.commands(); if (r.ok) { cmds.list = r.commands; cmds.prefs = r.prefs; cmds.ready = true; } } catch { /* the menu stays empty */ }
}

const GROUPS = ['prompts', 'own', 'trinity', 'skills', 'agents', 'pages'];
/**
 * What the menu shows for what is typed after the slash: hidden ones never, pinned first, then the person's order;
 * a word matches the name first, then the description.
 */
export function menuFor(q, max = 9) {
  const s = String(q || '').toLowerCase();
  const shown = cmds.list.filter(c => !c.hidden);
  const score = c => (c.name.startsWith(s) ? 0 : c.name.includes(s) ? 1 : (c.desc || '').toLowerCase().includes(s) ? 2 : 9);
  // the best ones, then shown by group (each heading once), pinned and better first inside a group
  const best = shown.map(c => ({ c, k: s ? score(c) : 0 })).filter(x => x.k < 9)
    .sort((a, b) => a.k - b.k || (b.c.pinned - a.c.pinned)).slice(0, max);
  return best.sort((a, b) => GROUPS.indexOf(a.c.group) - GROUPS.indexOf(b.c.group) || (b.c.pinned - a.c.pinned) || a.k - b.k).map(x => x.c);
}

/** The command a typed text names („/stats 30“ → stats), or null. */
export function commandOf(text) {
  const m = /^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i.exec(String(text || '').trim());
  if (!m) return null;
  const c = cmds.list.find(x => x.name === m[1].toLowerCase());
  return c ? { c, args: (m[2] || '').trim() } : null;
}

export const runCommand = (text, confirm = false) => api.commandRun(text, confirm);

export async function savePrefs(next) {
  const r = await api.commandPrefs({ ...cmds.prefs, ...next });
  if (r.ok) { cmds.prefs = r.prefs; await loadCommands(); }
  return r;
}
export function togglePin(c) { const p = cmds.prefs.pinned.includes(c.id) ? cmds.prefs.pinned.filter(x => x !== c.id) : [...cmds.prefs.pinned, c.id]; return savePrefs({ pinned: p }); }
export function toggleHidden(c) { const h = cmds.prefs.hidden.includes(c.id) ? cmds.prefs.hidden.filter(x => x !== c.id) : [...cmds.prefs.hidden, c.id]; return savePrefs({ hidden: h }); }
export function setOrder(ids) { return savePrefs({ order: ids }); }
export function setShortcut(c, key) { return savePrefs({ shortcuts: { ...cmds.prefs.shortcuts, [c.id]: key } }); }

export async function saveOwn(command, previous = '') { const r = await api.commandOwn(command, previous); if (r.commands) cmds.list = r.commands; return r; }
export async function removeOwn(name) { const r = await api.commandOwnRemove(name); if (r.commands) cmds.list = r.commands; return r; }

/** „Strg+Alt+S“ for a key event, the way a shortcut is written. */
export function keyName(e) {
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return '';
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', k].filter(Boolean).join('+');
}
const norm = s => String(s || '').replace(/Strg/gi, 'Ctrl').replace(/\s+/g, '').toLowerCase();
/** The command a shortcut starts, or null. */
export function byShortcut(e) {
  const n = norm(keyName(e));
  if (!n || !/(ctrl|alt|meta)\+/.test(n)) return null;
  return cmds.list.find(c => c.shortcut && norm(c.shortcut) === n) || null;
}
