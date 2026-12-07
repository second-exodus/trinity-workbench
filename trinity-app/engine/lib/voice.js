'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');

const paths = require('./paths').paths;
const ai = require('./ai');
const envFile = require('./env-file');
const i18n = require('./i18n');

/**
 * Trinity's voice (Einstellungen › Trinity › Sprache; design entwicklung/design/trinity-chat-ausbau.html, C6B).
 * Two ways, chosen by the person:
 *
 *   parts     hear → think → speak, each on its own:
 *               hear   the browser's speech recognition, or an OpenAI-compatible connection (transcription)
 *               think  the chat's connection, or one set here (e.g. Claude Haiku over the API)
 *               speak  the browser's voices, an OpenAI-compatible connection (text to speech), or ElevenLabs
 *                      (via 'elevenlabs', the person's own key; engine/lib/voice-eleven.js)
 *   realtime  one model hears, thinks and speaks (OpenAI Realtime over WebRTC): the server asks for a
 *             short-lived key with the connection's own key, the page talks to the provider directly with it
 *
 * A file of the person's own, never in a project:   ~/.trinity/voice.json   (only what differs)
 * Defaults, models, voices and the providers' paths come with the program (setup/ai/voice.json).
 * Keys stay on the server: only their NAME is in the connection, the value is read from the .env here.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const file = () => path.join(home(), 'voice.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
const CONN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MODES = ['parts', 'realtime'];
const VOICE_ID = /^[A-Za-z0-9]{10,40}$/;

function defaults(root) {
  const d = readJson(path.join(paths(root).setupDir, 'ai', 'voice.json')) || {};
  return { settings: d.settings || {}, choices: d.choices || {}, paths: d.paths || {}, welcome: d.welcome || {} };
}

/**
 * Only known keys with plausible values; 'browser' or a connection id for hear/speak, and for speak also
 * 'elevenlabs' with its voice (an ElevenLabs id), model and the voice's name as the account shows it.
 */
function clean(input) {
  const o = isObj(input) ? input : {}, out = {};
  if (MODES.includes(o.mode)) out.mode = o.mode;
  const part = (x, keys) => {
    if (!isObj(x)) return null;
    const r = {};
    for (const k of keys) {
      if (x[k] === undefined || x[k] === null) continue;
      const v = String(x[k]).trim();
      // 'elevenlabs' only speaks (it has no ear): only the speak part has elVoice
      if (k === 'via') { if (v === 'browser' || (v === 'elevenlabs' ? keys.includes('elVoice') : CONN.test(v))) r.via = v; }
      else if (k === 'elVoice') { if (v === '' || VOICE_ID.test(v)) r.elVoice = v; }
      else if (k === 'elName') { if (v.length <= 80 && !/[\x00-\x1f]/.test(v)) r.elName = v; }
      else if (k === 'conn') { if (v === '' || CONN.test(v)) r.conn = v; }
      else if (k === 'browserVoice') { if (v.length <= 160 && !/[\x00-\x1f]/.test(v)) r.browserVoice = v; }   // a browser voice's name, '' = chosen by Trinity
      else if (v === '' || MODEL.test(v)) r[k] = v;
    }
    return r;
  };
  const p = {
    hear: part(o.hear, ['via', 'model']),
    think: part(o.think, ['conn', 'model']),
    speak: part(o.speak, ['via', 'model', 'voice', 'browserVoice', 'elModel', 'elVoice', 'elName']),
    realtime: part(o.realtime, ['conn', 'model', 'voice', 'transcribe']),
  };
  for (const [k, v] of Object.entries(p)) if (v && Object.keys(v).length) out[k] = v;
  return out;
}

function merged(root) {
  const d = defaults(root).settings, own = clean(readJson(file()) || {});
  const s = { mode: own.mode || d.mode || 'parts' };
  for (const k of ['hear', 'think', 'speak', 'realtime']) s[k] = { ...(d[k] || {}), ...(own[k] || {}) };
  // "realtime" without a connection chosen: the first that can (OpenAI-compatible) — before, the page fell back
  // to hear/think/speak in silence and answered with the chat's connection instead
  if (s.mode === 'realtime' && !s.realtime.conn) {
    const c = ai.view(root).connections.find(x => x.via === 'openai-compatible');
    if (c) s.realtime.conn = c.id;
  }
  return { own, settings: s };
}

/**
 * For the page: the settings, the choices, which connections can do what (with their key state), and whether the
 * ElevenLabs key is in the .env (its name only, never the value).
 */
function read(root) {
  const d = defaults(root), { own, settings } = merged(root);
  const conns = ai.view(root).connections.map(c => ({ id: c.id, name: c.name, via: c.via, status: c.state.status, models: c.models || [], model: c.model || '' }));
  return { path: file(), own, settings, choices: d.choices, conns, audio: conns.filter(c => c.via === 'openai-compatible').map(c => c.id), eleven: require('./voice-eleven').state(root) };
}

/** Saves only what differs from the defaults. */
function write(root, settings) {
  const own = clean(settings), d = defaults(root).settings;
  if (own.mode === d.mode) delete own.mode;
  for (const k of ['hear', 'think', 'speak', 'realtime']) {
    if (!own[k]) continue;
    for (const [x, v] of Object.entries(own[k])) if (v === ((d[k] || {})[x] ?? '')) delete own[k][x];
    if (!Object.keys(own[k]).length) delete own[k];
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(own, null, 2) + '\n', 'utf8');
  return { ok: true, ...read(root) };
}

// ── talking to the provider ──

/** The connection for audio and its key; { error } if it is not one or the key is missing. */
function audioConn(root, id) {
  const c = ai.find(root, id);
  if (!c) return { error: 'conn' };
  if (c.via !== 'openai-compatible') return { error: 'via' };
  const vals = c.key ? envFile.values(root, [c.key]) : {};
  if (c.key && !vals[c.key]) return { error: 'key' };
  return { conn: c, base: String(c.url || '').replace(/\/+$/, ''), auth: c.key ? { Authorization: 'Bearer ' + vals[c.key] } : {}, secret: vals[c.key] || '' };
}
const hide = (text, secret) => { let s = String(text ?? ''); if (secret && secret.length > 3) s = s.split(secret).join('***'); return s.slice(0, 400); };
async function fail(r, secret) {
  let detail = '';
  try { const j = await r.json(); detail = (j.error && (j.error.message || j.error.code)) || ''; } catch { /* no JSON */ }
  return { ok: false, error: r.status === 401 || r.status === 403 ? 'key' : r.status === 429 ? 'limit' : 'http', detail: hide(`${r.status} ${detail}`.trim(), secret) };
}
const base2 = lang => String(lang || '').slice(0, 2).toLowerCase();
const say = (lang, key, vars) => { const t = i18n.translator(i18n.LANGS.includes(base2(lang)) ? base2(lang) : i18n.DEFAULT_LANG); const s = t(key, vars); return s === key ? '' : s; };

/**
 * Text → speech (mp3). sample 'realtime': the realtime conversation's voice, to listen to it in the settings —
 * through its connection and the speech model (the realtime voices are the same names there).
 */
async function speak(root, { text, lang, sample } = {}, { fetchFn = fetch } = {}) {
  const input = String(text || '').trim().slice(0, 4000);
  if (!input) return { ok: false, error: 'empty' };
  const { settings } = merged(root), d = defaults(root);
  const s = sample === 'realtime' ? { ...settings.speak, via: settings.realtime.conn, voice: settings.realtime.voice } : settings.speak;
  if (s.via === 'elevenlabs') return require('./voice-eleven').speak(root, { text: input, voice: s.elVoice, model: s.elModel }, { fetchFn });
  const a = audioConn(root, s.via);
  if (a.error) return { ok: false, error: a.error };
  const body = { model: s.model, voice: s.voice, input, response_format: 'mp3' };
  const style = say(lang, 'vo.style');
  if (style && /gpt-4o/.test(s.model)) body.instructions = style;
  try {
    const r = await fetchFn(a.base + (d.paths.speak || '/audio/speech'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...a.auth }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    if (!r.ok) return fail(r, a.secret);
    return { ok: true, audio: Buffer.from(await r.arrayBuffer()), mime: r.headers.get('content-type') || 'audio/mpeg' };
  } catch (e) { return { ok: false, error: 'net', detail: hide(e.message, a.secret) }; }
}

/** Speech (a recording from the page, base64) → text. */
async function hear(root, { data, mime, lang } = {}, { fetchFn = fetch } = {}) {
  const buf = Buffer.from(String(data || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (buf.length < 200) return { ok: false, error: 'empty' };
  const { settings } = merged(root), s = settings.hear, d = defaults(root);
  const a = audioConn(root, s.via);
  if (a.error) return { ok: false, error: a.error };
  const type = /^audio\/[a-z0-9.+-]+/i.test(String(mime || '')) ? String(mime).split(';')[0] : 'audio/webm';
  const ext = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[type] || 'webm';
  const form = new FormData();
  form.append('file', new Blob([buf], { type }), 'speech.' + ext);
  form.append('model', s.model);
  if (base2(lang)) form.append('language', base2(lang));
  try {
    const r = await fetchFn(a.base + (d.paths.hear || '/audio/transcriptions'), { method: 'POST', headers: { ...a.auth }, body: form, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return fail(r, a.secret);
    const j = await r.json();
    return { ok: true, text: String(j.text || '').trim() };
  } catch (e) { return { ok: false, error: 'net', detail: hide(e.message, a.secret) }; }
}

/**
 * A short-lived key for a realtime conversation. The page connects with it straight to the provider
 * (WebRTC, `call`); the connection's own key never leaves the server.
 * purpose 'setup': the setup's voice mode — always realtime (also when the voice mode is "parts"), on the chosen
 * connection or else the first OpenAI-compatible one; she only reads the step's question aloud and never answers
 * by herself (create_response false): the page asks her to speak and takes what the person said as the answer.
 */
async function realtime(root, { lang, name, purpose = '' } = {}, { fetchFn = fetch } = {}) {
  const { settings } = merged(root), s = { ...settings.realtime }, d = defaults(root);
  const setup = purpose === 'setup';
  if (setup && !s.conn) { const c = ai.view(root).connections.find(x => x.via === 'openai-compatible'); if (c) s.conn = c.id; }
  const a = audioConn(root, s.conn);
  if (a.error) return { ok: false, error: a.error };
  // how she talks, then what she knows about the project — the same as every text chat gets (ai-know.js) — and her
  // reading tools (voice-tools.js: files of the project, Trinity's puzzles; the page runs them)
  let know = '', tools = [];
  try { know = require('./ai-know').knowledge(root, { toolsKey: 'none' }); } catch { /* no project yet */ }
  try { tools = require('./voice-tools').defs(root); } catch { /* none */ }
  // what she can do comes right after who she is: at the end of the long project text she lost sight of it
  const instructions = [say(lang, setup ? 'vo.setup.instructions' : 'vo.instructions', { name: String(name || '').slice(0, 60) }),
    tools.length ? say(lang, 'ai.know.voicetools') : '', know].filter(Boolean).join('\n\n');
  const session = { type: 'realtime', model: s.model, instructions,
    audio: { input: { turn_detection: { type: 'semantic_vad', ...(setup ? { create_response: false } : {}) } }, output: { voice: s.voice } },
    ...(tools.length ? { tools, tool_choice: 'auto' } : {}) };
  if (s.transcribe) session.audio.input.transcription = { model: s.transcribe, ...(base2(lang) ? { language: base2(lang) } : {}) };
  try {
    const r = await fetchFn(a.base + (d.paths.realtimeKey || '/realtime/client_secrets'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...a.auth }, body: JSON.stringify({ session }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) return fail(r, a.secret);
    const j = await r.json();
    const key = j.value || (j.client_secret && j.client_secret.value) || '';
    if (!key) return { ok: false, error: 'http', detail: 'no key' };
    return { ok: true, key, expires: j.expires_at || null, call: a.base + (d.paths.realtimeCall || '/realtime/calls'), model: s.model };
  } catch (e) { return { ok: false, error: 'net', detail: hide(e.message, a.secret) }; }
}

module.exports = { file, defaults, clean, merged, read, write, speak, hear, realtime };
