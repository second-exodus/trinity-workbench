import { reactive, computed, watch } from 'vue';
import { app, show } from './store.js';
import { lofi } from './lofi.js';
import { chime } from './chimes.js';
import { openStage, closeStage } from './stage.js';
import { openTool } from './tools.js';
import { canSpeak, speak } from './voice.js';
import { localFokus } from './stdnames.js';

/**
 * Fokus in the page (engine/lib/focus.js holds the clock; components FocusNav, FocusMini, FocusView, FocusSettings,
 * FocusBoard, FocusModal, FocusWindow; the ring is face/ring.js).
 * The server's state comes with /api/focus and with every change over /api/live (event "focus", core/live.js);
 * the page only counts down between them. When a phase is over the server says so (event "focus-end"): the page
 * plays the person's tone, opens „Fokus geschafft“ and does what is set for the break (Einstellungen › Pausen).
 * Music follows the phase: each phase of a profile plays a playlist one song after the other, every song at random
 * ("*"), or nothing; the breaks quieter or as loud, or what a break action chose. Everything that sounds goes through one analyser, so the ring's points answer it.
 * Sound and the break actions belong to one page: the timer's own window when it is set to run there, else the app.
 * A browser plays sound only after a click: until then music.blocked is true and the mini player says so.
 */
const VIEW = 'trinity-fokus-view';
const own = (() => { try { return JSON.parse(localStorage.getItem(VIEW) || '{}'); } catch { return {}; } })();
const IN_WINDOW = location.hash === '#fokus';

export const fokus = reactive({
  ready: false, profiles: [], songs: [], playlists: [], active: '', limits: {}, pauses: [], file: '', elevenlabs: {},
  prefs: null, sounds: [], actions: [], choices: {}, board: { key: '', items: [] },
  state: { idle: true, phase: 'focus', round: 1, running: false, left: 0 },
  tick: Date.now(), skew: 0,
  // choice: a song picked in the timer for this phase ({ phase, round, id }), until the phase changes
  music: { on: own.music !== false, volume: typeof own.volume === 'number' ? own.volume : .6, blocked: false, song: '', pick: '', choice: null, preview: '' },
  modal: null,          // the phase that just ended ({ ended, phase, round, endedRound, … }) while „Fokus geschafft“ is open
  say: '',              // what a break action lets Trinity say
  from: null,           // where the person was before the Fokus page ({ screen, tab }): „← Zurück“ goes there
});
// remember where the Fokus page was opened from (the navigation, the mini player, Trinity's trinity_show)
watch(() => [app.screen, app.homeTab], ([s, tab], [ps, pt]) => {
  if (s === 'home' && tab === 'fokus' && !(ps === 'home' && pt === 'fokus')) fokus.from = { screen: ps, tab: pt };
});
/** „← Zurück“ on the Fokus page: back where the person was (else the Übersicht). */
export function leaveFokus() {
  const f = fokus.from;
  app.homeTab = f && f.tab && f.tab !== 'fokus' ? f.tab : 'overview';
  if (f && f.screen && f.screen !== 'home') show(f.screen);
}
const keepView = () => { try { localStorage.setItem(VIEW, JSON.stringify({ music: fokus.music.on, volume: fokus.music.volume })); } catch { /* not kept */ } };

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ ok: false, error: 'net' }));

function take(r) {
  if (!r) return;
  for (const k of ['profiles', 'songs', 'playlists', 'active', 'limits', 'pauses', 'file', 'elevenlabs', 'prefs', 'sounds', 'actions', 'choices', 'board']) if (r[k] !== undefined) fokus[k] = localFokus(k, r[k]);
  if (r.state) setState(r.state);
  if (r.view) onFokusView(r.view);
}
let warned = '';
function setState(s) {
  fokus.skew = (s.at || Date.now()) - Date.now();
  fokus.state = s;
  fokus.tick = Date.now();
  music();
}

export async function loadFokus() {
  // the page works without; the settings page says when loading failed (fokus.error)
  try { const r = await fetch('/api/focus'); if (!r.ok) throw new Error(r.status); take(await r.json()); fokus.error = false; } catch { fokus.error = true; }
  fokus.ready = true;
}
/** A change from the server (live event). */
export function onFokusEvent(s) { if (s) setState(s); }
/** Settings, profiles or the board changed somewhere (live event "focus-data"). */
export function onFokusData() { loadFokus(); }

export const profileOf = id => fokus.profiles.find(p => p.id === (id || fokus.state.profile || fokus.active)) || fokus.profiles[0] || null;
export const songOf = id => fokus.songs.find(s => s.id === id) || null;
export const RANDOM = '*';
export const playlistOf = id => fokus.playlists.find(l => l.id === id) || null;
/** What a phase of a profile plays: '' silence, RANDOM every song at random, else a playlist's id. */
export const phaseMusic = (p, phase) => { const v = p && p.music ? p.music[phase] : ''; return Array.isArray(v) ? '' : v || ''; };
/** The songs of one phase of a profile (focus · short · long), in the order they play; empty = silence. */
export function phaseSongs(p, phase) {
  const v = p && p.music ? p.music[phase] : '';
  if (Array.isArray(v)) return v;
  if (v === RANDOM) return fokus.songs.map(s => s.id);
  const l = playlistOf(v);
  return l ? l.songs.filter(id => songOf(id)) : [];
}
// at random: the same song for one phase and round on every page (the server's counter is the seed)
// (the high bits: the low ones of this product run in short circles, e.g. 1 3 1 3 with 13 songs)
const shuffled = (n, seed) => Math.floor((Math.imul(seed + 1, 2654435761) >>> 0) / 4294967296 * n);
const chosen = () => { const c = fokus.music.choice, s = fokus.state; return c && c.phase === s.phase && c.round === s.round ? songOf(c.id) : null; };
/** The song the timer plays now (or would): the one picked for this phase, else the phase's list in turn. */
export function songNow() {
  const s = fokus.state, p = profileOf();
  const c = chosen(); if (c) return c;
  const ph = s.phase || 'focus', list = phaseSongs(p, ph);
  if (!list.length) return null;
  const i = phaseMusic(p, ph) === RANDOM ? shuffled(list.length, (s.song || 0) * 31 + (s.round || 1) * 7 + ['focus', 'short', 'long'].indexOf(ph)) : (s.song || 0) % list.length;
  return songOf(list[i]);
}
/** ⏭ in the timer: the next song of the phase (at random: another one). */
export function nextSong() {
  const p = profileOf(), ph = fokus.state.phase || 'focus', list = phaseSongs(p, ph), cur = songNow();
  const all = list.length ? list : fokus.songs.map(s => s.id);
  if (!all.length) return;
  const at = cur ? all.indexOf(cur.id) : -1;
  const id = phaseMusic(p, ph) === RANDOM && all.length > 1 ? all.filter(x => !cur || x !== cur.id)[Math.floor(Math.random() * (all.length - 1))] : all[(at + 1) % all.length];
  chooseSong(id);
}
/** Pick a song for the running phase (Fokus page, Fokus window): every page and the window follow. */
export function chooseSong(id) {
  const s = fokus.state;
  fokus.music.choice = { phase: s.phase || 'focus', round: s.round || 1, id };
  music();
  tellView({ choice: fokus.music.choice });
}
export const prefs = () => fokus.prefs || { toene: {}, pausen: { start: [], end: [] }, board: {}, anzeige: {}, kreis: {} };
/** Does this page play the sound and do the break actions? */
export const here = () => IN_WINDOW === (prefs().anzeige.where === 'win');
export const inWindow = () => IN_WINDOW;

/** Milliseconds left now (counted down here between server updates). */
export function leftNow() {
  const s = fokus.state;
  if (s.idle) { const p = profileOf(); return p ? p.focus * 60000 : 0; }
  if (!s.running) return s.left;
  // the end on the server's clock minus now on the server's clock (skew = how far it is ahead); tick makes it live
  return Math.max(0, (s.endsAt || 0) - (fokus.tick + fokus.skew));
}
export const fmt = ms => { const s = Math.ceil(ms / 1000); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
export const total = () => { const p = profileOf(); if (!p) return 1; const ph = fokus.state.phase; return (ph === 'focus' ? p.focus : ph === 'short' ? p.short : p.long) * 60000; };
setInterval(() => {
  fokus.tick = Date.now();
  // „Kurz vorher erinnern“: one quiet knock a minute before the phase is over
  const s = fokus.state, key = s.phase + s.round + (s.endsAt || '');
  if (!s.idle && s.running && prefs().anzeige.warn && here() && leftNow() < 60000 && leftNow() > 55000 && warned !== key) { warned = key; tone('holz', .35); }
}, 500);

export async function control(what, profile = '', extra = {}) {
  unlock();
  const r = await post('/api/focus/ctl', { do: what, profile, ...extra });
  if (r.ok) setState(r.state);
  return r;
}
export async function saveProfile(p, was = '') { const r = await post('/api/focus', { profile: p, was }); if (r.ok) take(r); return r; }
export async function removeProfile(id) { const r = await post('/api/focus', { removeProfile: id }); if (r.ok) take(r); return r; }
export async function setActive(id) { const r = await post('/api/focus', { active: id }); if (r.ok) take(r); return r; }
export async function savePlaylist(l, was = '') { const r = await post('/api/focus', { playlist: l, was }); if (r.ok) take(r); return r; }
export async function removePlaylist(id) { const r = await post('/api/focus', { removePlaylist: id }); if (r.ok) take(r); return r; }
export async function saveSong(s) { const r = await post('/api/focus', { song: s }); if (r.ok) take(r); return r; }
export async function removeSong(id) { const r = await post('/api/focus', { removeSong: id }); if (r.ok) take(r); return r; }
export async function generate(o) { const r = await post('/api/focus/generate', o); if (r.ok) take(r); return r; }
/** Change some settings: { toene?, pausen?, board?, anzeige?, kreis? } — only what changes. */
export async function savePrefs(part) { const r = await post('/api/focus', { prefs: part }); if (r.ok) take(r); return r; }
export async function boardPut(item) { const r = await post('/api/focus', { board: item }); if (r.ok) take(r); return r; }
export async function boardRemove(task) { const r = await post('/api/focus', { boardRemove: task }); if (r.ok) take(r); return r; }
/** The timer's own small window: open (or bring up) / close. */
export const fokusWindow = (what = 'open') => post('/api/focus/window', { do: what });

// ── a phase is over ──
const PAUSES = ['short', 'long'];
/** Live event "focus-end" (engine/lib/focus.js → next). */
export function onFokusEnd(ev) {
  if (!ev || !here()) return;
  const P = prefs(), t = P.toene[ev.tone] || {};
  if (ev.by === 'clock') tone(t.sound || 'schale', t.volume ?? .7, ev.tone);
  if (ev.by === 'clock' && P.anzeige.end === 'modal' && !IN_WINDOW) fokus.modal = ev;
  if (P.pausen.profile && P.pausen.profile !== ev.profile) return;
  run(ev.ended === 'focus' && PAUSES.includes(ev.phase) ? P.pausen.start : PAUSES.includes(ev.ended) ? P.pausen.end : []);
}
/** The break actions, in order. */
function run(list) {
  for (const a of list || []) {
    if (a.do === 'musik') { fokus.music.pick = a.song; music(); }
    else if (a.do === 'zurueck') { fokus.music.pick = ''; music(); }
    else if (a.do === 'seite') openStage({ title: '', items: [{ kind: 'web', url: a.url, title: a.url }] });
    else if (a.do === 'schliessen') closeStage();
    else if (a.do === 'werkzeug') openTool(a.tool);
    else if (a.do === 'sagt') { fokus.say = a.text; if (canSpeak()) speak(a.text); const s = a.text; setTimeout(() => { if (fokus.say === s) fokus.say = ''; }, Math.max(5000, s.length * 80)); }
  }
}
export const closeModal = () => { fokus.modal = null; };

// ── sound: one context, one analyser everything plays through ──
let ctx = null, an = null, freq = null, playing = null, playingKey = '';
function unlock() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      an = ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = .55;
      an.connect(ctx.destination); freq = new Uint8Array(an.frequencyBinCount);
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* no sound here */ }
  fokus.music.blocked = false;
  music();
}
/** For the ring (face/ring.js): the analyser and whether something plays. */
export const audioOf = () => ({ an, freq, live: () => !!(playing || probe) });
let probe = null;
/** A song to listen to in Einstellungen › Fokus › Kreis, so the ring there shows how it answers music; false stops it. */
export function probeMusic(on) {
  if (probe) { probe.stop(); probe = null; }
  fokus.music.preview = '';
  if (!on) return false;
  unlock();
  const s = fokus.songs.find(x => x.kind === 'gen');
  if (!ctx || !s) return false;
  probe = lofi(ctx, s.gen, { volume: fokus.music.volume, dest: an });
  return true;
}
/** Listen to one song (Einstellungen › Fokus › Profile, ▶); the same id again, or none, stops it. → the id playing. */
export function previewSong(id) {
  if (probe) { probe.stop(); probe = null; }
  if (!id || id === fokus.music.preview) { fokus.music.preview = ''; return ''; }
  unlock();
  const s = songOf(id);
  if (!ctx || !s) { fokus.music.preview = ''; return ''; }
  probe = s.kind === 'gen' ? lofi(ctx, s.gen, { volume: fokus.music.volume, dest: an }) : filePlayer(s);
  fokus.music.preview = id;
  return id;
}
/** Play one of the tones (core/chimes.js); key = which tone, for an own file. */
export function tone(sound, volume = .7, key = '') { unlock(); if (ctx) chime(ctx, an, sound, { volume, key }); }
// Music on/off and the volume reach every page and the Fokus window (a browser of its own) through the workbench
// (/api/focus/view → live event "focus-view"): whichever page plays — with „In einem eigenen Fenster“ only that
// window — follows the slider and the button of the page the person uses.
let viewTimer = null;
const tellView = (body, wait = 0) => { clearTimeout(viewTimer); viewTimer = setTimeout(() => post('/api/focus/view', body), wait); };
export function setMusic(on) { fokus.music.on = !!on; keepView(); if (on) unlock(); else music(); tellView({ music: fokus.music.on, volume: fokus.music.volume }); }
export function setVolume(v) { fokus.music.volume = v; keepView(); if (playing) playing.volume(level()); tellView({ volume: v }, 120); }
/** Another page set the music (live event "focus-view", or the last state when this page loads). */
export function onFokusView(v) {
  if (!v) return;
  if (Number.isFinite(v.volume) && v.volume !== fokus.music.volume) { fokus.music.volume = v.volume; keepView(); if (playing) playing.volume(level()); }
  if (typeof v.music === 'boolean' && v.music !== fokus.music.on) { fokus.music.on = v.music; keepView(); music(); }
  if (v.choice && v.choice.id && JSON.stringify(v.choice) !== JSON.stringify(fokus.music.choice)) { fokus.music.choice = v.choice; music(); }
}
function level() {
  const s = fokus.state, p = profileOf();
  const base = fokus.music.volume;
  return s.phase !== 'focus' && p && p.pause === 'quiet' && !fokus.music.pick ? base * .35 : base;
}
function stopMusic() { if (playing) playing.stop(); playing = null; playingKey = ''; fokus.music.song = ''; }
function music() {
  const s = fokus.state, p = profileOf();
  const pick = s.phase !== 'focus' && fokus.music.pick ? songOf(fokus.music.pick) : null;
  if (s.phase === 'focus' && fokus.music.pick) fokus.music.pick = '';
  // what plays: a song of a break action, else the one picked in the timer, else the phase's list in turn
  const song = pick || (p ? songNow() : null);
  const want = here() && fokus.music.on && !s.idle && s.running && p && song;
  if (!want) return stopMusic();
  if (!ctx || ctx.state === 'suspended') { fokus.music.blocked = true; fokus.music.song = song.name; return; }
  if (playing && playingKey === song.id) { playing.volume(level()); return; }
  stopMusic();
  playing = song.kind === 'gen' ? lofi(ctx, song.gen, { volume: level(), dest: an }) : filePlayer(song);
  playingKey = song.id; fokus.music.song = song.name;
}
/** A song from a file (own mp3 or ElevenLabs), looped, through the analyser. */
function filePlayer(song) {
  const a = new Audio('/api/focus/song?id=' + encodeURIComponent(song.id));
  a.loop = true; a.volume = level();
  try { ctx.createMediaElementSource(a).connect(an); } catch { /* straight to the speakers */ }
  a.play().catch(() => { fokus.music.blocked = true; });
  return { volume(v) { a.volume = Math.max(0, Math.min(1, v)); }, stop() { a.pause(); a.src = ''; } };
}
export const nowPlaying = computed(() => fokus.music.song);
export { unlock as startMusic };
