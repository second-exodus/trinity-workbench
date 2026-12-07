import { reactive } from 'vue';
import { api } from './api.js';
import { app, show } from './store.js';

/**
 * What the Live button in the bar knows: the sessions on this machine, which of them are running,
 * and Einstellungen › Live (open: never | session | agent). Fetched once and again on every
 * 'history' event (core/live.js). When the setting asks for it, a new session or a new agent
 * switches the workbench to the Live screen — but never out of the setup or the explanation.
 */

export const LIVE_MS = 3 * 60 * 1000;   // a session counts as running while its last line is younger than this

export const verlauf = reactive({ sessions: [], on: true, open: 'never', tick: 0 });

const known = { ids: null, agents: {} };

export const isRunning = s => { void verlauf.tick; return !!s && !s.ended && Date.now() - Date.parse(s.to) < LIVE_MS; };
// the board (its consoles as one team) stands instead of its consoles' own sessions
export const running = () => { const b = verlauf.sessions.find(s => s.board && isRunning(s)); const skip = new Set(b ? b.members : []); return verlauf.sessions.filter(s => isRunning(s) && !skip.has(s.id) && (!s.board || s === b)); };

export async function refreshVerlauf() {
  try {
    const [list, cfg] = await Promise.all([api.verlauf(), api.verlaufConfig()]);
    verlauf.on = list.on; verlauf.open = cfg.open;
    const before = known.ids;
    verlauf.sessions = list.sessions || [];
    const fresh = verlauf.sessions.filter(s => before && !before.has(s.id) && isRunning(s));
    const grew = verlauf.sessions.filter(s => before && before.has(s.id) && (s.agents || 0) > (known.agents[s.id] || 0) && isRunning(s));
    known.ids = new Set(verlauf.sessions.map(s => s.id));
    for (const s of verlauf.sessions) known.agents[s.id] = s.agents || 0;
    const want = (verlauf.open === 'session' && fresh.length) || (verlauf.open === 'agent' && (grew.length || fresh.some(s => s.agents)));
    if (want && (app.screen === 'home' || app.screen === 'settings' || app.screen === 'live')) { app.liveTab = 'now'; show('live'); }
  } catch { /* the button just shows nothing */ }
}

setInterval(() => { verlauf.tick++; }, 30000);
