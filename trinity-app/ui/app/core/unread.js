import { reactive } from 'vue';
import { api } from './api.js';
import { onPlatformLive } from './platform-live.js';

/**
 * What is unread in trinity-internal's chats (contract 1.16): kept per person on the server, so it survives a reload
 * and is the same in every window. by: { 'p:<project>#<channel>' | 'd:<dm>': { count, mention } }, total.
 * A new message or "read" from another window (live) loads it again; an open conversation marks itself read
 * (PlatformChat: seen()).
 */
export const unread = reactive({ by: {}, total: 0 });

// Reden C: the channel of a topic is t:<topic>
const keyOf = u => (u.dm ? 'd:' + u.dm : u.topic ? 't:' + u.topic : 'p:' + u.project + '#' + (u.channel || 'allgemein'));
let timer = null, started = false, off = null;

export async function loadUnread() {
  const r = await api.workUnread().catch(() => null);
  if (!r || r.error) return;
  unread.by = Object.fromEntries((r.unread || []).map(u => [keyOf(u), { count: u.count, mention: !!u.mention }]));
  unread.total = r.total || 0;
}
const soon = () => { clearTimeout(timer); timer = setTimeout(loadUnread, 400); };

/** Starts once (the platform screen and the app frame call it); listens for as long as the page lives. */
export function watchUnread() {
  if (started) return;
  started = true;
  loadUnread();
  off = onPlatformLive(n => { if ((n.live === 'chat' && n.message) || n.live === 'read' || n.live === 'channels' || n.live === 'topics') soon(); });
}
export function stopUnread() { if (off) off(); off = null; started = false; }

/** This conversation was seen: { id, pid, channel } or { dm }. Clears it here at once, then on the server. */
export function seen(c) {
  const k = c.dm ? 'd:' + c.dm : c.topic ? 't:' + c.topic : c.pid ? 'p:' + c.pid + '#' + (c.channel || 'allgemein') : '';
  if (k && unread.by[k]) {
    unread.total = Math.max(0, unread.total - unread.by[k].count);
    const by = { ...unread.by }; delete by[k]; unread.by = by;
  }
  return api.workRead(c.dm ? { dm: c.dm } : c.topic ? { topic: c.topic } : { id: c.id, channel: c.channel || '' }).catch(() => ({ ok: false }));
}
