import { reactive } from 'vue';
import { api } from './api.js';
import { I18n, t as tr } from './i18n.js';
import { load, store } from './storage.js';
import { app, setup, refresh, show, askTourOnce, setExplainSeen } from './store.js';
import { platformOn } from './platform.js';
import { voiceStore, loadVoice, saveVoice } from './voice-cloud.js';

/**
 * Setup v3: the state and the ways (design entwicklung/design/setup-v3.html, flow setup-ablauf.html,
 * plan setup-v3-bauplan.html). screens/Setup.js shows it, components/FlowFooter.js moves it.
 *
 *   1 Erkennen     the server's detection (engine/lib/setup-detect.js) decides the way
 *   2 Einrichten   mode manual or with AI; manual = file rules, AI = the live analysis
 *   3 Abschließen  connections, areas, packages from trinity-internal and the community, standards, her voice,
 *                  summary
 *
 * Every step is a key; steps() lists the keys of the current way. The answers are kept in the browser while
 * the setup is open (a half-done setup continues where it stopped).
 */

const KEEP = 'trinity-setup3-v1';

export const s3 = reactive({
  intro: true,
  introOn: false,        // the intro is on screen (Setup.js): the footer leaves Next out, it would move the steps behind it
  detect: null,
  step: 0,
  mode: 'man',
  force: '',             // „Anderen Weg wählen“: existing | new | join
  aboveHint: false,
  detectBusy: false, detectError: false,   // the detection is loading / did not answer (the first slide says so)
  picked: '',            // the card chosen on the first slide (the main button does what it says)
  choice: '',            // the answer on the first slide when it asks (halb, oben, unklar)
  hostDir: '',           // unklar: the project root chosen ('..' / '../..')
  alts: false,
  name: '', desc: '', long: '',
  ai: null, conns: {}, analyst: '', voice: false, scope: 'names', adding: '',
  // the voice setup's autopilot (Setup.js): after one „Darf ich?“ Trinity goes through the steps herself
  auto: false,
  work: { running: false, lines: [], counts: null, error: null, done: false },
  analysis: null,
  scan: null, map: null, loose: [], ignore: {}, editing: '',
  areaList: null, hints: {}, areas: {}, q: '',
  offers: { internal: null, community: null }, pick: {},
  // Firma fragen (engine/lib/setup-company.js): the company's answer for a folder that is not set up, the project chosen
  firma: null, firmaPick: '',
  // „Passt zu deinen Bereichen“ (engine/lib/setup-puzzles.js): what fits, and what the person ticked (id → true)
  puzzles: null, puzPick: {},
  basis: null, way: {}, suites: {}, suitePick: {},
  bestandTake: {}, bestandPicks: {},   // the Bestandsaufnahme on the slide Baseline (lib/stocktake.js): ticked findings, decided differences
  kern: null, kernPick: {},   // trinity-core (engine/lib/core.js): the list and what the person switched
  pr: null, prPick: {},       // Puzzle-Regeln (engine/lib/puzzle-rules.js): the list and what the person chose
  workLang: '',               // the work language chosen under „Mehr“ on that slide ('' = the app language)
  // Setup-Vorlage (engine/lib/setup-template.js): mode 'tpl'; the templates on trinity-internal, the one loaded
  // ({ token, from, item, answers, summary }), and the steps its answers filled
  tpl: { list: null, loaded: null, busy: false, error: '', pre: [] },
  git: true, team: true,
  me: { name: '', email: '', role: '' },
  // „Trinity eine Stimme geben“ (design trinity-design screens/setup/stimme-und-toene.html): browser | openai |
  // elevenlabs, the ElevenLabs voice (id, the account's name for an own one) and take; saved on „Weiter“ into the
  // person's voice (~/.trinity/voice.json), never into the project. way '' = not looked at in this setup yet
  stimme: { way: '', voice: '', name: '', model: '', busy: false, error: '' },
  // kind: setup | update | join | repair (the finished slide says what happened); total: the dots of the way that ran
  run: { active: false, items: [], error: null, done: false, log: '', kind: '', total: 0 },
  busy: false,
});

// ── the ways ──

/** The way the detection gives, without one chosen by hand. */
export function naturalWay() {
  const st = s3.detect?.state;
  if (!st) return 'choose';
  if (st === 'drin') return 'done';
  if (st === 'neu') return 'join';
  if (st === 'alt') return 'update';
  if (st === 'kaputt') return 'repair';
  if (['unklar', 'halb', 'oben'].includes(st) && !s3.choice) return 'choose';
  return st === 'leer' ? 'new' : 'existing';
}
/** existing | new | join | update | repair | choose | done */
export const way = () => s3.force || naturalWay();

/** The cards of the first slide when it asks: [value, text key]. */
export function choiceList() {
  const st = s3.detect?.state;
  if (st === 'halb') return [['resume', 's3.choice.resume'], ['again', 's3.choice.again']];
  if (st === 'oben') return [['open-above', 's3.choice.above'], ['here', 's3.choice.here']];
  if (st === 'unklar') return [['root-up', 's3.choice.rootUp'], ['here', 's3.choice.rootHere']];
  // the company has this project, or projects to choose from: fetch it, or set up as before
  if (firmaWay()) return [['holen', 's3.firma.take'], ['new', s3.firma.way === 'pull' ? 's3.firma.again' : 's3.firma.new']];
  return [];
}

/** pull · clone when the company can give this folder its project (and the detection asks the company), else ''. */
export const firmaWay = () => (['leer', 'nurki', 'bestehend'].includes(s3.detect?.state) && ['pull', 'clone'].includes(s3.firma?.way) ? s3.firma.way : '');

// trinity-community is not open yet: true brings back its setup step and its connection (the head always names it)
export const COMMUNITY = false;

/** The project folder is a git repository's root already: the step „Git-Repository anlegen“ has nothing to do. */
export const ownGit = () => !!s3.detect?.facts?.git && s3.detect?.facts?.gitTop === '.';

export function steps() {
  const ki = s3.mode === 'ki';
  // what the catalogues offer: a step only when there is something to show (the connection is made before it)
  const offers = [...(setup.catalog.status === 'ok' || s3.offers.internal?.connected || platformOn() ? ['internal'] : []), ...(COMMUNITY ? ['community'] : [])];
  // Aus Vorlage: one step more after the mode (choose the template); after it the manual way, every step prefilled
  const tpl = s3.mode === 'tpl' ? ['vorlage'] : [];
  switch (way()) {
    case 'choose': case 'done': return ['detect'];
    case 'join': return ['detect', 'overview', 'me', 'stimme', 'mine'];
    case 'update': return ['detect', 'update'];
    case 'repair': return ['detect', 'repair'];
    case 'new': return ['detect', 'mode', ...tpl, ...(ki ? ['kiconf'] : []), 'project', ...(ki ? ['work'] : []), ...(ownGit() ? [] : ['git']), 'connect', 'areas', ...offers, 'explain', 'pack', 'kern', 'rules', 'stimme', 'sum'];
    default: return ['detect', 'mode', ...tpl, ...(ki ? ['kiconf', 'scope', 'work'] : ['folder']), 'project', 'explain', 'link', 'connect', 'areas', ...offers, 'basis', 'kern', 'rules', 'stimme', 'sum'];
  }
}
export const stepKey = () => steps()[Math.min(s3.step, steps().length - 1)];

/** In voice mode every step after the KI-Konfiguration is a spoken one. */
export const voiceOn = () => s3.voice && s3.mode === 'ki' && steps().indexOf('kiconf') >= 0 && s3.step > steps().indexOf('kiconf') && !s3.run.active && !s3.run.items.length;

// ── start ──

export async function loadDetect(fresh = false) {
  s3.detectBusy = true;
  try { s3.detect = await api.setupDetect(fresh); app.detect = s3.detect; s3.detectError = false; } catch { s3.detect = null; s3.detectError = true; }
  s3.detectBusy = false;
  loadFirma();
  return s3.detect;
}
/** Firma fragen: only for a folder that is not set up; a clone of a company project gets „holen“ chosen already. */
export async function loadFirma() {
  if (!['leer', 'nurki', 'bestehend'].includes(s3.detect?.state)) { s3.firma = null; return; }
  const r = await api.setupFirma().catch(() => null);
  s3.firma = r && r.ok ? r : null;
  if (s3.firma?.way === 'pull' && !s3.picked) choose('holen');
}
function fromDetect() {
  const d = s3.detect;
  s3.name = s3.name || app.server?.config?.projectName || d?.hostName || '';
  s3.desc = s3.desc || app.server?.config?.projectDescription || '';
  s3.me = { name: d?.facts?.name || '', email: d?.facts?.email || '', role: '' };
  if (d?.state === 'halb') restore();
}

/** Opening the setup: the intro, the detection, and what the project already says. */
export async function openSetup() {
  s3.intro = true;
  s3.step = 0;
  s3.choice = '';
  s3.picked = '';
  s3.force = '';
  s3.auto = false;
  s3.aboveHint = false;
  s3.alts = false;
  s3.stimme.way = '';
  resetRun();
  await loadDetect();
  fromDetect();
  if (startVoice) await voiceStart();
}

// ── started by Trinity's voice from the chat (voice-tools start_setup): straight to her „Darf ich?“ ──
let startVoice = false;
/** Open the setup by voice with the autopilot: KI mode, her voice, on the permission step. Nothing changes before „ja“. */
export function startVoiceSetup() { startVoice = true; if (app.screen === 'setup') openSetup(); else show('setup'); }
async function voiceStart() {
  startVoice = false;
  s3.intro = false;
  if (way() === 'done') s3.force = 'existing';
  s3.mode = 'ki';
  s3.voice = true;
  await loadAi();
  const at = steps().indexOf('scope');
  // without a ready connection for the analysis (or on a way without the scope step) she waits on the KI step
  s3.step = s3.analyst && at > 0 ? at : Math.max(0, steps().indexOf('kiconf'));
  enter(stepKey());
}

function keep() {
  store(KEEP, { tpl: { list: null, loaded: s3.tpl.loaded, busy: false, error: '', pre: s3.tpl.pre }, mode: s3.mode, step: s3.step, name: s3.name, desc: s3.desc, long: s3.long, areas: s3.areas, way: s3.way, suitePick: s3.suitePick, kernPick: s3.kernPick, prPick: s3.prPick, workLang: s3.workLang, pick: s3.pick, map: s3.map, ignore: s3.ignore, git: s3.git, analyst: s3.analyst, voice: s3.voice, scope: s3.scope });
}
let saved = null;
function restore() { saved = load(KEEP, null); }
/** A card on the first slide: it only chooses (the way and the dots follow), the main button goes. „Open above“ is a hint. */
export function choose(c) {
  s3.picked = c;
  s3.alts = false;
  s3.aboveHint = c === 'open-above';
  s3.choice = c === 'open-above' ? '' : c;
}
/** The main button on a chosen card. halb: continue with the kept answers, or start again (the folders that are there stay). True: it moved. */
function commitChoice() {
  const c = s3.choice;
  if (c === 'holen') { holen(); return true; }
  if (c === 'new') return false;
  if (c === 'again') { saved = null; store(KEEP, null); }
  if (c === 'resume' && saved) {
    Object.assign(s3, { ...saved, step: 0 });
    app.slideDir = '18px';
    s3.step = Math.min(saved.step || 1, steps().length - 1);
    return true;
  }
  s3.hostDir = c === 'root-up' ? (s3.detect?.facts?.gitTop ? relUp(s3.detect.facts.gitTop) : '..') : '';
  return false;
}
// "../.." for a git top two levels up, from the project folder's point of view ('..' already = the project)
function relUp(top) { const n = top.split('/').filter(x => x === '..').length; return ['..', ...Array(n).fill('..')].join('/'); }

/** „Setup noch einmal durchlaufen“ on a set-up project: straight on. */
export function forceWay(w) { s3.force = w; s3.alts = false; move(1); }
/** „Anderen Weg wählen“: a card only chooses (again: back to the way the detection gave), the main button goes. */
export const pickWay = w => { s3.force = s3.force === w ? '' : w; };

// ── moving ──

export function move(n) {
  app.slideDir = n > 0 ? '18px' : '-18px';
  s3.step = Math.max(0, Math.min(s3.step + n, steps().length - 1));
  s3.editing = '';
  keep();
  enter(stepKey());
}

export function canNext() {
  const k = stepKey();
  if (k === 'detect' && s3.detectBusy && !s3.detect) return false;
  if (k === 'detect' && s3.choice === 'holen' && firmaWay() === 'clone' && !s3.firmaPick) return false;
  if (k === 'project') return !!s3.name.trim() && !!s3.desc.trim();
  if (k === 'kiconf') return !!s3.analyst && !!s3.conns[s3.analyst];
  if (k === 'vorlage') return !!s3.tpl.loaded && !s3.tpl.busy;
  if (k === 'me') return !!(s3.me.name.trim() || s3.me.email.trim());
  if (k === 'stimme') return stimmeReady() && !s3.stimme.busy;
  if (way() === 'choose' && ['unklar', 'halb', 'oben'].includes(s3.detect?.state)) return false;
  return !s3.busy && !s3.run.active;
}

/** Next: the last step runs the setup (or joins, updates, repairs). */
export async function next() {
  if (stepKey() === 'detect' && s3.detectError && !s3.detect) { await loadDetect(true); if (s3.detect) fromDetect(); return; }
  if (stepKey() === 'detect' && s3.choice && commitChoice()) return;
  const w = way(), k = stepKey(), last = s3.step === steps().length - 1;
  if (w === 'done') { finish(); return; }
  if (w === 'repair' && last) { await repairRun(); return; }
  if (w === 'update' && last) { await runSetup({ update: true }); return; }
  if (w === 'join' && last) { await join(); return; }
  if (k === 'sum') { await runSetup(); return; }
  // her voice is saved on „Weiter“; passed by voice (the autopilot) it stays as it is
  if (k === 'stimme' && !voiceOn() && !(await saveStimme())) return;
  move(1);
}
export const back = () => move(-1);
/** „Später“ in the footer: her voice stays as it is; other skippable steps go on as „Weiter“ does. */
export function later() {
  if (stepKey() !== 'stimme') return next();
  s3.stimme.error = '';
  move(1);
}

function finish() {
  setExplainSeen(true);
  show('home');
  askTourOnce();
}

// ── what each step needs when it is entered ──

export async function enter(k) {
  if (k === 'vorlage' && !s3.tpl.list) await loadTemplates();
  if (k === 'kiconf' && !s3.ai) await loadAi();
  if (k === 'work' && !s3.work.running && !s3.work.done) startWork();
  if (k === 'folder' && !s3.scan) await loadScan();
  if (k === 'link') { if (s3.mode === 'ki' && s3.work.done) await loadAnalysisMap(); else if (!s3.map) await loadScan(); }
  if (k === 'project' && s3.mode === 'ki' && s3.analysis?.desc) prefillDesc();
  if (k === 'areas' && !s3.areaList) await loadAreas();
  if (k === 'internal' || k === 'community') await loadOffers(k === 'internal' ? 'internal' : 'community');
  if (k === 'internal') await loadPuzzles();
  if (k === 'basis' || k === 'pack') await loadBasis(k === 'pack');
  if (k === 'kern' || k === 'sum') await loadKern();
  if (k === 'rules') await loadRules();
  if (k === 'stimme') await enterStimme();
}

// ── Trinity eine Stimme geben ──

/** The step starts with what the person has; with nothing chosen yet: ElevenLabs, Natasha A (F4 of the design). */
async function enterStimme() {
  if (!voiceStore.ready || voiceStore.error) await loadVoice();
  if (s3.stimme.way) return;
  const sp = voiceStore.settings.speak || {}, mine = (voiceStore.own || {}).speak || {};
  const way = !mine.via ? 'elevenlabs' : sp.via === 'browser' ? 'browser' : sp.via === 'elevenlabs' ? 'elevenlabs' : 'openai';
  Object.assign(s3.stimme, { way, voice: sp.elVoice || '', name: sp.elName || '', model: sp.elModel || '', error: '' });
}
/** „Weiter“ is possible: the browser always; OpenAI with a connection that can speak; ElevenLabs with a key and a voice. */
export function stimmeReady() {
  const w = s3.stimme.way;
  if (w === 'browser') return true;
  if (w === 'openai') return (voiceStore.audio || []).length > 0;
  if (w === 'elevenlabs') return !!(voiceStore.eleven && voiceStore.eleven.set) && !!s3.stimme.voice;
  return false;
}
async function saveStimme() {
  const st = s3.stimme, cur = voiceStore.settings, audio = voiceStore.audio || [];
  const speak = st.way === 'browser' ? { via: 'browser' }
    : st.way === 'openai' ? { via: audio.includes(cur.speak.via) ? cur.speak.via : audio[0] }
    : { via: 'elevenlabs', elVoice: st.voice, elName: st.name || '', elModel: st.model };
  st.busy = true; st.error = '';
  const r = await saveVoice({ ...cur, speak: { ...cur.speak, ...speak } }).catch(() => ({ ok: false, error: 'net' }));
  st.busy = false;
  if (!r.ok) st.error = r.error || 'other';
  return !!r.ok;
}

/** trinity-core: the parts a fresh setup starts with, with what the person switched on the slide. */
export async function loadKern() {
  // the assistant chosen in this setup decides whether Copilot starts on (lib/core.js copilotFound)
  const r = await api.kern({ draft: true, choices: s3.kernPick, assistant: setup.assistant || '' }).catch(() => null);
  if (r && r.groups) s3.kern = r;
}
/** Puzzle-Regeln: the list with Trinity's proposals; the slide's choices stay in s3.prPick until the setup run. */
export async function loadRules() {
  const r = await api.setupPuzzleRules().catch(() => null);
  if (r && r.rules) { s3.pr = r; for (const x of r.rules) if (!x.fixed && s3.prPick[x.id] === undefined) s3.prPick[x.id] = x.value; }
}
/** A row on the slide: all its parts on or off. */
export async function kernRow(row, on) {
  for (const p of row.parts) if (!p.fixed) s3.kernPick[p.key] = on;
  await loadKern();
}

// ── Setup-Vorlage ──

/** The templates on trinity-internal (empty without a connection). */
export async function loadTemplates() {
  const r = await api.setupVorlagen().catch(() => null);
  s3.tpl.list = r || { connected: false, items: [] };
}
/** One template, from trinity-internal (id) or a file the person picked; its answers fill the steps after it. */
export async function chooseTemplate({ id = '', file = null } = {}) {
  s3.tpl.busy = true; s3.tpl.error = '';
  try {
    let r;
    if (file) {
      const buf = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      r = await api.setupVorlageFile(btoa(bin));
    } else r = await api.setupVorlage(id);
    if (!r || !r.ok) { s3.tpl.error = (r && r.error) || 'server'; return; }
    s3.tpl.loaded = { token: r.token, from: r.from, item: r.item, answers: r.answers, summary: r.summary };
    applyTemplate(r.answers || {});
    keep();
  } catch { s3.tpl.error = 'server'; } finally { s3.tpl.busy = false; }
}
/** The answers into the steps: areas, folders, standards, trinity-core, Puzzle-Regeln, work language; each stays changeable. */
function applyTemplate(a) {
  // only what the template really holds fills a step (an empty list is no answer: the step works as without template)
  const pre = [];
  const some = o => !!o && Object.keys(o).length > 0;
  if (Array.isArray(a.projectAreas) && a.projectAreas.length) { s3.areas = Object.fromEntries(a.projectAreas.map(id => [id, true])); pre.push('areas'); }
  if (a.map && some(a.map.puzzles)) { s3.map = a.map; pre.push('link', 'folder'); }
  if (some(a.basis)) {
    s3.way = {}; s3.suitePick = {};
    for (const [id, w] of Object.entries(a.basis)) {
      const m = /^suite:(.+)$/.exec(String(w));
      if (m) { s3.way[id] = 'suite'; s3.suitePick[id] = m[1]; } else s3.way[id] = w;
    }
    pre.push('basis', 'pack');
  }
  if (some(a.kern)) { s3.kernPick = { ...a.kern }; pre.push('kern'); }
  if (some(a.puzzleRules)) { s3.prPick = { ...a.puzzleRules }; pre.push('rules'); }
  if (a.language) s3.workLang = a.language;
  s3.tpl.pre = pre;
}
export const fromTemplate = k => s3.mode === 'tpl' && !!s3.tpl.loaded && s3.tpl.pre.includes(k);

export async function loadScan() {
  const r = await api.setupScan().catch(() => null);
  if (!r) return;
  s3.scan = r;
  // Aus Vorlage: the template's folders count, what the scan finds here only adds the loose files
  s3.map = (fromTemplate('link') && s3.tpl.loaded.answers.map) || r.saved || r.map;
  s3.loose = r.loose || [];
}
async function loadAnalysisMap() {
  const r = await api.setupAnalysis().catch(() => null);
  if (r?.map) { s3.map = r.map; s3.analysis = r.analysis; }
  if (!s3.scan) { const sc = await api.setupScan().catch(() => null); if (sc) { s3.scan = sc; s3.loose = sc.loose || []; } }
  // loose files the AI placed are no longer loose
  const placed = new Set((s3.analysis?.finds || []).map(f => f.path));
  s3.loose = s3.loose.filter(f => !placed.has(f));
}
function prefillDesc() {
  const d = s3.analysis.desc;
  if (d.name && !s3.name.trim()) s3.name = d.name;
  if (d.sentence && !s3.desc.trim()) s3.desc = d.sentence;
  if (d.long && !s3.long.trim()) s3.long = d.long;
}

export async function loadAreas() {
  const r = await api.setupAreas(I18n.state.lang).catch(() => null);
  if (!r) return;
  s3.areaList = r;
  s3.hints = r.hints || {};
  if (!Object.keys(s3.areas).length) {
    const fromAi = s3.mode === 'ki' ? (s3.analysis?.areas || []).map(a => a.id) : [];
    for (const id of [...Object.keys(s3.hints), ...fromAi]) s3.areas[id] = true;
  }
}
export const chosenAreas = () => Object.keys(s3.areas).filter(id => s3.areas[id]);

async function loadOffers(source) {
  const r = await api.setupOffers(chosenAreas(), source).catch(() => null);
  s3.offers[source] = r || { connected: false, groups: [] };
  for (const g of s3.offers[source].groups || []) for (const o of g.offers) {
    if (s3.pick[o.id] === undefined) s3.pick[o.id] = o.level === 'must' || (source === 'internal' && o.level === 'should');
    if (o.level === 'must') s3.pick[o.id] = true;
  }
}

/** The shared puzzles that fit the chosen areas: nothing is ticked before the person ticks it. */
async function loadPuzzles() {
  const r = await api.setupPuzzles(chosenAreas(), COMMUNITY).catch(() => null);
  s3.puzzles = r || { internal: { connected: false, items: [] }, community: { connected: false, items: [] } };
  const there = new Set([...(s3.puzzles.internal.items || []), ...(s3.puzzles.community.items || [])].map(i => i.id));
  for (const id of Object.keys(s3.puzPick)) if (!there.has(id)) delete s3.puzPick[id];
}

async function loadBasis(pack) {
  const r = await api.setupBasis(chosenAreas(), I18n.state.lang).catch(() => null);
  s3.basis = r ? r.standards : [];
  // Aus Suite: the suites of trinity-internal per standard (empty without a connection; never holds up the slide)
  api.baselineSuites().then(x => { s3.suites = (x && x.suites) || {}; }).catch(() => { s3.suites = {}; });
  const fromAi = new Set((s3.analysis?.standards || []).map(s => s.id));
  for (const s of s3.basis) {
    if (s.state === 'there' || s3.way[s.id]) continue;
    if (s.status === 'else') { s3.way[s.id] = 'map'; continue; }
    if (pack) s3.way[s.id] = s.canMake && s.level !== 'may' ? 'make' : 'later';
    else s3.way[s.id] = s3.mode === 'ki' && fromAi.has(s.id) && s.canMake ? 'make' : 'later';
  }
}

// ── KI-Konfiguration ──

export async function loadAi() {
  const r = await api.setupAi().catch(() => null);
  s3.ai = r || { connections: [], templates: [], assistants: [] };
  const ready = (s3.ai.connections || []).filter(c => !['missing', 'error'].includes(c.state?.status));
  for (const c of ready) if (s3.conns[c.id] === undefined) s3.conns[c.id] = true;
  if (!s3.analyst && ready.length) s3.analyst = ready[0].id;
}
/** A connection from a template (Copilot, Ollama, …) — the assistant was found on this machine. */
export async function addConnection(template) {
  s3.adding = template;
  const r = await api.setupAiAdd(template).catch(() => null);
  s3.adding = '';
  if (r?.connection) { s3.conns[r.connection.id] = true; if (!s3.analyst) s3.analyst = r.connection.id; }
  s3.ai = null;
  await loadAi();
}

// ── the live analysis ──

let workCtl = null;
export function startWork() {
  s3.work = { running: true, lines: [], counts: null, error: null, done: false };
  workCtl = new AbortController();
  api.setupAnalyse({ connection: s3.analyst, scope: s3.scope, lang: I18n.state.work || I18n.state.lang }, e => {
    if (e.type === 'done') { s3.work.counts = e.counts; s3.work.done = true; s3.work.running = false; return; }
    if (e.type === 'error') { s3.work.error = e; s3.work.running = false; return; }
    s3.work.lines.push(e);
    if (e.type === 'desc') s3.analysis = { ...(s3.analysis || {}), desc: e };
    if (e.type === 'area') { s3.analysis = { ...(s3.analysis || {}), areas: [...(s3.analysis?.areas || []), e] }; }
    if (e.type === 'std') { s3.analysis = { ...(s3.analysis || {}), standards: [...(s3.analysis?.standards || []), e] }; }
  }, workCtl.signal).catch(err => { if (s3.work.running) { s3.work.error = { code: 'net', detail: String(err.message || err) }; s3.work.running = false; } });
}
export function stopWork() { if (workCtl) workCtl.abort(); s3.work.running = false; }
/** The AI could not finish: go on manually with what the file rules find. */
export async function workToManual() { stopWork(); s3.mode = 'man'; s3.step = steps().indexOf('folder'); await loadScan(); }

// ── link ──

export function editLink(kind, { add = '', write = '' } = {}) {
  const e = s3.map.puzzles[kind] || (s3.map.puzzles[kind] = { read: [], part: [] });
  if (add.trim()) { const r = add.trim(); e.read.push(/^(trinity|projekt):/.test(r) ? r : 'projekt:' + r.replace(/^\.\//, '')); }
  if (write.trim()) { const w = write.trim(); e.write = /^(trinity|projekt):/.test(w) ? w : 'projekt:' + w.replace(/^\.\//, ''); }
}
export function looseTo(file, kind) {
  if (kind === 'ignore') s3.ignore[file] = true;
  else editLink(kind, { add: file });
  s3.loose = s3.loose.filter(f => f !== file);
}

// ── run ──

export function resetRun() { s3.run = { active: false, items: [], error: null, done: false, log: '', kind: '', total: 0 }; }

// what „Nochmal“ starts again after a failed run, with the same answers
let lastRun = null;
export const againRun = () => (lastRun ? lastRun() : undefined);
/** „Fertig“ on the finished slide (also ✕ and Esc there). A repair goes back to the detection unless the project is whole again. */
export function doneRun() {
  const repaired = (s3.run.kind === 'repair' || s3.run.kind === 'holen') && s3.detect?.state !== 'drin';
  resetRun();
  if (repaired) { s3.step = 0; return; }
  finish();
}
// joining and repairing are one step on the same slide as the setup run: running, error, finished
async function oneStep(kind, key, call) {
  const total = steps().length;
  s3.run = { active: true, items: [{ id: kind, key, status: 'running' }], error: null, done: false, log: '', kind, total };
  let error = null;
  try {
    const r = await call();
    if (r && r.ok === false) error = { cause: r.error || r.message || '', ...(r.fix ? { fix: r.fix } : {}) };
  } catch (e) { error = { cause: String(e.message || e) }; }
  s3.run.active = false;
  s3.run.items[0].status = error ? 'error' : 'ok';
  s3.run.error = error;
  s3.run.done = !error;
  if (error) return false;
  await refresh();
  await loadDetect();
  return true;
}
function repairRun() { lastRun = repairRun; return oneStep('repair', 'abl.run.repair', () => api.setupRepair()); }

function group(id) {
  if (/^(config|kern|rules|init|rulebook|git|link)$/.test(id)) return 'folders';
  if (/^(select|resolve|apply|vorlage|puzzles|sync|mcp)\b/.test(id)) return 'skills';
  if (id === 'basis') return 'basis';
  return null;
}

export async function runSetup({ update = false } = {}) {
  lastRun = () => runSetup({ update });
  const total = steps().length;
  const items = [
    { id: 'folders', key: 's3.run.folders', status: 'pending' },
    { id: 'skills', key: 's3.run.skills', status: 'pending' },
    { id: 'basis', key: 's3.run.basis', status: 'pending' },
    { id: 'settings', key: 's3.run.settings', status: 'pending' },
  ];
  s3.run = { active: true, items, error: null, done: false, log: '', kind: update ? 'update' : 'setup', total };
  const item = id => s3.run.items.find(i => i.id === id);
  const reachUpTo = id => { for (const i of s3.run.items) { if (i.id === id) break; if (i.status !== 'error') i.status = 'ok'; } };
  const map = s3.map ? { ...s3.map, ignore: [...(s3.map.ignore || []), ...Object.keys(s3.ignore).map(f => 'projekt:' + f)] } : undefined;
  const input = update ? {
    projectName: app.server?.config?.projectName || s3.detect?.hostName || '', language: I18n.state.lang, mode: 'manual',
  } : {
    projectName: s3.name.trim() || s3.detect?.hostName || '',
    projectDescription: s3.desc.trim(),
    projectLong: s3.long.trim(),
    ...(s3.hostDir ? { hostDir: s3.hostDir } : {}),
    aiAssistant: setup.assistant,
    areas: Object.keys(s3.pick).filter(id => s3.pick[id] && (s3.offers.internal?.groups || []).some(g => g.offers.some(o => o.id === id))),
    projectAreas: chosenAreas(),
    // the company's puzzles ticked under „Passt zu deinen Bereichen“, taken in the run (step puzzles); the
    // community's are only shown, nothing comes straight from there (AGENTS.md)
    puzzles: {
      internal: (s3.puzzles?.internal.items || []).filter(i => s3.puzPick[i.id]).map(i => i.id),
    },
    map,
    // „Aus Suite“ names the suite chosen on the slide: noted, taken over by hand in Übersicht › Baseline
    basis: Object.fromEntries(Object.entries(s3.way).map(([id, w]) => [id, w === 'suite' && s3.suitePick[id] ? 'suite:' + s3.suitePick[id] : w])),
    team: s3.team ? { name: s3.me.name, email: s3.me.email } : null,
    kern: { ...s3.kernPick },
    puzzleRules: { ...s3.prPick },
    bestand: { take: Object.keys(s3.bestandTake).filter(id => s3.bestandTake[id]), picks: { ...s3.bestandPicks } },
    gitInit: way() === 'new' && s3.git && !ownGit(),
    mode: s3.mode === 'ki' ? 'ki' : 'manual',
    language: s3.workLang || I18n.state.lang,
    // Aus Vorlage: its parts go into the brain and the memory in the run, its asset rules into config.json
    ...(s3.mode === 'tpl' && s3.tpl.loaded ? { vorlage: { token: s3.tpl.loaded.token }, ...(s3.tpl.loaded.answers?.assets ? { assets: s3.tpl.loaded.answers.assets } : {}) } : {}),
  };
  let ok = false;
  await api.setup(input, (event, data) => {
    if (event === 'log') s3.run.log += data.chunk;
    if (event === 'step') {
      const g = group(data.id);
      if (!g || !item(g)) return;
      reachUpTo(g);
      if (data.status === 'running' && item(g).status !== 'error') item(g).status = 'running';
      if (data.status === 'error') { item(g).status = 'error'; s3.run.error = data.error || { cause: data.label }; }
    }
    if (event === 'done') {
      ok = !!data.ok;
      if (ok) for (const i of s3.run.items) i.status = 'ok';
      else if (!s3.run.error) s3.run.error = { cause: data.fatal || '' };
    }
  }).catch(e => { s3.run.error = { cause: String(e.message || e) }; });
  // the stream ended without „done“ (a server error, a cut connection): say so, or the run stays empty without a way on
  if (!ok && !s3.run.error) s3.run.error = { cause: '' };
  s3.run.active = false;
  s3.run.done = ok;
  await refresh();
  await loadDetect();
  if (ok) store(KEEP, null);
  return ok;
}

/** Firma fragen: fetch the company's project instead of setting it up; afterwards the detection decides (drin, or join). */
function holen() {
  lastRun = holen;
  const id = s3.firma?.way === 'pull' ? s3.firma.match.id : s3.firmaPick;
  return oneStep('holen', 's3.run.holen', async () => {
    const r = await api.setupHolen({ id });
    if (r && r.ok) { s3.firma = null; s3.picked = ''; s3.choice = ''; return r; }
    // two lines, as everywhere: what did not work, and what you can do
    const code = (r && r.error) || 'server';
    const last = (r && r.steps || []).slice(-1)[0] || {};
    return { ok: false, error: tr('s3.firma.err.' + code), fix: tr('s3.firma.fix.' + code, { branch: last.branch || '' }) };
  });
}

function join() {
  lastRun = join;
  return oneStep('join', 'abl.run.join', () => api.setupJoin({ name: s3.me.name, email: s3.me.email, role: s3.me.role, areas: chosenAreas(), commit: s3.team }));
}
