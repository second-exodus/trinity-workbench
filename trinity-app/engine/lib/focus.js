'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

/**
 * Fokus (Pomodoro; design entwicklung/design/buehne-fokus.html): profiles with three phases — focus, short
 * break, long break after a number of rounds — and the music that plays in them.
 *
 *   setup/focus/defaults.json   what the program brings: profiles, the built-in songs (made in the browser,
 *                               core/lofi.js), limits, the ElevenLabs address
 *   ~/.trinity/fokus.json       the person's own: { profiles, active, songs, playlists } — only what they changed or added
 *   ~/.trinity/fokus/songs/     songs made with ElevenLabs (mp3)
 *
 * The clock lives in the workbench (one per server), so every open page and Trinity (MCP: trinity_focus) see
 * the same: state = { profile, phase: 'focus'|'short'|'long', round, running, endsAt | left, song }.
 * When a phase ends the server goes on to the next and tells every page (live event "focus").
 */

const PHASES = ['focus', 'short', 'long'];
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const { sibling } = require('./storage-names');
const file = () => sibling(home(), home(), 'fokus.json', 'focus.json');
const focusDir = () => sibling(home(), home(), 'fokus', 'focus');
const songDir = () => path.join(focusDir(), 'songs');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'profil';

function defaults(root) {
  const d = readJson(path.join(paths(root).setupDir, 'focus', 'defaults.json')) || {};
  return {
    profiles: d.profiles || [], songs: d.songs || [], playlists: d.playlists || [], active: d.active || '', limits: d.limits || {}, pauses: d.pauses || ['quiet', 'off', 'same'], elevenlabs: d.elevenlabs || {},
    sounds: d.sounds || ['schale', 'holz', 'glocke', 'auf', 'aus', 'datei'], actions: d.actions || [], prefs: isObj(d.prefs) ? d.prefs : {}, window: d.window || {},
  };
}

const clamp = (v, [lo, hi], dflt) => { const n = Math.round(+v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };

/** One profile, made safe; null if it has no name. */
function cleanProfile(p, d) {
  if (!isObj(p)) return null;
  const name = String(p.name || '').trim().slice(0, 60);
  if (!name) return null;
  const L = d.limits;
  const ids = v => (Array.isArray(v) ? v : []).map(String).filter(s => ID.test(s)).slice(0, 40);
  const songs = ids(p.songs), pause = d.pauses.includes(p.pause) ? p.pause : 'quiet';
  // what plays in each phase: '' silence, RANDOM every song in random order, else a playlist's id. A profile from
  // before holds lists of songs (one list for all phases, or one per phase): read() turns them into playlists
  const one = v => (Array.isArray(v) ? ids(v) : v === RANDOM || ID.test(String(v || '')) ? String(v) : '');
  const m = isObj(p.music) ? p.music : null;
  const music = m ? { focus: one(m.focus), short: one(m.short), long: one(m.long) }
    : { focus: songs, short: pause === 'off' ? [] : songs, long: pause === 'off' ? [] : songs };
  return {
    id: ID.test(String(p.id || '')) ? String(p.id) : slug(name), name,
    focus: clamp(p.focus, L.focus || [1, 180], 25), short: clamp(p.short, L.short || [1, 60], 5), long: clamp(p.long, L.long || [1, 90], 15),
    rounds: clamp(p.rounds, L.rounds || [1, 12], 4),
    music,
    pause,                       // quiet: the breaks play softer; same: as loud as the focus
  };
}
/** One song: kind gen (made in the browser, gen = its recipe), file (a path on this PC), el (made with ElevenLabs). */
function cleanSong(s) {
  if (!isObj(s) || !['gen', 'file', 'el'].includes(s.kind)) return null;
  const name = String(s.name || '').trim().slice(0, 80);
  if (!name) return null;
  const out = { id: ID.test(String(s.id || '')) ? String(s.id) : slug(name), name, kind: s.kind };
  if (s.kind === 'gen') { if (!isObj(s.gen)) return null; out.gen = s.gen; }
  if (s.kind === 'file') { const f = String(s.path || '').trim(); if (!f || !path.isAbsolute(f)) return null; out.path = f; }
  if (s.kind === 'el') { const f = String(s.file || ''); if (!/^[a-z0-9-]+\.mp3$/.test(f)) return null; out.file = f; if (s.prompt) out.prompt = String(s.prompt).slice(0, 600); }
  return out;
}

const RANDOM = '*';
/** One playlist: a name and its songs in order; null if it has no name. */
function cleanPlaylist(l) {
  if (!isObj(l)) return null;
  const name = String(l.name || '').trim().slice(0, 60);
  if (!name) return null;
  const songs = [...new Set((Array.isArray(l.songs) ? l.songs : []).map(String).filter(s => ID.test(s)))].slice(0, 200);
  return { id: ID.test(String(l.id || '')) ? String(l.id) : slug(name), name, songs };
}
/**
 * Profiles from before playlists hold lists of songs. Each list becomes a playlist: one with the same songs if there
 * is one, else a new one named after the profile. The person's own profiles are written back once.
 */
function migrate(d, own) {
  const lists = [...d.playlists.map(cleanPlaylist).filter(Boolean), ...(Array.isArray(own.playlists) ? own.playlists : []).map(cleanPlaylist).filter(Boolean)];
  const same = (a, b) => a.length === b.length && a.every(x => b.includes(x));
  const made = [];
  let changed = false;
  const fix = (p, keep) => {
    const c = cleanProfile(p, d);
    if (!c || !PHASES.some(k => Array.isArray(c.music[k]))) return p;
    const music = {};
    for (const k of PHASES) {
      const v = c.music[k];
      if (!Array.isArray(v)) { music[k] = v; continue; }
      if (!v.length) { music[k] = ''; continue; }
      let l = [...lists, ...made].find(x => same(x.songs, v));
      if (!l && keep) {
        const taken = new Set([...lists, ...made].map(x => x.id));
        let id = slug(c.name), n = 1;
        while (taken.has(id)) id = slug(c.name) + '-' + ++n;
        l = { id, name: n > 1 ? c.name + ' ' + n : c.name, songs: v };
        made.push(l);
      }
      music[k] = l ? l.id : '';
    }
    if (keep) changed = true;
    const { songs, ...rest } = p;
    return { ...rest, music };
  };
  const profiles = (Array.isArray(own.profiles) ? own.profiles : []).map(p => fix(p, true));
  if (changed) {
    own = { ...own, profiles, playlists: [...(Array.isArray(own.playlists) ? own.playlists : []), ...made] };
    try { writeOwn(own); } catch { /* read as converted, written next time */ }
  }
  return { own, fixDefault: p => fix(p, false) };
}

/** Defaults with the person's own on top (same id = theirs). */
function read(root) {
  const d = defaults(root), m = migrate(d, readJson(file()) || {}), own = m.own;
  const merge = (base, mine, clean) => {
    const byId = new Map(base.map(x => [x.id, { ...x, own: false }]));
    for (const x of (Array.isArray(mine) ? mine : []).map(clean).filter(Boolean)) byId.set(x.id, { ...x, own: true });
    for (const id of (Array.isArray(own.hide) ? own.hide : [])) byId.delete(id);
    return [...byId.values()];
  };
  const songs = merge(d.songs.map(cleanSong).filter(Boolean), own.songs, cleanSong);
  const known = new Set(songs.map(s => s.id));
  const playlists = merge(d.playlists.map(cleanPlaylist).filter(Boolean), own.playlists, cleanPlaylist).map(l => ({ ...l, songs: l.songs.filter(s => known.has(s)) }));
  // a phase that names a playlist that is gone is silent
  const music = p => ({ ...p, music: Object.fromEntries(PHASES.map(k => [k, p.music[k] === RANDOM || playlists.some(l => l.id === p.music[k]) ? p.music[k] : ''])) });
  const profiles = merge(d.profiles.map(m.fixDefault).map(p => cleanProfile(p, d)).filter(Boolean), own.profiles, p => cleanProfile(p, d)).map(music);
  const active = profiles.some(p => p.id === own.active) ? own.active : profiles.some(p => p.id === d.active) ? d.active : (profiles[0] || {}).id || '';
  return {
    profiles, songs, playlists, active, limits: d.limits, pauses: d.pauses, file: file(), elevenlabs: { key: d.elevenlabs.key || '' },
    prefs: cleanPrefs(own.prefs, d, cleanPrefs(d.prefs, d, BASE)), sounds: d.sounds, actions: d.actions, choices: CHOICES,
  };
}

// ── the person's settings (Fokus › Einstellungen): tones, what happens in the breaks, the board, where the
//    timer shows, the ring of Trinity's points. prefs = { toene, pausen, board, anzeige, kreis } ──

const TONES = ['focus', 'short', 'long', 'done'];
const CHOICES = {
  board: { cols: ['runden', 'ablauf'], drag: ['note', 'move'], clear: ['day', 'start', 'never'] },
  anzeige: { where: ['app', 'win'], end: ['ton', 'modal', 'win'] },
  kreis: { stil: ['wolke', 'kranz', 'strahlen', 'atem'], fortschritt: ['punkte', 'bogen', 'aus'], farbe: ['tinte', 'akzent', 'ausschlag'], pause: ['atem', 'gleich'] },
};
const FLAGS = ['wait', 'more', 'warn', 'fly'];
const RING = { punkte: [36, 180], ausschlag: [0, 100], glaette: [0, 100], groesse: [0, 100], drehung: [0, 100], feder: [0, 100], fluss: [0, 100], umgebung: [0, 100] };
// what holds when even the defaults file says nothing
const BASE = {
  toene: Object.fromEntries(TONES.map(k => [k, { sound: 'schale', volume: .7 }])),
  pausen: { profile: '', start: [], end: [] },
  board: { cols: 'runden', flow: '', drag: 'note', to: '', clear: 'day' },
  anzeige: { where: 'app', end: 'modal', wait: false, more: true, warn: false, fly: true },
  kreis: { stil: 'wolke', punkte: 120, ausschlag: 60, glaette: 65, groesse: 45, drehung: 12, feder: 55, fluss: 50, umgebung: 35, fortschritt: 'punkte', farbe: 'tinte', pause: 'atem' },
};
const NAME = /^[A-Za-z0-9._/-]{0,120}$/;
const isWeb = u => /^https?:\/\/[^\s]+$/i.test(String(u || ''));

/** One thing to do when a break begins or ends; null if it is not plausible. */
function cleanAction(a, d) {
  if (!isObj(a) || !d.actions.includes(a.do)) return null;
  if (a.do === 'seite') return isWeb(a.url) ? { do: 'seite', url: String(a.url).slice(0, 600) } : null;
  if (a.do === 'musik') return ID.test(String(a.song || '')) ? { do: 'musik', song: String(a.song) } : null;
  if (a.do === 'werkzeug') return ID.test(String(a.tool || '')) ? { do: 'werkzeug', tool: String(a.tool) } : null;
  if (a.do === 'sagt') { const text = String(a.text || '').trim().slice(0, 400); return text ? { do: 'sagt', text } : null; }
  return { do: a.do };
}
/** The settings made safe, on top of `base` (what holds so far): unknown or implausible values keep the base. */
function cleanPrefs(input, d, base = BASE) {
  const i = isObj(input) ? input : {}, out = JSON.parse(JSON.stringify(base));
  for (const k of Object.keys(BASE)) if (!isObj(out[k])) out[k] = JSON.parse(JSON.stringify(BASE[k]));
  if (isObj(i.toene)) for (const k of TONES) {
    const x = i.toene[k]; if (!isObj(x)) continue;
    const t = out.toene[k] = { ...(out.toene[k] || BASE.toene[k]) };
    if (d.sounds.includes(x.sound)) t.sound = x.sound;
    if (x.volume !== undefined && Number.isFinite(+x.volume)) t.volume = Math.min(1, Math.max(0, Math.round(+x.volume * 100) / 100));
    if (x.path !== undefined) { const f = String(x.path || '').trim(); if (!f) delete t.path; else if (path.isAbsolute(f)) t.path = f.slice(0, 400); }
  }
  if (isObj(i.pausen)) {
    if (i.pausen.profile !== undefined) out.pausen.profile = ID.test(String(i.pausen.profile)) ? String(i.pausen.profile) : '';
    for (const k of ['start', 'end']) if (Array.isArray(i.pausen[k])) out.pausen[k] = i.pausen[k].map(a => cleanAction(a, d)).filter(Boolean).slice(0, 8);
  }
  for (const part of ['board', 'anzeige', 'kreis']) {
    const x = i[part]; if (!isObj(x)) continue;
    for (const [k, allowed] of Object.entries(CHOICES[part])) if (allowed.includes(x[k])) out[part][k] = x[k];
  }
  if (isObj(i.board)) for (const k of ['flow', 'to']) if (i.board[k] !== undefined && NAME.test(String(i.board[k]))) out.board[k] = String(i.board[k]);
  if (isObj(i.anzeige)) for (const k of FLAGS) if (typeof i.anzeige[k] === 'boolean') out.anzeige[k] = i.anzeige[k];
  if (isObj(i.kreis)) for (const [k, r] of Object.entries(RING)) if (i.kreis[k] !== undefined) out.kreis[k] = clamp(i.kreis[k], r, out.kreis[k]);
  return out;
}
/** Change some settings (any part, any field); the rest stays. */
function savePrefs(root, input) {
  if (!isObj(input)) return { ok: false, error: 'prefs' };
  const d = defaults(root), own = readJson(file()) || {};
  const prefs = cleanPrefs(input, d, read(root).prefs);
  writeOwn({ ...own, prefs });
  return { ok: true, prefs };
}
/** The sound file of a tone the person chose („Eigene Datei“), for /api/focus/tone. */
function toneFile(root, key) {
  const t = read(root).prefs.toene[key];
  const f = t && t.sound === 'datei' && t.path;
  return f && fs.existsSync(f) && fs.statSync(f).isFile() ? f : null;
}

// ── the board „Heute geschafft“: which task lay in which round (or step), a file per day, per start or one for all ──

const boardDir = () => path.join(focusDir(), 'board');
const TASK = /^[A-Za-z0-9._-]{1,80}$/;
const today = () => { const n = new Date(); return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0'); };
function boardKey(root) {
  const c = read(root).prefs.board.clear, own = readJson(file()) || {};
  return c === 'never' ? 'alle' : c === 'start' ? 's-' + (ID.test(String(own.boardSession || '')) ? own.boardSession : 'erste') : today();
}
function board(root) {
  const key = boardKey(root), b = readJson(path.join(boardDir(), key + '.json')) || {};
  return { key, items: (Array.isArray(b.items) ? b.items : []).filter(x => isObj(x) && TASK.test(String(x.task || ''))) };
}
function writeBoard(key, items) {
  fs.mkdirSync(boardDir(), { recursive: true });
  fs.writeFileSync(path.join(boardDir(), key + '.json'), JSON.stringify({ items }, null, 2) + '\n', 'utf8');
}
/** Put a task on the board (again): its round and its step; a task is on it once. */
function boardPut(root, { task, title = '', round, step = '' } = {}) {
  if (!TASK.test(String(task || ''))) return { ok: false, error: 'task' };
  const b = board(root), was = b.items.find(x => x.task === task) || {};
  const r = clamp(round, [1, 12], was.round || (state ? state.round : 1));
  const item = { task: String(task), title: String(title || was.title || '').slice(0, 200), round: r, step: NAME.test(String(step)) && step ? String(step) : (was.step || ''), at: new Date().toISOString() };
  writeBoard(b.key, [...b.items.filter(x => x.task !== task), item]);
  return { ok: true, item, board: board(root) };
}
function boardRemove(root, task) {
  const b = board(root);
  if (!b.items.some(x => x.task === task)) return { ok: false, error: 'missing' };
  writeBoard(b.key, b.items.filter(x => x.task !== task));
  return { ok: true, board: board(root) };
}

function writeOwn(next) {
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(next, null, 2) + '\n', 'utf8');
}

/** Save one profile (new or changed; `was` = its id before a rename). */
function saveProfile(root, input, { was = '' } = {}) {
  const d = defaults(root), p = cleanProfile(input, d);
  if (!p) return { ok: false, error: 'name' };
  const own = readJson(file()) || {};
  const list = (Array.isArray(own.profiles) ? own.profiles : []).filter(x => x && x.id !== p.id && x.id !== was);
  // a list of songs (as before playlists) stays a list and becomes a playlist with the next read()
  const r = read(root), lists = new Set(r.playlists.map(l => l.id)), known = new Set(r.songs.map(s => s.id));
  for (const k of PHASES) p.music[k] = Array.isArray(p.music[k]) ? p.music[k].filter(s => known.has(s)) : p.music[k] === RANDOM || lists.has(p.music[k]) ? p.music[k] : '';
  writeOwn({ ...own, profiles: [...list, p], hide: (own.hide || []).filter(h => h !== p.id) });
  return { ok: true, id: p.id };
}
/** Remove a profile: one of the person's goes; a default is hidden. */
function removeProfile(root, id) {
  const own = readJson(file()) || {};
  const isDefault = defaults(root).profiles.some(p => p.id === id);
  if (!isDefault && !(own.profiles || []).some(p => p.id === id)) return { ok: false, error: 'missing' };
  const next = { ...own, profiles: (own.profiles || []).filter(p => p.id !== id) };
  if (isDefault) next.hide = [...new Set([...(own.hide || []), id])];
  if (next.active === id) delete next.active;
  writeOwn(next);
  return { ok: true };
}
function setActive(root, id) {
  if (!read(root).profiles.some(p => p.id === id)) return { ok: false, error: 'missing' };
  writeOwn({ ...(readJson(file()) || {}), active: id });
  return { ok: true };
}
/** Save one playlist (new or changed; `was` = its id before a rename). Songs that do not exist are left out. */
function savePlaylist(root, input, { was = '' } = {}) {
  const l = cleanPlaylist(input);
  if (!l) return { ok: false, error: 'name' };
  const r = read(root), known = new Set(r.songs.map(s => s.id));
  l.songs = l.songs.filter(s => known.has(s));
  // a new playlist does not take the place of another one with the same name
  if (!was && !(isObj(input) && input.id)) { let n = 1; const base = l.id; while (r.playlists.some(x => x.id === l.id)) l.id = base + '-' + ++n; }
  const own = readJson(file()) || {};
  const list = (Array.isArray(own.playlists) ? own.playlists : []).filter(x => x && x.id !== l.id && x.id !== was);
  // profiles that played the old id play the renamed one
  const profiles = was && was !== l.id && Array.isArray(own.profiles)
    ? own.profiles.map(p => (isObj(p) && isObj(p.music) ? { ...p, music: Object.fromEntries(PHASES.map(k => [k, p.music[k] === was ? l.id : p.music[k]])) } : p)) : own.profiles;
  writeOwn({ ...own, ...(profiles ? { profiles } : {}), playlists: [...list, l], hide: (own.hide || []).filter(h => h !== l.id) });
  return { ok: true, id: l.id };
}
/** Remove a playlist: one of the person's goes; a default is hidden. Phases that played it are silent. */
function removePlaylist(root, id) {
  const own = readJson(file()) || {};
  const isDefault = defaults(root).playlists.some(l => l.id === id);
  if (!isDefault && !(own.playlists || []).some(l => l.id === id)) return { ok: false, error: 'missing' };
  const next = { ...own, playlists: (own.playlists || []).filter(l => l.id !== id) };
  if (isDefault) next.hide = [...new Set([...(own.hide || []), id])];
  writeOwn(next);
  return { ok: true };
}
function saveSong(root, input) {
  const s = cleanSong(input);
  if (!s) return { ok: false, error: 'song' };
  const own = readJson(file()) || {};
  writeOwn({ ...own, songs: [...(own.songs || []).filter(x => x && x.id !== s.id), s] });
  return { ok: true, id: s.id };
}
function removeSong(root, id) {
  const own = readJson(file()) || {};
  const mine = (own.songs || []).find(s => s.id === id);
  const isDefault = defaults(root).songs.some(s => s.id === id);
  if (!mine && !isDefault) return { ok: false, error: 'missing' };
  if (mine && mine.kind === 'el') { try { fs.unlinkSync(path.join(songDir(), mine.file)); } catch { /* already gone */ } }
  const next = { ...own, songs: (own.songs || []).filter(s => s.id !== id) };
  if (isDefault) next.hide = [...new Set([...(own.hide || []), id])];
  writeOwn(next);
  return { ok: true };
}
/** Where a song's sound is, for /api/focus/song (only songs on the list: a file of the person, or a made one). */
function songFile(root, id) {
  const s = read(root).songs.find(x => x.id === id);
  if (!s) return null;
  const f = s.kind === 'file' ? s.path : s.kind === 'el' ? path.join(songDir(), s.file) : null;
  return f && fs.existsSync(f) && fs.statSync(f).isFile() ? f : null;
}

/**
 * A new song from ElevenLabs (music): the key's NAME comes from the defaults, its value from the project's .env.
 * The mp3 lands in ~/.trinity/fokus/songs/ and the song on the person's list.
 */
async function generate(root, { name, prompt, seconds } = {}, { fetchFn = fetch } = {}) {
  const d = defaults(root).elevenlabs, keyName = d.key || 'ELEVENLABS_API_KEY';
  const key = require('./env-file').values(root, [keyName])[keyName];
  if (!key) return { ok: false, error: 'key', key: keyName };
  const title = String(name || '').trim().slice(0, 80) || 'Lofi ' + new Date().toISOString().slice(0, 16).replace('T', ' ');
  const ask = String(prompt || d.prompt || '').slice(0, 600);
  const ms = Math.min(300, Math.max(10, Math.round(+seconds || d.seconds || 120))) * 1000;
  let r;
  try { r = await fetchFn(d.url, { method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' }, body: JSON.stringify({ prompt: ask, music_length_ms: ms }), signal: AbortSignal.timeout(240000) }); }
  catch { return { ok: false, error: 'net' }; }
  if (!r.ok) {
    let detail = ''; try { detail = JSON.stringify(await r.json()).slice(0, 300); } catch { /* not JSON */ }
    return { ok: false, error: r.status === 401 || r.status === 403 ? 'key' : 'http', detail: (r.status + ' ' + detail).split(key).join('***') };
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000) return { ok: false, error: 'empty' };
  const id = slug(title) + '-' + Date.now().toString(36);
  fs.mkdirSync(songDir(), { recursive: true });
  fs.writeFileSync(path.join(songDir(), id + '.mp3'), buf);
  saveSong(root, { id, name: title, kind: 'el', file: id + '.mp3', prompt: ask });
  return { ok: true, id, name: title, size: buf.length };
}

// ── the clock ──

let state = null, timer = null, tell = () => {};
const minutes = (p, phase) => (phase === 'focus' ? p.focus : phase === 'short' ? p.short : p.long);
/**
 * Who hears about changes (engine/ui.js: the live event to every page): fn(state, ended) — ended only when a
 * phase is over: { ended, by: 'clock' | 'skip', tone, phase, round, profile, last, at }. tone = which of the
 * person's tones sounds (done when the last round's focus is over).
 */
function onChange(fn) { tell = fn; }
/** The Hooks a phase end fires (Einstellungen › Übersicht: Hook → Bedingung → Aktion). */
const HOOKS = ['fokus:fokus-ende', 'fokus:pause-beginn', 'fokus:pause-ende', 'fokus:fertig'];
function hooksOf(ev) {
  if (!ev) return [];
  if (ev.ended === 'focus') return ['fokus:fokus-ende', 'fokus:pause-beginn', ...(ev.last ? ['fokus:fertig'] : [])];
  return ['fokus:pause-ende'];
}
function profileOf(root, id) { const all = read(root); return all.profiles.find(p => p.id === (id || all.active)) || all.profiles[0] || null; }

/** What every page and Trinity see now. */
function now(root) {
  if (!state) { const p = profileOf(root); return { profile: p ? p.id : '', phase: 'focus', round: 1, running: false, left: p ? p.focus * 60000 : 0, song: 0, idle: true, at: Date.now() }; }
  const left = state.running ? Math.max(0, state.endsAt - Date.now()) : state.left;
  return { profile: state.profile, phase: state.phase, round: state.round, running: state.running, left, endsAt: state.running ? state.endsAt : null, song: state.song, idle: false, more: !!state.prev, at: Date.now() };
}
function arm(root) {
  clearTimeout(timer);
  if (state && state.running) timer = setTimeout(() => { const ev = next(root, 'clock'); tell(now(root), ev); }, Math.max(0, state.endsAt - Date.now()) + 50);
  if (timer && timer.unref) timer.unref();
}
/** On to the next phase; → what ended. With „Nächste Phase erst nach Klick“ the clock then waits. */
function next(root, by = 'skip') {
  const p = profileOf(root, state.profile);
  if (!p) return null;
  const ended = state.phase, round = state.round, last = ended === 'focus' && state.round >= p.rounds;
  state.prev = { phase: state.phase, round: state.round, song: state.song };
  if (state.phase === 'focus') state.phase = last ? 'long' : 'short';
  else { state.round = state.phase === 'long' ? 1 : state.round + 1; state.phase = 'focus'; state.song = (state.song + 1) % 1000; }   // song: a counter, each phase list takes it modulo its length
  const ms = minutes(p, state.phase) * 60000;
  state.endsAt = Date.now() + ms; state.left = ms;
  if (by === 'clock' && read(root).prefs.anzeige.wait) state.running = false;
  arm(root);
  return { ended, by, tone: last ? 'done' : ended, phase: state.phase, round: state.round, endedRound: round, last, profile: p.id, at: new Date().toISOString() };
}

/**
 * start · pause · resume · skip · reset · stop · more; start may name a profile.
 * more („Noch 5 Minuten“): back into the phase that just ended, for `minutes` more.
 */
function control(root, what, { profile = '', minutes: more = 5 } = {}) {
  let ev = null;
  if (what === 'start') {
    const p = profileOf(root, profile);
    if (!p) return { ok: false, error: 'missing' };
    if (profile) setActive(root, p.id);
    state = { profile: p.id, phase: 'focus', round: 1, running: true, endsAt: Date.now() + p.focus * 60000, left: p.focus * 60000, song: 0 };
    // „Board leeren: bei jedem Start“ — a new board for this start
    if (read(root).prefs.board.clear === 'start') writeOwn({ ...(readJson(file()) || {}), boardSession: Date.now().toString(36) });
  } else if (!state) return { ok: false, error: 'idle' };
  else if (what === 'pause') { if (state.running) { state.left = Math.max(0, state.endsAt - Date.now()); state.running = false; } }
  else if (what === 'resume') { if (!state.running) { state.endsAt = Date.now() + state.left; state.running = true; } }
  else if (what === 'skip') ev = next(root, 'skip');
  else if (what === 'reset') { const p = profileOf(root, state.profile); const ms = minutes(p, state.phase) * 60000; state.left = ms; state.endsAt = Date.now() + ms; }
  else if (what === 'more') {
    if (!state.prev) return { ok: false, error: 'nomore' };
    const ms = clamp(more, [1, 60], 5) * 60000;
    Object.assign(state, state.prev, { running: true, endsAt: Date.now() + ms, left: ms }); delete state.prev;
  }
  else if (what === 'stop') { state = null; clearTimeout(timer); }
  else return { ok: false, error: 'what' };
  arm(root);
  const s = now(root);
  tell(s, ev);
  return { ok: true, state: s };
}

module.exports = {
  PHASES, HOOKS, TONES, CHOICES, RANDOM, defaults, read, saveProfile, removeProfile, setActive, savePlaylist, removePlaylist, saveSong, removeSong, songFile, generate,
  cleanPrefs, savePrefs, toneFile, board, boardPut, boardRemove, now, control, onChange, hooksOf, file,
};
