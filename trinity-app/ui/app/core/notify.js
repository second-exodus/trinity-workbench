import { reactive, watch } from 'vue';
import { onPlatformLive } from './platform-live.js';
import { platform, inBrowser } from './platform.js';
import { app, show } from './store.js';
import { api } from './api.js';
import { leaveOk } from './leave.js';
import { enter } from './call.js';
import { openCommunity, openUpdate, pathOf } from './community.js';
import { play } from './sounds.js';

/**
 * Benachrichtigungen in Trinity (Reden B, design entwicklung/design/trinity-internal-rest-v1.html): the server sends
 * "notify" live to a person (someone named me, a direct message, a missed call, an invitation, something waits for my
 * review, a message in a channel with a bell) with what the person set: app (In Trinity: a short note at the bottom,
 * components/PlatformRing.js) and system (Systemmeldung, only while Trinity is not in front). Nothing when the
 * conversation is open and visible. Invitations already show as their own note with Zusagen (core/call.js).
 * Mails, when Trinity is closed, are the server's (lib/notify.js there).
 */
export const notes = reactive({ list: [] });

let off = null;
const KEEP = 12000;

// the browser shows trinity-internal itself (BrowserApp.js): app.screen never says 'platform' there, so the open chat was
// never seen as open and every message of it came as a note too (2026-11-26)
function openHere(n) {
  const c = platform.conv;
  if ((app.screen !== 'platform' && !inBrowser()) || platform.tab !== 'chat' || !c || document.visibilityState !== 'visible') return false;
  if (n.dm) return c.dm === n.dm;
  if (n.topic) return c.topic === n.topic;
  return !!n.project && c.pid === n.project && (c.channel || 'allgemein') === (n.channel || 'allgemein');
}

export function dropNote(id) { notes.list = notes.list.filter(x => x.id !== id); }

/** Starts once (the app frame); t is the translation function. */
export function watchNotes(t) {
  if (off) return off;
  off = onPlatformLive(n => {
    if (n.live !== 'notify' || openHere(n)) return;
    // „nachricht“ (core/sounds.js): a new entry the person wants told „In Trinity“
    if (n.app) play('nachricht');
    const title = t('rd.note.' + n.event, { name: (n.by && n.by.name) || '', where: n.where || '' });
    const body = n.text || '';
    if (n.app && n.event !== 'invite') {
      const id = n.event + ':' + (n.message || n.submission || n.at);
      if (!notes.list.some(x => x.id === id)) {
        notes.list = [{ id, ...n, title, body }, ...notes.list].slice(0, 4);
        setTimeout(() => dropNote(id), KEEP);
      }
    }
    const away = document.visibilityState !== 'visible' || (typeof document.hasFocus === 'function' && !document.hasFocus());
    if (n.system && away) {
      try { if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body, tag: 'trinity-' + n.event + '-' + (n.message || n.at) }); } catch { /* not offered */ }
    }
  });
  return off;
}

/**
 * The bells (Reden B): a conversation with a bell notifies with each new message, else it only counts. Keys as the
 * server names conversations: <project>, <project>#<channel>, @<dm>, ~<topic>. Loaded once, kept on the server.
 */
export const bells = reactive({ list: [], loaded: false, ok: false });
export async function loadBells(force = false) {
  if (bells.loaded && !force) return;
  bells.loaded = true;
  const r = await api.redenNotifications().catch(() => null);
  bells.ok = !!(r && r.ok);
  bells.list = r && r.ok ? r.settings.bells || [] : [];
}
export async function toggleBell(conv) {
  const on = !bells.list.includes(conv);
  const r = await api.redenBell(conv, on).catch(() => null);
  if (r && r.ok) bells.list = r.settings.bells || [];
  return !!(r && r.ok);
}

/** Opens what a note is about: the conversation, or the review in the platform's settings. */
export function openNote(n) {
  dropNote(n.id);
  if (n.event === 'review') { platform.settings = 'news'; return; }
  if (n.dm) { platform.tab = 'chat'; platform.conv = { dm: n.dm }; }
  else if (n.topic) { platform.tab = 'chat'; platform.conv = { topic: n.topic }; }
  else if (n.project) { platform.tab = 'chat'; platform.conv = { id: n.project, pid: n.project, channel: n.channel || 'allgemein' }; }
  platform.item = ''; platform.person = '';
}

/**
 * Mitteilungen (contract 1.60, design trinity-design/screens/internal/mitteilungen.html): what concerns the person,
 * kept 30 days on the server with its read state, so the number is the same in every workbench and in the browser —
 * invitations and changed or cancelled meetings, missed calls, mentions, direct messages, channels with a bell,
 * reviews that wait, new versions of puzzles the project took. The workbench adds what it knows itself (new versions
 * from trinity-community, local: true; engine/lib/platform-work.js notifications). The bell in the head
 * (components/NotifyBell.js) and the page Ich › Mitteilungen (components/PlatformNotes.js) both show this one store.
 * Live: "notes" brings the new count (an entry added or read anywhere), "notify" a new entry (the first page again).
 */
export const inbox = reactive({
  items: [], server: 0, local: 0, more: false, connected: false, error: '', loaded: false, loading: false,
  views: 0,      // how many lists are open (they load again on live changes; closed ones load when they open)
  done: {},      // id → what an action did ("Zugesagt", "Ruft an …"), shown instead of its buttons
  failed: {},    // id → true when an action did not go through
  meetings: {},  // meeting id → { start, end } (the time of an invitation, GET /meetings/{id} as the calendar), null: none
});
/** The time of an invitation's meeting, fetched once (the entry itself does not carry it). */
export function meetingOf(id) {
  if (!id) return null;
  if (!(id in inbox.meetings)) {
    inbox.meetings = { ...inbox.meetings, [id]: null };
    api.workMeeting(id).then(r => { if (r && r.meeting) inbox.meetings = { ...inbox.meetings, [id]: { start: r.meeting.start, end: r.meeting.end } }; }).catch(() => {});
  }
  return inbox.meetings[id];
}
export const inboxUnread = () => inbox.server + inbox.local;

let loadSeq = 0;
export async function loadInbox() {
  const n = ++loadSeq;
  inbox.loading = true;
  const r = await api.notes().catch(() => null);
  if (n !== loadSeq) return;
  inbox.loading = false;
  inbox.loaded = true;
  if (!r) { inbox.error = 'unreachable'; return; }
  Object.assign(inbox, { items: r.items || [], server: r.server || 0, local: r.local || 0, more: !!r.more, connected: !!r.connected, error: r.error || '' });
}
/** The next page: older than the oldest entry from the server (the workbench's own come with the first page). */
export async function moreInbox() {
  const last = [...inbox.items].reverse().find(x => !x.local);
  if (!last || !inbox.more) return;
  const r = await api.notes(last.at).catch(() => null);
  if (!r) return;
  const have = new Set(inbox.items.map(x => x.id));
  inbox.items = [...inbox.items, ...(r.items || []).filter(x => !have.has(x.id))];
  inbox.more = !!r.more;
}
function counted(r) {
  if (!r || !r.ok) return;
  if (typeof r.server === 'number') inbox.server = r.server;
  if (typeof r.local === 'number') inbox.local = r.local;
}
/** Marks entries read: at once here, then on the server (or, for the workbench's own, here). */
export async function readNotes(ids) {
  const fresh = inbox.items.filter(x => ids.includes(x.id) && !x.read);
  if (!fresh.length) return;
  for (const x of fresh) { x.read = true; if (x.local) inbox.local = Math.max(0, inbox.local - 1); else inbox.server = Math.max(0, inbox.server - 1); }
  counted(await api.notesRead({ ids: fresh.map(x => x.id) }).catch(() => null));
}
export async function readAllNotes() {
  for (const x of inbox.items) x.read = true;
  inbox.server = 0; inbox.local = 0;
  counted(await api.notesRead({ all: true }).catch(() => null));
}

let inboxOn = false;
/** Starts once (the bell in the head): the first page, then live with a connected internal. */
export function watchInbox() {
  if (inboxOn) return;
  inboxOn = true;
  let offLive = null;
  watch(() => platform.url, url => {
    if (offLive) { offLive(); offLive = null; }
    if (url) {
      offLive = onPlatformLive(n => {
        if (n.live === 'notes' && typeof n.unread === 'number') {
          const was = inbox.server;
          inbox.server = Math.max(0, n.unread);
          // read or added elsewhere: an open list shows it at once, a closed one loads when it opens
          if (inbox.views && was !== inbox.server) loadInbox();
        }
        if (n.live === 'notify') loadInbox();
      });
    }
    loadInbox();
  }, { immediate: true });
}

/** A conversation as the server names it (<project>, <project>#<channel>, @<dm>, ~<topic>) for the Chat tab. */
export function convFrom(key) {
  const k = String(key || '');
  if (k.startsWith('@')) return { dm: k.slice(1) };
  if (k.startsWith('~')) return { topic: k.slice(1) };
  const [pid, ch] = k.split('#');
  return pid ? { id: pid, pid, channel: ch || 'allgemein' } : null;
}
const toPlatform = patch => {
  Object.assign(platform, { settings: '', item: '', take: '', person: '', project: '', from: null }, patch);
  show('platform');
};
/** Opens what an entry is about and counts it as read. */
export async function openEntry(x) {
  if (!(await leaveOk())) return false;
  readNotes([x.id]);
  const ref = x.ref || {};
  if (x.event === 'invite') toPlatform({ tab: 'calendar', meeting: ref.meeting || '' });
  else if (x.event === 'review') { toPlatform({}); platform.settings = 'news'; }
  // Ergebnisse von Agents and the runs that wait (T-QBSY): the run in the chat frame of the Trinity page (ChatRunPane.js)
  else if ((x.event === 'results' || x.event === 'run-ask' || x.event === 'run-failed') && x.local && x.agentRun) {
    const r = x.agentRun;
    app.homeTab = 'ai'; show('home');
    (await import('./chat.js')).openRun(r.id, r.run);
  }
  // a run in Internal: its project, tab Repo › Agents › Läufe, the run on its results (components/PlatformAgentRuns.js)
  else if (x.event === 'results') { platform.agentRun = ref.run || ''; toPlatform({ tab: 'projects', project: ref.project || '', projectBack: 'agents:runs' }); }
  else if (x.event === 'update') {
    if (x.local && x.community) openCommunity(pathOf(x.community.url));
    else if (ref.item) toPlatform({ item: ref.item });
  } else {
    const conv = convFrom(ref.conv);
    if (conv) { toPlatform({ tab: 'chat', conv }); platform.jump = ref.message || ''; } else toPlatform({ tab: 'chat' });
  }
  return true;
}
/** Zusagen, Vielleicht, Absagen from the list (the meeting's own respond). */
export async function answerEntry(x, response) {
  const ref = x.ref || {};
  const r = await api.workRespond(ref.meeting, response, ref.occurrence || '').catch(() => ({ ok: false }));
  if (!r.ok) { inbox.failed = { ...inbox.failed, [x.id]: true }; return; }
  inbox.failed = { ...inbox.failed, [x.id]: false };
  inbox.done = { ...inbox.done, [x.id]: 'nt.done.' + response };
  readNotes([x.id]);
}
/** Zurückrufen: rings the one who called (core/call.js). */
export function callBackEntry(x) {
  if (!x.by || !x.by.id) return;
  readNotes([x.id]);
  inbox.done = { ...inbox.done, [x.id]: 'nt.done.call' };
  enter({ people: [x.by.id], name: x.by.name || '' });
}
/** Übernehmen of a new version: the update dialog of the community, or Übernehmen of the internal. */
export async function takeEntry(x) {
  if (!(await leaveOk())) return;
  readNotes([x.id]);
  if (x.local && x.community) { openUpdate(x.community.id); return; }
  const ref = x.ref || {};
  if (!ref.item) return;
  toPlatform({ takeName: x.text || '', take: ref.item });
}
