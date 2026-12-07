'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');

const envFile = require('./env-file');

/**
 * ElevenLabs as a way for Trinity to speak (Einstellungen › Trinity › Stimme, and the setup step „Trinity eine
 * Stimme geben“; design trinity-design screens/setup/stimme-und-toene.html). Every person uses their own key:
 * ELEVENLABS_API_KEY in the project's .env, the same name and file as the Fokus songs (engine/lib/focus.js).
 * The key only ever goes from this engine to ElevenLabs: never to the page, never into another file, never into a
 * log or an answer (a provider's error text has it replaced by ***).
 *
 *   state     is a key there (its name, never its value)
 *   setKey    a key from the page into the .env
 *   voices    the person's own voices (GET /v1/voices) and the six chosen for Trinity (setup/ai/voice.json →
 *             choices.elevenVoices; library voices any account can use by their id), each with whether it has a sample
 *   preview   a voice's sample: its preview_url at ElevenLabs (free), fetched here, kept in ~/.trinity/voice/previews
 *   speak     text → mp3 (POST /v1/text-to-speech/{voice}) in the chosen voice and model (A multilingual v2, B v3)
 *   welcome   „Welcome to Trinity.“ in the chosen voice for Trinity erwacht (ui/app/components/TrinityAwake.js), made
 *             once and kept in ~/.trinity/voice/welcome; the voice the program ships (sounds/welcome.mp3) needs no call
 *   route     the routes /api/voice/eleven/* and /api/voice/welcome (engine/ui.js), testable without a server
 *
 * Addresses, paths and the hosts a sample may come from: setup/ai/voice.json → paths.eleven, not the code.
 */

const VOICE_ID = /^[A-Za-z0-9]{10,40}$/;
// printable, no spaces or line breaks: a key can never become a second line of the .env
const KEY_OK = /^[\x21-\x7e]{8,200}$/;
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const dir = (...p) => path.join(home(), 'voice', ...p);

/** What the program says about ElevenLabs (setup/ai/voice.json). */
function conf(root) {
  const d = require('./voice').defaults(root);
  const e = d.paths.eleven || {};
  return {
    keyName: e.key || 'ELEVENLABS_API_KEY',
    base: String(e.base || 'https://api.elevenlabs.io').replace(/\/+$/, ''),
    path: { speak: e.speak || '/v1/text-to-speech/{voice}', voices: e.voices || '/v1/voices', voice: e.voice || '/v1/voices/{voice}', shared: e.shared || '/v1/shared-voices' },
    hosts: e.sampleHosts || [],
    models: (d.choices.elevenModels || []).map(m => m.id).filter(Boolean),
    voices: (d.choices.elevenVoices || []).filter(v => VOICE_ID.test(String(v.id || ''))),
    welcome: d.welcome || {},
  };
}
const keyOf = root => { const c = conf(root); return { name: c.keyName, value: envFile.values(root, [c.keyName])[c.keyName] || '' }; };
const hide = (text, secret) => { let s = String(text ?? ''); if (secret && secret.length > 3) s = s.split(secret).join('***'); return s.slice(0, 300); };
const isMp3 = b => b.length > 3 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));
const clip = (v, n) => String(v ?? '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, n);

/** The provider said no: what kind of no, with its words (never the key). */
async function fail(r, secret) {
  let status = '', msg = '';
  try {
    const d = (await r.json()).detail;
    if (Array.isArray(d)) msg = d.map(x => x && x.msg).filter(Boolean).join('; ');
    else if (d && typeof d === 'object') { status = String(d.status || d.code || ''); msg = String(d.message || ''); }
    else if (typeof d === 'string') msg = d;
  } catch { /* no JSON */ }
  const error = /quota|credit|limit/i.test(status) || r.status === 429 ? 'limit'
    : /voice_not_found|voice_does_not_exist/.test(status) ? 'voice'
    : r.status === 401 || r.status === 403 ? 'key' : 'http';
  return { ok: false, error, detail: hide(`${r.status} ${msg || status}`.trim(), secret) };
}

/** Is a key there? Only its name goes to the page. */
function state(root) { const k = keyOf(root); return { key: k.name, set: !!k.value }; }

/** A key from the page into the project's .env (env-file.js: merged, mode 600). The answer never holds it. */
function setKey(root, value) {
  const v = String(value ?? '').trim();
  if (!KEY_OK.test(v)) return { ok: false, error: 'badkey' };
  try { envFile.write(root, { [keyOf(root).name]: v }); } catch { return { ok: false, error: 'write' }; }
  return { ok: true, ...state(root) };
}

// a voice's sample address as ElevenLabs gave it (this server run); the page only ever names the voice
const samples = new Map();
const keep = (id, url) => { if (VOICE_ID.test(String(id || '')) && typeof url === 'string' && url) samples.set(id, url); };
const cachedSample = id => fs.existsSync(dir('previews', id + '.mp3'));
const hasSample = id => samples.has(id) || cachedSample(id);
/** Only https, only the hosts setup/ai/voice.json names (a leading * = any subdomain). */
function allowed(url, hosts) {
  let u; try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const at = u.host + u.pathname;
  return hosts.some(h => {
    const i = h.indexOf('/'), host = h.slice(0, i < 0 ? h.length : i), rest = i < 0 ? '/' : h.slice(i);
    const hostOk = host.startsWith('*.') ? u.host.endsWith(host.slice(1)) : u.host === host;
    return hostOk && at.slice(u.host.length).startsWith(rest);
  });
}

/** One voice's details (free): its sample address. A library voice not in the account: found by its name. */
async function lookUp(c, key, v, fetchFn) {
  const headers = { 'xi-api-key': key, Accept: 'application/json' };
  try {
    const r = await fetchFn(c.base + c.path.voice.replace('{voice}', encodeURIComponent(v.id)), { headers, signal: AbortSignal.timeout(15000) });
    if (r.ok) { const j = await r.json(); keep(v.id, j.preview_url); if (samples.has(v.id)) return; }
  } catch { /* the library next */ }
  if (!v.name) return;
  try {
    const r = await fetchFn(c.base + c.path.shared + '?page_size=30&search=' + encodeURIComponent(v.name), { headers, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return;
    const hit = ((await r.json()).voices || []).find(x => x && x.voice_id === v.id);
    if (hit) keep(v.id, hit.preview_url);
  } catch { /* no sample, the voice can still be chosen */ }
}

/**
 * The voices to choose from: the six chosen for Trinity first, then the person's own (without those six).
 * Each: { id, name, labels?, sample } — sample: there is something to listen to.
 */
async function voices(root, { fetchFn = fetch } = {}) {
  const c = conf(root), k = keyOf(root);
  if (!k.value) return { ok: false, error: 'key' };
  let list;
  try {
    const r = await fetchFn(c.base + c.path.voices, { headers: { 'xi-api-key': k.value, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return fail(r, k.value);
    list = (await r.json()).voices;
  } catch (e) { return { ok: false, error: 'net', detail: hide(e.message, k.value) }; }
  if (!Array.isArray(list)) return { ok: false, error: 'http', detail: 'no list' };
  const own = [];
  for (const v of list) {
    if (!v || !VOICE_ID.test(String(v.voice_id || ''))) continue;
    keep(v.voice_id, v.preview_url);
    if (c.voices.some(x => x.id === v.voice_id)) continue;
    const l = v.labels || {};
    own.push({ id: v.voice_id, name: clip(v.name, 80) || v.voice_id, labels: { gender: clip(l.gender, 20), accent: clip(l.accent, 30), descriptive: clip(l.descriptive || l.description, 30) }, sample: hasSample(v.voice_id) });
  }
  const curated = [];
  for (const v of c.voices) {
    if (!hasSample(v.id)) await lookUp(c, k.value, v, fetchFn);
    curated.push({ key: v.key, id: v.id, name: v.name, sample: hasSample(v.id) });
  }
  return { ok: true, curated, own };
}

/** A voice's sample as mp3. Free: ElevenLabs' preview, never a text-to-speech call. Kept after the first time. */
async function preview(root, id, { fetchFn = fetch } = {}) {
  id = String(id || '');
  if (!VOICE_ID.test(id)) return { ok: false, error: 'id' };
  const f = dir('previews', id + '.mp3');
  if (fs.existsSync(f)) return { ok: true, audio: fs.readFileSync(f), mime: 'audio/mpeg' };
  const c = conf(root);
  if (!samples.has(id)) {
    const k = keyOf(root);
    if (!k.value) return { ok: false, error: 'key' };
    await lookUp(c, k.value, c.voices.find(v => v.id === id) || { id, name: '' }, fetchFn);
  }
  const url = samples.get(id);
  if (!url || !allowed(url, c.hosts)) return { ok: false, error: 'nosample' };
  try {
    // the sample is public: no key goes with it
    const r = await fetchFn(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { ok: false, error: 'http', detail: String(r.status) };
    if (r.url && !allowed(r.url, c.hosts)) return { ok: false, error: 'nosample' };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 200 || buf.length > 4e6 || !isMp3(buf)) return { ok: false, error: 'http', detail: 'no audio' };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, buf);
    return { ok: true, audio: buf, mime: 'audio/mpeg' };
  } catch { return { ok: false, error: 'net' }; }
}

/** Text → mp3 in a voice and model. An unknown model is never sent: the first (A) stands in. Costs characters. */
async function speak(root, { text, voice, model } = {}, { fetchFn = fetch } = {}) {
  const c = conf(root);
  const input = String(text || '').trim().slice(0, 3000);
  if (!input) return { ok: false, error: 'empty' };
  if (!VOICE_ID.test(String(voice || ''))) return { ok: false, error: 'voice' };
  const m = c.models.includes(model) ? model : c.models[0];
  const k = keyOf(root);
  if (!k.value) return { ok: false, error: 'key' };
  try {
    const r = await fetchFn(c.base + c.path.speak.replace('{voice}', encodeURIComponent(voice)), {
      method: 'POST', headers: { 'xi-api-key': k.value, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: input, model_id: m }), signal: AbortSignal.timeout(30000) });
    if (!r.ok) return fail(r, k.value);
    return { ok: true, audio: Buffer.from(await r.arrayBuffer()), mime: 'audio/mpeg' };
  } catch (e) { return { ok: false, error: 'net', detail: hide(e.message, k.value) }; }
}

// one making per file at a time: Trinity erwacht shown twice quickly must not pay twice
const making = new Map();
/**
 * „Welcome to Trinity.“ for Trinity erwacht in the voice the person chose. { ok: false, use: 'shipped' } whenever the
 * shipped file is the answer: speaking is not ElevenLabs, it is the shipped voice and model, or anything failed.
 */
async function welcome(root, opts = {}) {
  const { settings } = require('./voice').merged(root);
  const s = settings.speak || {}, c = conf(root), w = c.welcome;
  const shipped = extra => ({ ok: false, use: 'shipped', ...extra });
  if (s.via !== 'elevenlabs' || !VOICE_ID.test(String(s.elVoice || ''))) return shipped();
  const m = c.models.includes(s.elModel) ? s.elModel : c.models[0];
  if (s.elVoice === w.voice && m === w.model) return shipped();
  const f = dir('welcome', `${s.elVoice}-${m}.mp3`);
  if (fs.existsSync(f)) return { ok: true, audio: fs.readFileSync(f), mime: 'audio/mpeg' };
  if (!making.has(f)) {
    making.set(f, (async () => {
      const r = await speak(root, { text: w.text || 'Welcome to Trinity.', voice: s.elVoice, model: m }, opts);
      if (!r.ok) return shipped({ error: r.error });
      if (r.audio.length < 200 || !isMp3(r.audio)) return shipped({ error: 'http' });
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, r.audio);
      return { ok: true, audio: r.audio, mime: 'audio/mpeg' };
    })().finally(() => making.delete(f)));
  }
  return making.get(f);
}

/**
 * The routes (POST, JSON in). { status, json } or { status, audio, mime }; null: not one of these.
 *   /api/voice/eleven/key      { value }  → { ok, key, set }
 *   /api/voice/eleven/voices              → { ok, curated, own }
 *   /api/voice/eleven/preview  { id }     → mp3
 *   /api/voice/welcome                    → mp3, or { ok: false, use: 'shipped' }
 */
async function route(root, pathname, body = {}, opts = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const answer = r => ({ status: r.ok ? 200 : 400, json: r });
  if (pathname === '/api/voice/eleven/key') return answer(setKey(root, b.value));
  if (pathname === '/api/voice/eleven/voices') return answer(await voices(root, opts));
  if (pathname === '/api/voice/eleven/preview') { const r = await preview(root, b.id, opts); return r.ok ? { status: 200, audio: r.audio, mime: r.mime } : answer(r); }
  if (pathname === '/api/voice/welcome') { const r = await welcome(root, opts); return r.ok ? { status: 200, audio: r.audio, mime: r.mime } : { status: 200, json: { ok: false, use: 'shipped' } }; }
  return null;
}

module.exports = { state, setKey, voices, preview, speak, welcome, route, allowed, VOICE_ID };
