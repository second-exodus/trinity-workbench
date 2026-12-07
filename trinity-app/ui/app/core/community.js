import { reactive, watch } from 'vue';
import { api } from './api.js';
import { app, show } from './store.js';
import { play } from './sounds.js';

/**
 * trinity-community in the workbench (S4b, design entwicklung/design/trinity-community-s4b.html):
 * the connection, what the head, the overview and the Brain cards show (marks, E4), the page the frame shows (E1),
 * and which dialog is open (share, take, update). The engine is engine/lib/community.js; the AI does the same through
 * trinity_community.
 *
 * Updates are asked for when the workbench starts and then at most once an hour (or right after a take or a share).
 */
export const community = reactive({
  url: '', signedIn: false, person: null, checked: false,
  marks: { updates: [], taken: {}, shared: {} },
  path: '/',        // the page the frame opens ('/' = Start); the frame reports where it is (screens/Community.js)
  frameAt: 0,       // raised to reload the frame on the path (a link from outside)
  share: null,      // { kind, name }: the share dialog (components/CommunityShare.js)
  take: '',         // version id: the take dialog (components/CommunityTake.js)
  update: '',       // version id: the update dialog (the same component)
  signInAsk: false, // „Erst diese Workbench anmelden“ (components/CommunityShareButton.js)
  notes: 0,         // S8 (E9): new notes there since the list was last opened (the number at the tab)
  settings: '',     // the community's settings are open on this part ('' = closed; components/CommunitySettings.js)
});

const HOUR = 3600000;
let marksAt = 0, marksLoading = null;

export async function loadCommunity() {
  try { const r = await api.communityStatus(); Object.assign(community, { url: r.url || '', signedIn: !!r.signedIn, person: r.person || null }); }
  catch { /* no engine */ }
  community.checked = true;
  return community;
}

export function loadMarks(force = false) {
  if (marksLoading) return marksLoading;
  if (!force && marksAt && Date.now() - marksAt < HOUR) return Promise.resolve(community.marks);
  marksLoading = (async () => {
    if (!community.checked) await loadCommunity();
    if (!community.url) { community.marks = { updates: [], taken: {}, shared: {} }; return community.marks; }
    try {
      const r = await api.communityGet('marks');
      if (r && r.ok) community.marks = { updates: r.updates || [], taken: r.taken || {}, shared: r.shared || {} };
      marksAt = Date.now();
    } catch { /* stays as it was */ }
    return community.marks;
  })().finally(() => { marksLoading = null; });
  return marksLoading;
}

/** S8 (E9): the number of new notes, asked with the device key (S8c: only while the live connection is down). */
export async function loadNotes() {
  if (!community.url || !community.signedIn) { community.notes = 0; return 0; }
  try { const r = await api.communityGet('notes'); countNotes(r && r.ok ? r.unseen || 0 : 0); } catch { /* stays */ }
  return community.notes;
}

/**
 * A new number of unseen notes (a new message counts as one): more than before is „nachricht“ (core/sounds.js).
 * The first number after the start or a sign-in is not news.
 */
let notesKnown = false;
export function countNotes(n) {
  if (notesKnown && n > community.notes) play('nachricht');
  notesKnown = true;
  community.notes = n;
}

/**
 * S8c: the number at the tab as it changes. The engine keeps one live connection to the community with its key
 * (/api/community/notes/stream relays it); the frame tells its own numbers too (screens/Community.js). Only while
 * neither is live, the workbench asks every 30 seconds.
 */
let es = null, live = false;
function openLive() {
  if (es || typeof EventSource === 'undefined' || !community.url || !community.signedIn) return;
  es = new EventSource('/api/community/notes/stream');
  es.addEventListener('counts', e => { try { countNotes(JSON.parse(e.data).unseen || 0); } catch { /* keep */ } });
  es.addEventListener('state', e => { try { live = !!JSON.parse(e.data).live; } catch { live = false; } });
  es.onerror = () => { live = false; };   // EventSource comes back by itself; meanwhile the workbench asks
}
function closeLive() { if (es) { es.close(); es = null; } live = false; }
export const notesLive = () => live;

/** At the start of the workbench and then once an hour, only when a community is connected. */
let watching = false;
export function watchCommunity() {
  if (watching) return;
  watching = true;
  loadCommunity().then(() => { loadMarks(true); loadNotes(); openLive(); });
  watch(() => [community.url, community.signedIn], () => { closeLive(); openLive(); notesKnown = false; if (!community.signedIn) community.notes = 0; });
  setInterval(() => { if (community.url) loadMarks(true); }, HOUR).unref?.();
  setInterval(() => { if (community.url && community.signedIn && !live) loadNotes(); }, 30000).unref?.();
}

/** Opens the community under the head, on a page of its own (a path like /@mara/kasse/bon-pruefen). */
export function openCommunity(path = '') {
  community.settings = '';
  if (path) { community.path = path; community.frameAt++; }
  show('community');
}

/** The page of a version from its full address (marks and announce give the full one). */
export const pathOf = url => { try { return new URL(url).pathname; } catch { return '/'; } };

// where a kind of puzzle opens in the workbench (Brain tabs; task types in Einstellungen › Aufgaben)
export const TAB = { skills: 'skills', prompts: 'prompts', rules: 'rules', hooks: 'hooks', mcp: 'mcp', conventions: 'conventions', modules: 'modules', 'agent-roles': 'agents', 'task-types': 'tasks', widgets: 'overview' };

/** „Im Brain öffnen“: the puzzle in its tab. */
export function openPuzzle(kind, name) {
  const tab = TAB[kind] || 'overview';
  show('home');
  app.homeTab = tab;
  app.showItem = { tab, id: name };
}

export function openShare(kind, name) {
  if (!community.signedIn) { community.signInAsk = true; return; }
  community.share = { kind, name };
}
export const openTake = id => { community.take = id; };
export function takeFromFrame(message) {
  if (message.type !== 'take') return;
  const valid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
  if (Array.isArray(message.ids)) {
    const ids = [...new Set(message.ids.slice(0, 50).filter(valid))];
    if (ids.length) openTake({ ids, collection: valid(message.collection) ? message.collection : '' });
  } else if (valid(message.id)) openTake(message.id);
}
/** The page in the frame ended this workbench's session (Konto löschen, Sitzung beenden): the key here is forgotten too. */
export async function signedOutThere() { await api.community('signout').catch(() => {}); await loadCommunity(); }
export const openUpdate = id => { community.update = id; };

/** The update of a card or the overview: its kind/name key in marks. */
export const takenOf = (kind, name) => community.marks.taken[kind + '/' + name] || null;
export const sharedOf = (kind, name) => community.marks.shared[kind + '/' + name] || null;

/** An own puzzle and the community (the button at its head, the line under Herkunft): kept per kind/name. */
export const states = reactive({});
export async function loadState(kind, name) {
  if (!community.checked) await loadCommunity();
  if (!community.url) { delete states[kind + '/' + name]; return null; }
  try {
    const r = await api.communityGet('state', { kind, name });
    if (r && r.ok) states[kind + '/' + name] = r; else delete states[kind + '/' + name];
  } catch { /* stays */ }
  return states[kind + '/' + name] || null;
}
