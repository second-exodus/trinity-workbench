import { reactive } from 'vue';
import { api } from './api.js';
import { load, store } from './storage.js';
import { I18n, t } from './i18n.js';
import { startScreen } from './start-rules.js';

/**
 * App state and the rules for moving between screens.
 *
 * Two separate flows — explanation (welcome, concept, bridge) and setup — plus the
 * workbench (home, settings). Every flow screen can be closed (✕ / Esc) and lands on home.
 *
 * Three remembered states drive the start (shown and editable under Einstellungen):
 *   - setup done          — project-wide, from the server
 *   - explanation seen     — per person; set when the explanation is left
 *   - interface shown      — per person; set when the tour was offered or watched
 * Opening rules (core/start-rules.js):
 *   1. The project already has Trinity (detection drin or neu) → straight into the workbench, also on a new computer
 *      and in a fresh clone: no welcome, no explanation, no setup.
 *   2. Not set up, explanation not seen → start with the welcome (a started setup → home with "fortsetzen").
 *   3. Interface not shown and the setup ran on this computer → once in the workbench, ask whether to show it.
 *   Everything stays reachable by hand: ?, the gear, the overview.
 */

export const FLOW = { welcome: 'explain', concept: 'explain', bridge: 'explain', setup: 'setup' };
export const CONCEPT_SLIDES = 11;   // screens/Concept.js SLIDES (SLIDE_COUNT there)
const TOUR_KEY = 'trinity-tour-asked-v1';
const EXPLAIN_KEY = 'trinity-explain-seen-v1';

export const app = reactive({
  server: null,
  invitation: null,   // an invitation link just opened: address and code for Connectoren
  detect: null,       // Setup v3: what the folder is (engine/lib/setup-detect.js), loaded at the start
  offline: false,
  screen: 'loading',
  conceptIndex: 0,
  slideDir: '12px',   // direction of the last slide change, for the short slide-in
  splash: true,       // the wordmark animation plays on every start (components/Splash.js)
  setupStarted: false,
  lookOpen: false,
  awake: false,       // Trinity erwacht after the first setup: 'scene' | 'handover' | false (components/TrinityAwake.js)
  tourOffer: false,   // her question about the tour, below the greeting in the chat
  coachOn: false,
  tourAsked: !!load(TOUR_KEY, false),         // "Oberfläche gezeigt"
  explainSeen: !!load(EXPLAIN_KEY, false),    // "Erklärung angesehen"
  settingsSection: 'intro',
  brainAgent: '',      // Brain › Agents opens this agent (back from its settings)
  brainLine: '',
  areaScreen: null,    // Registry je Bereich: { tab, area, mode: 'registry' | 'graph', focus } (components/AreaRegistry.js)       // … with this part of its Einstellungen unfolded (model, may, skills …)
  settingsAgent: '',   // Einstellungen › Agents opens this agent's settings (from Brain › Agents)
  settingsSkill: '',
  settingsSkillNew: false,
  settingsSkillOpen: false,  // Einstellungen › Skills opens straight on the page of settingsSkill ("Bearbeiten in den Einstellungen")   // Einstellungen › Skills opens with "Neuer Skill" (the + in the Skills tab)    // the skill Einstellungen › Skills opens with (set from the Skills tab)
  promptDraft: null,    // „Als Prompt speichern“ in the chat: { body } for Brain › Prompts (components/PromptsView.js)
  homeTab: 'overview',  // workbench sidebar: overview | tasks | skills | history
  verlaufAt: 0,         // when the AI last did something (a 'history' event, core/live.js)
  liveTab: 'now',       // the Live screen: now (running sessions) | all
  agentOpen: '',        // Brain › Agents opens straight on this agent ("öffnen" under a module's "Genutzt von")
  agentsTab: '',       // Brain › Agents opens on this tab ('pfc' from Einstellungen › PFC)
  agentRunOpen: '',    // '<agent>/<run>': Brain › Agents › Läufe opens this run on its Artifacts (the bell, Ergebnisse von Agents)
  settingsConvention: '',      // Einstellungen › Konventionen opens on this one ("Bearbeiten in den Einstellungen")
  settingsConventionNew: false, // Einstellungen › Konventionen opens with "Neue Konvention" (the + in the tab)
  settingsRule: '',            // Einstellungen › Regelwerke opens on this one ("Bearbeiten in den Einstellungen")
  settingsRuleNew: false,      // Einstellungen › Regelwerke opens with "Neues Regelwerk" (the + in the tab)
  settingsHook: '',            // Einstellungen › Hooks opens on this one ("Bearbeiten in den Einstellungen")
  settingsHookNew: false,      // Einstellungen › Hooks opens with "Neuer Hook" (the + in the tab)
  settingsMcp: '',             // Einstellungen › MCP-Server opens on this one ("Bearbeiten in den Einstellungen")
  settingsMcpNew: false,       // Einstellungen › MCP-Server opens with "Neuer MCP-Server" (the + in the tab)
  overviewOpen: '',            // Übersicht opens the Detail-Seite of this block ("Seite öffnen" in the welcome)
  pageAiWish: null,            // a new page from „Mit Trinity bauen“ (NavOwn.js): { id, wish } — the page opens the AI modal with it (PageView.js)
  pageEdit: '',                // an own page (page:<scope>:<id>) opens right in "Anpassen" (sidebar ⋯ › Anpassen, components/NavOwn.js)
  pagesOpen: '',               // Einstellungen › Eigene Seiten opens with this page or folder unfolded
  showItem: null,              // { tab, id }: the AI asked to show this (trinity_show); the tab's view opens it (live.js onShow)
  from: null,                  // where a sub-page was opened from: { name, to: { screen, homeTab, settingsSection } } (openFrom, components/BackLink.js)
});

/**
 * Back to the origin (design standard B): a sub-page that can be reached from several places goes back to the
 * page it was opened from. The opener calls openFrom(its own name, where to go); BackLink then shows „‹ name“
 * and leads back there. Without an origin BackLink shows the parent's name. A pick in the navigation forgets it.
 *   openFrom(t('home.nav.overview'), { homeTab: 'rules' })            // then open the rule in that view
 */
export const here = () => ({ screen: app.screen, homeTab: app.homeTab, settingsSection: app.settingsSection });
export function openFrom(name, to = {}) {
  app.from = { name, to: here() };
  if (to.settingsSection) app.settingsSection = to.settingsSection;
  if (to.homeTab) app.homeTab = to.homeTab;
  if (to.screen && to.screen !== app.screen) show(to.screen);
}
/** Back to where the sub-page was opened from; false when there is no origin (or it is this very page). */
export function goFrom() {
  const f = app.from;
  if (!f || isHere(f.to)) return false;
  app.from = null;
  if (f.to.settingsSection) app.settingsSection = f.to.settingsSection;
  if (f.to.homeTab) app.homeTab = f.to.homeTab;
  if (f.to.screen !== app.screen) show(f.to.screen);
  return true;
}
export const isHere = to => !!to && to.screen === app.screen && (to.screen === 'settings' ? to.settingsSection === app.settingsSection : to.screen === 'home' ? to.homeTab === app.homeTab : true);

/** The two personal states, settable from Einstellungen › Einführung & Setup. */
export function setExplainSeen(v) { app.explainSeen = !!v; store(EXPLAIN_KEY, !!v); }
export function setTourSeen(v) { app.tourAsked = !!v; store(TOUR_KEY, !!v); }

export function openSettings(section = 'intro', { agent = '' } = {}) {
  app.lookOpen = false;
  // the Installer has only Trinity's connections, the look and the languages (screens/Settings.js)
  if (app.server?.bench === 'server' && !['ai', 'look', 'languages'].includes(section)) section = 'ai';
  app.settingsSection = section;
  app.settingsAgent = agent;
  show('settings');
}

/** Brain → Einstellungen: Zurück leads back to this Brain page and names it (BackLink, design standard B). */
export function openSettingsFrom(name, section, opts) { app.from = { name, to: here() }; openSettings(section, opts); }

// Setup v3: the detection (app.detect, engine/lib/setup-detect.js) knows; without it the old ledger answer
export const isSetUp = () => (app.detect ? ['drin', 'neu'].includes(app.detect.state) : !!app.server?.progress?.complete);

/**
 * The assistant this project works with: the setup choice, else the saved or detected one.
 * null = unknown (before setup, nothing detected).
 */
export const assistantId = () => (app.setupStarted || app.server?.detectedAssistant ? setup.assistant : null);
/** Where each assistant keeps what Trinity puts into the project (see apply-workspaces.js). */
export const ASSISTANT_DIR = { 'claude-code': '.claude', cursor: '.cursor', copilot: '.github', windsurf: '.windsurfrules', openclaw: '.agents', generic: 'ai-assistant' };
export const projectName = () => setup.name.trim() || app.server?.config?.projectName || app.server?.defaultProjectName || t('name.fallback');

export async function refresh() {
  try {
    app.server = await api.state(I18n.state.lang);
    I18n.state.work = app.server?.config?.language || '';
    app.offline = false;
  } catch {
    app.offline = true;
  }
}

export function show(name) {
  // Leaving the explanation counts as having seen it (Fertig, Überspringen or ✕).
  if (FLOW[app.screen] === 'explain' && FLOW[name] !== 'explain') setExplainSeen(true);
  if (name !== 'home') app.coachOn = false;
  if (name === 'setup') app.setupStarted = true;
  // the Installer (a bench, screens/Installer.js) has no workbench home: its page is the flow „Server einrichten“
  if (name === 'home' && app.server?.bench === 'server') name = 'installer';
  // from outside the explanation starts at slide 1; inside it the place stays (the ? in the bar)
  if (name === 'concept' && app.screen !== 'concept') app.conceptIndex = 0;
  app.screen = name;
}

/** The opening rules (see the top of this file). */
export function openApp() {
  app.coachOn = false;
  app.lookOpen = false;
  app.setupStarted = !!app.server?.progress?.started;
  // the Installer (T-IB1K): straight into „Server einrichten“, never the project setup or the explanation
  if (app.server?.bench === 'server') return show('installer');
  // Setup v3: a project that already has Trinity (drin, neu) opens the workbench; the rest in core/start-rules.js
  // never set = null; false only when the person took the tick away under Einstellungen › Einführung & Setup
  const s = startScreen({ state: app.detect?.state || '', setUp: isSetUp(), explainSeen: app.explainSeen, setupStarted: app.setupStarted, ranHere: !!app.server?.progress?.here, explainAgain: load(EXPLAIN_KEY, null) === false, tourAgain: load(TOUR_KEY, null) === false });
  show(s.screen);
  if (s.tour) askTourOnce();
}

/** Explanation: one slide back or forward; past the ends it leaves to welcome / bridge. */
export function conceptGo(step) {
  const n = app.conceptIndex + step;
  if (n < 0) return show('welcome');
  if (n >= CONCEPT_SLIDES) return show('bridge');
  app.slideDir = step > 0 ? '18px' : '-18px';
  app.conceptIndex = n;
}

export function closeFlow() {
  app.lookOpen = false;
  show('home');
}

/** Once, after the first setup: Trinity wakes up and lands in the chat, where she asks about the tour; offering counts as "shown". */
export function askTourOnce() {
  if (app.tourAsked || !isSetUp()) return;
  setTourSeen(true);
  app.tourOffer = true;
  app.awake = 'scene';
}

export function startCoach() {
  if (!isSetUp()) { show('concept'); return; }
  app.tourOffer = false;
  app.lookOpen = false;
  setTourSeen(true);
  if (app.screen !== 'home') show('home');
  app.coachOn = true;
}

// ── setup ────────────────────────────────────────────────────────────────────

export const setup = reactive({
  step: 0,
  name: '',
  desc: '',
  assistant: 'claude-code',
  assistantKnown: true,
  askAssistant: false,   // "Ändern" on the name step shows the assistant step anyway
  hostDir: '.',          // where the project is: '.' = Trinity spread over it, '..' = Trinity in its own folder inside it
  whereSet: true,        // already answered once (trinity.config.json) — then it is not asked again
  platform: '',
  catalog: { status: 'idle', list: [], error: null },  // idle | loading | ok | fail
  // the community's catalogue (same format, own address: engine/lib/registry-source.js)
  community: '', commCat: { status: 'idle', error: null },
  selected: {},
  query: '',
  filter: 'all',
  login: 'no',
  appUrl: '', appUser: '', appPass: '',
  run: { active: false, items: [], error: null, done: false, log: '' },
});

/** Prefill from what the project already knows. */
export function initSetup() {
  const s = app.server;
  setup.name = s.config?.projectName || s.defaultProjectName || '';
  setup.desc = s.config?.projectDescription || '';
  setup.assistant = s.detectedAssistant || 'claude-code';
  setup.assistantKnown = !!s.detectedAssistant;
  setup.platform = s.platform || '';
  setup.community = s.community || '';
  setup.hostDir = s.where?.hostDir || '.';
  setup.whereSet = !s.where || !!s.where.set;
  setup.selected = Object.fromEntries((s.areas || []).map(id => [id, true]));
}

/** A catalogue id like "testing/e2e" belongs to the theme "testing". */
export function areaView(d) {
  const [themePart, namePart] = (d.displayName || d.id).split(' — ');
  const theme = d.id.includes('/') ? d.id.split('/')[0] : 'other';
  return { ...d, theme, themeName: namePart ? themePart : theme.charAt(0).toUpperCase() + theme.slice(1), name: namePart || themePart };
}

export const areas = () => setup.catalog.list.map(areaView);
export const chosen = () => areas().filter(a => setup.selected[a.id]);
export const skillCount = () => chosen().reduce((n, a) => n + (a.skills || 0), 0);
export const testingChosen = () => chosen().some(a => a.theme === 'testing');

/** Ask only what is needed: the assistant only when unclear, the test login only for testing. */
export function steps() {
  const st = ['name'];
  if (!setup.assistantKnown || setup.askAssistant) st.push('assistant');
  st.push('connect', 'areas');
  if (testingChosen()) st.push('login');
  st.push('sum');
  return st;
}

export const setupKey = () => steps()[Math.min(setup.step, steps().length - 1)];

export function canSetupNext() {
  const key = setupKey();
  // name and one sentence: the AI reads the sentence with every task
  if (key === 'name') return !!setup.name.trim() && !!setup.desc.trim();
  // without the platform the setup still goes on: no areas to pick, they come later
  if (key === 'areas') return chosen().length > 0 || setup.catalog.status !== 'ok' || areas().length === 0;
  if (key === 'connect') return setup.catalog.status !== 'loading';
  return true;
}

export function setupMove(step) {
  app.slideDir = step > 0 ? '18px' : '-18px';
  setup.step = Math.max(0, Math.min(setup.step + step, steps().length - 1));
}

/** Next, or on the summary: run the setup; on success go home and ask once about the tour. */
export async function setupNext() {
  if (setupKey() !== 'sum') return setupMove(1);
  const ok = await runSetup();
  if (ok) {
    setup.step = 0;
    resetRun();
    show('home');
    askTourOnce();
  }
}

export function resetRun() {
  setup.run = { active: false, items: [], error: null, done: false, log: '' };
}

export function recommended() {
  if (!app.server?.playwright) return [];
  return areas().filter(a => a.theme === 'testing' && !a.extends);
}

export async function loadCatalogue({ repo = null, refresh = false, kind = 'internal' } = {}) {
  if (kind === 'community') {
    setup.commCat.status = 'loading'; setup.commCat.error = null;
    try { const r = await api.catalogue({ repo, refresh, kind }); setup.commCat.status = r.ok ? 'ok' : 'fail'; setup.commCat.error = r.ok ? null : r.error || null; }
    catch (e) { setup.commCat.status = 'fail'; setup.commCat.error = { cause: e.message }; }
    return;
  }
  setup.catalog.status = 'loading';
  setup.catalog.error = null;
  try {
    const r = await api.catalogue({ repo, refresh, kind });
    if (r.ok) {
      setup.catalog.list = r.disciplines;
      setup.catalog.status = 'ok';
      const ids = new Set(r.disciplines.map(d => d.id));
      for (const id of Object.keys(setup.selected)) if (!ids.has(id)) delete setup.selected[id];
      if (!Object.keys(setup.selected).length) for (const a of recommended()) setup.selected[a.id] = true;
    } else {
      setup.catalog.status = 'fail';
      setup.catalog.error = r.error || null;
    }
  } catch (e) {
    setup.catalog.status = 'fail';
    setup.catalog.error = { cause: e.message };
  }
}

export async function useKey(value) {
  await api.token(value);
  return loadCatalogue({ refresh: true });
}

/** The orchestrator has ten steps; the person sees four plain items. */
function group(id) {
  if (/^(config|init|rulebook)$/.test(id)) return 'folders';
  if (/^(select|resolve|apply|sync)\b/.test(id)) return 'skills';
  if (id === 'register') return 'register';
  return null;
}

export async function runSetup() {
  const withRegister = !!app.server?.config?.dashboardUrl;
  const items = [
    { id: 'folders', key: 'setup.run.1', status: 'pending' },
    { id: 'skills', key: 'setup.run.2', status: 'pending' },
    ...(withRegister ? [{ id: 'register', key: 'setup.run.3', status: 'pending' }] : []),
    { id: 'settings', key: 'setup.run.4', status: 'pending' },
  ];
  setup.run = { active: true, items, error: null, done: false, log: '' };
  const item = id => setup.run.items.find(i => i.id === id);
  const reachUpTo = id => {
    for (const i of setup.run.items) {
      if (i.id === id) break;
      if (i.status !== 'error') i.status = 'ok';
    }
  };

  // Test login: only into the local .env, never anywhere else.
  if (testingChosen() && setup.login === 'yes') {
    const fields = (await api.envFields().catch(() => ({ fields: [] }))).fields || [];
    const pick = (re, fallback) => fields.map(f => f.name).find(n => re.test(n)) || fallback;
    const values = {};
    if (setup.appUrl) values[pick(/URL/i, 'BASE_URL')] = setup.appUrl;
    if (setup.appUser) values[pick(/USER/i, 'TEST_USER')] = setup.appUser;
    if (setup.appPass) values[pick(/PASS/i, 'TEST_PASSWORD')] = setup.appPass;
    if (Object.keys(values).length) await api.envWrite(values).catch(() => {});
    setup.appPass = '';
  }

  let ok = false;
  await api.setup({
    projectName: setup.name.trim() || app.server.defaultProjectName,
    projectDescription: setup.desc.trim(),
    ...(setup.whereSet ? {} : { hostDir: setup.hostDir }),
    aiAssistant: setup.assistant,
    areas: chosen().map(a => a.id),
    language: I18n.state.lang,
  }, (event, data) => {
    if (event === 'log') setup.run.log += data.chunk;
    if (event === 'step') {
      const g = group(data.id);
      if (!g || !item(g)) return;
      reachUpTo(g);
      if (data.status === 'running' && item(g).status !== 'error') item(g).status = 'running';
      if (data.status === 'error') { item(g).status = 'error'; setup.run.error = data.error || { cause: data.label }; }
    }
    if (event === 'done') {
      ok = !!data.ok;
      if (ok) {
        for (const i of setup.run.items) i.status = 'ok';
      } else if (!setup.run.error) {
        setup.run.error = { cause: data.fatal || t('setup.run.error') };
      }
    }
  });

  setup.run.active = false;
  setup.run.done = ok;
  await refresh();
  return ok;
}
