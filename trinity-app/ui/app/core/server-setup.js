import { t } from './i18n.js';
import { reactive, computed } from 'vue';
import { api } from './api.js';
import { platform, inBrowser } from './platform.js';
import { chat, loadChat, setMini, send, usableConn, setChatContext, enterPlace } from './chat.js';
import { onServerPrefill } from './live.js';
import { app } from './store.js';

/**
 * Server einrichten (contract 1.64, design trinity-design/screens/anmeldung/server-einrichten.html, docs/server-einrichten.md):
 * the state of the server's steps for admins, shared by the overview (SettingsServerSetup.js), the guided flow
 * (ServerSetupFlow.js) and the number at the menu item (PlatformSettings.js). Same code in the workbench (trinity-internal)
 * and in the Internal in the browser.
 *
 * Decisions of the founder (2026-11-26): passwords and keys typed in the flow go into the server's vault (F1); the flow
 * shows only what is open (F2); it starts by itself for an admin while something is open, once per person (F3).
 */

// the steps the flow can set up, in its order; log is a hint on the last slide, run/auth/db live elsewhere
export const FLOW_STEPS = ['mail', 'backup', 'repo', 'address', 'turn', 'db'];
// what an „Einrichten“ in the overview opens; auth and log lead to their own pages
export const PAGE_OF = { auth: 'setup', log: 'log' };
// the Installer on the server (T-IB1K, screens/Installer.js) writes these into plattform.config.json and restarts the
// server; the sign-in too (only „open“ is a step there), it has no other page for it
export const INSTALLER_STEPS = ['address', 'db', 'auth'];
export const inInstaller = () => !!(app.server && app.server.bench === 'server');
export const flowSteps = () => (inInstaller() ? ['mail', 'backup', 'repo', 'address', 'auth', 'turn', 'db'] : FLOW_STEPS);
/** Where an „Einrichten“ of the overview leads: the page of the Internal, or (Installer, no such page) the flow. */
export const pageOf = id => (inInstaller() ? (id === 'log' ? '' : null) : PAGE_OF[id]) ?? null;

// ended: what the end of the Installer said ({ url }), the page then shows only that
export const sv = reactive({ loaded: false, busy: false, error: '', steps: [], seen: true, flow: { on: false, list: [], i: 0, auto: false, trinity: false, where: '' }, prefill: null, ended: null });

/** A count in one and many: the key itself, or <key>.one for exactly 1 („1 Person“, not „1 Personen“). */
export const count = (key, n) => t(Number(n) === 1 ? key + '.one' : key, { n });
export const stepOf = id => sv.steps.find(s => s.id === id) || null;
export const openSteps = () => sv.steps.filter(s => s.state !== 'ok');
// the number at the menu item: what is missing and what needs a look
export const openCount = computed(() => sv.steps.filter(s => s.state !== 'ok').length);
// what the flow goes through: the open steps it can set up (F2)
export const flowList = () => flowSteps().filter(id => { const s = stepOf(id); return s && s.state !== 'ok'; });

const isAdmin = () => !!(platform.url && platform.me && platform.me.role === 'admin');

export async function loadServerSetup() {
  if (!isAdmin()) { sv.steps = []; sv.loaded = false; return; }
  sv.busy = true;
  try {
    const r = await api.platformServerSetup();
    if (r.ok) Object.assign(sv, { steps: r.steps, seen: r.seen, error: '', loaded: true });
    else sv.error = r.error || 'server';
  } catch { sv.error = 'unreachable'; }
  sv.busy = false;
}

/** The guided flow: from the start slide, or straight at one step (the overview's „Einrichten“). */
export function openFlow(at = '', { auto = false } = {}) {
  const list = flowList();
  const n = at ? list.indexOf(at) : -1;
  // start 0, Modus 1, Prüfen 2, then the steps (Mit Trinity, design server-mit-trinity.html v2)
  sv.flow = { on: true, list: n < 0 && at ? [at, ...list] : list, i: at ? Math.max(0, n) + 3 : 0, auto, trinity: false, where: '' };
}

/** Closing it counts as seen: it does not start by itself again for this person (F3). */
export async function closeFlow() {
  sv.flow.on = false;
  reportWhere('');
  if (sv.flow.trinity) { sv.flow.trinity = false; setChatContext(null); pollStop(); if (inBrowser()) setMini(false); }
  if (!sv.seen) { sv.seen = true; try { await api.platformServerSetupSeen(); } catch { /* next time again */ } }
  await loadServerSetup();
}

// ── Mit Trinity (lib/server-assist.js, MCP tool trinity_server): the mini chat next to the slides ──
/**
 * Which slide is open, for her tool (prefill only fills the open one): the engine keeps it while the page lives. In the
 * Internal in the browser (1.65) the server runs her tool in the person's folder: the page reports there.
 */
export function reportWhere(step) {
  sv.flow.where = step;
  (inBrowser() ? api.platformServerSetupWhere(step) : api.serverSetupWhere(step)).catch(() => {});
}
/** Her proposal for the open slide: the flow fills the fields and marks them green; saving stays the person's (F1). */
const takePrefill = p => { sv.prefill = { step: p.step, fields: p.fields || {}, n: (sv.prefill ? sv.prefill.n : 0) + 1 }; };
onServerPrefill(takePrefill);
// the browser has no live events: while the flow runs with her, the page asks for her proposal (lib/server-assist.js)
let poll = null;
function pollStart() {
  if (poll || !inBrowser()) return;
  poll = setInterval(async () => {
    if (!sv.flow.on || !sv.flow.trinity) return pollStop();
    try { const r = await api.platformServerSetupPrefill(); if (r && r.ok && r.prefill && r.prefill.step) takePrefill(r.prefill); } catch { /* next time */ }
  }, 1500);
}
function pollStop() { if (poll) { clearInterval(poll); poll = null; } }
/** The KI there is for her: in the browser the Internal's (Trinity's rules, core/chat.js enterPlace), else the workbench's. */
export async function readyChat() {
  // the whole Internal (scope me), not a project the page „Trinity“ had open: a project's rules could narrow her
  if (inBrowser()) { if (!chat.place || chat.place.scope !== 'me') await enterPlace('me', t('ptr.conn')); }
  else if (!chat.ready) await loadChat();
}
/** What she is told with every question while the flow is open with her. */
function contextLine() {
  if (!sv.flow.on || !sv.flow.trinity) return '';
  const open = flowList().map(id => t('sv.step.' + id)).join(', ');
  return `[Server einrichten mit Trinity · offene Folie: ${sv.flow.where ? t('sv.step.' + sv.flow.where) + ' (' + sv.flow.where + ')' : '—'} · offen am Server: ${open || 'nichts'}. `
    + 'Werkzeug trinity_server: steps (Stand), guide (Skill und Regeln, zuerst lesen), prefill (füllt die Felder der offenen Folie vor, speichert nie), '
    + 'backup_check, mail_test, errors. Nie nach Passwörtern, Schlüsseln oder Tokens fragen: auf das Feld der Folie zeigen. Speichern klickt die Person.]';
}
/** „Mit Trinity“: the mini chat opens (bottom right, as always), knows the flow, and she starts when a connection is there. */
export async function withTrinity() {
  sv.flow.trinity = true;
  setChatContext(contextLine);
  await readyChat();
  pollStart();
  setMini(true);
  if (usableConn() && !chat.busy && !chat.cur.messages.length) send(t('sv.tri.start'));
}

/** F3: an admin opening trinity-internal gets the flow once while something can be set up. */
export async function autoStart() {
  if (!isAdmin()) return;
  await loadServerSetup();
  if (sv.loaded && !sv.seen && !sv.flow.on && flowList().length) openFlow('', { auto: true });
}
