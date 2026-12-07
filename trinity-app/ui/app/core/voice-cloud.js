import { reactive } from 'vue';
import { api } from './api.js';
import { I18n, t as tr } from './i18n.js';
import { listen, speaker, speakable, canListen, voicePrefs } from './voice.js';
import { play } from './sounds.js';

/**
 * Trinity's voice beyond the browser (engine/lib/voice.js; Einstellungen › Trinity › Sprache, C6B).
 * What the person chose decides which way each step goes:
 *
 *   hearing()    'browser' → voice.js listen();  a connection → record here, transcribe on the server
 *   speaking()   'browser' → voice.js speaker(); a connection or 'elevenlabs' → each sentence as mp3 from the
 *                server, the next one fetched while this one plays
 *   realtime()   OpenAI Realtime over WebRTC: a short-lived key from the server, then the page talks to
 *                the provider directly (the microphone goes in, her voice and both transcripts come out)
 *
 * Keys never reach the page: the server reads them from the .env, the realtime key lives about a minute.
 */

// error: the last load failed — the values shown are the defaults (the settings page says so)
// eleven: the ElevenLabs key's name and whether it is in the .env (never its value; core/voice-eleven.js)
export const voiceStore = reactive({ ready: false, error: false, settings: { mode: 'parts', hear: { via: 'browser' }, speak: { via: 'browser' }, think: {}, realtime: {} }, choices: {}, conns: [], audio: [], path: '', eleven: { key: 'ELEVENLABS_API_KEY', set: false } });

export async function loadVoice() {
  try { Object.assign(voiceStore, await api.voice(), { ready: true, error: false }); } catch { voiceStore.ready = true; voiceStore.error = true; }
  prefs();
  return voiceStore;
}
export async function saveVoice(settings) {
  const r = await api.voiceSave(settings);
  if (r.ok) { Object.assign(voiceStore, r); prefs(); }
  return r;
}
// the browser voice: the chosen one, else a woman's (the name lists come with the program)
function prefs() {
  const c = voiceStore.choices || {};
  Object.assign(voicePrefs, { name: (voiceStore.settings.speak || {}).browserVoice || '', female: c.browserFemale || [], male: c.browserMale || [] });
}

const lang = () => I18n.state.lang || 'en';
export const canRecord = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
const cloudHear = () => voiceStore.settings.hear && voiceStore.settings.hear.via && voiceStore.settings.hear.via !== 'browser';
const cloudSpeak = () => voiceStore.settings.speak && voiceStore.settings.speak.via && voiceStore.settings.speak.via !== 'browser';
/** A connected voice (not the browser's): the drawing board speaks only with one of those. */
export const hasVoice = () => !!cloudSpeak();
export const isRealtime = () => voiceStore.settings.mode === 'realtime' && !!(voiceStore.settings.realtime || {}).conn;
/** Can the microphone be used at all with what is chosen? */
export const canHear = () => (isRealtime() || cloudHear() ? canRecord() : canListen());

/** The level of a microphone stream, 0…1, sampled when asked. */
function meter(stream) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize);
  return { level() { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.sqrt(s / buf.length); }, close() { ctx.close().catch(() => {}); } };
}

/**
 * Record and transcribe on the server. With `once` it stops itself after a pause that follows speech
 * (and gives up after a while without any); without, it records until stop().
 * Same shape as voice.js listen(): onText(interim, final), onEnd(reason).
 */
function record({ once = false, onText, onEnd, onLevel } = {}) {
  let stopped = false, rec = null, stream = null, m = null, timer = null, heard = false, reason = once ? 'pause' : 'stopped';
  const end = r => { if (onEnd) { const f = onEnd; onEnd = null; f(r); } };
  const halt = r => { reason = r; try { if (rec && rec.state !== 'inactive') rec.stop(); } catch { /* done */ } };
  (async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { return end('error:not-allowed'); }
    if (stopped) { stream.getTracks().forEach(x => x.stop()); return end('stopped'); }
    const parts = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    rec.onstop = async () => {
      clearInterval(timer); if (m) m.close(); stream.getTracks().forEach(x => x.stop());
      if (!heard) return end(reason === 'quiet' ? 'pause' : reason);   // nothing said: nothing to send
      onText && onText('…', '');
      const blob = new Blob(parts, { type: rec.mimeType || 'audio/webm' });
      const data = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(''); fr.readAsDataURL(blob); });
      try {
        const r = await api.voiceHear({ data, mime: blob.type, lang: lang() });
        if (!r.ok) return end('error:' + (r.error || 'http') + (r.detail ? ':' + r.detail : ''));
        onText && onText('', r.text || '');
        end(reason);
      } catch { end('error:net'); }
    };
    m = meter(stream);
    let quiet = 0, waited = 0;
    const STEP = 100;
    timer = setInterval(() => {
      const lv = m.level(); if (onLevel) onLevel(lv);
      if (lv > 0.02) { heard = true; quiet = 0; } else quiet += STEP;
      waited += STEP;
      if (once && heard && quiet > 1100) halt('pause');            // a pause after speech: done
      else if (once && !heard && waited > 15000) halt('quiet');    // nothing for a while: start over
      else if (waited > 120000) halt(reason);                      // never longer than two minutes
    }, STEP);
    rec.start(250);
  })();
  return { stop() { stopped = true; if (rec && rec.state !== 'inactive') halt('stopped'); else if (!rec) { /* the microphone is still opening: end() follows */ } else end('stopped'); } };
}

/**
 * Listen the chosen way. The microphone going on sounds „zuhoeren“ (core/sounds.js), not when it only opens again right
 * after it closed (voice mode listens on after a silence; the browser ends its recognition by itself).
 */
let heardEnd = 0;
export function hearing(opts = {}) {
  if (Date.now() - heardEnd > 2000) play('zuhoeren');
  const onEnd = opts.onEnd;
  const o = { ...opts, onEnd: r => { heardEnd = Date.now(); if (onEnd) onEnd(r); } };
  return cloudHear() ? record(o) : listen(o);
}

/**
 * Read aloud through the server (mp3 per sentence), same shape as voice.js speaker(): feed/finish/stop.
 * Sentences are fetched as soon as they are complete, played one after the other.
 */
function cloudSpeaker({ onSentence, onSentenceEnd, onIdle, onError } = {}) {
  let said = 0, done = false, stopped = false, playing = false, audio = null;
  const queue = [];   // { text, blob: Promise }
  const ctl = new AbortController();
  function add(t) {
    const s = speakable(t); if (!s) return;
    queue.push({ text: s, blob: api.voiceSpeak({ text: s, lang: lang() }, ctl.signal).catch(e => ({ ok: false, error: e.name === 'AbortError' ? 'aborted' : 'net' })) });
    if (!playing) next();
  }
  async function next() {
    if (stopped) return;
    const item = queue.shift();
    if (!item) { playing = false; if (done && onIdle) onIdle(); return; }
    playing = true;
    const r = await item.blob;
    if (stopped) return;
    if (!r.ok) { if (r.error !== 'aborted' && onError) onError(r); return next(); }
    const url = URL.createObjectURL(r.blob);
    audio = new Audio(url);
    // the mouth gets the sound's length: the words are spread over it
    audio.onplay = () => onSentence && onSentence(item.text, { duration: Number.isFinite(audio.duration) ? audio.duration : 0 });
    audio.onended = audio.onerror = () => { URL.revokeObjectURL(url); audio = null; if (onSentenceEnd) onSentenceEnd(); next(); };
    audio.play().catch(() => { URL.revokeObjectURL(url); audio = null; next(); });
  }
  return {
    feed(text) {
      const s = String(text || ''), rest = s.slice(said);
      const m = rest.match(/^[\s\S]*[.!?…:](?=\s)|^[\s\S]*\n\n/);
      if (m && m[0].trim().length > 1) { add(m[0]); said += m[0].length; }
    },
    finish(text) { done = true; const rest = String(text || '').slice(said); said = String(text || '').length; if (rest.trim()) add(rest); else if (!playing && onIdle) onIdle(); },
    stop() { stopped = true; ctl.abort(); queue.length = 0; if (audio) { audio.pause(); audio = null; } },
  };
}

/** The realtime voice once, to listen to it in the settings (engine/lib/voice.js → speak, sample). */
export function sampleRealtime(text, { onIdle, onError } = {}) {
  const ctl = new AbortController();
  let audio = null;
  api.voiceSpeak({ text, lang: lang(), sample: 'realtime' }, ctl.signal).then(r => {
    if (ctl.signal.aborted) return;
    if (!r.ok) { if (onError) onError(r); return; }
    const url = URL.createObjectURL(r.blob);
    audio = new Audio(url);
    audio.onended = audio.onerror = () => { URL.revokeObjectURL(url); audio = null; if (onIdle) onIdle(); };
    audio.play().catch(() => { if (onIdle) onIdle(); });
  }).catch(() => { if (!ctl.signal.aborted && onError) onError({ error: 'net' }); });
  return { stop() { ctl.abort(); if (audio) { audio.pause(); audio = null; } } };
}

/** Read aloud the chosen way. */
export function speaking(opts) { return cloudSpeak() ? cloudSpeaker(opts) : speaker(opts); }

/**
 * A realtime conversation. Events for the page:
 *   onState('connect' | 'listen' | 'wait' | 'speak' | 'work')   work: she looks something up with a tool
 *   onUser(itemId, text, final)      what the person said (the transcript comes a moment later)
 *   onAnswer(itemId, text, final)    what she says, as it comes
 *   onTurn()                         an answer is over (save the chat)
 *   onError(code, detail)
 * history: earlier messages [{ role, content }] she should know.
 * purpose 'setup': she answers nothing by herself; say(text) has her speak exactly that (the setup's question).
 * onTool(name, args): a tool the page does itself (start_setup) → its answer, or undefined to ask the workbench.
 */
export function realtime({ history = [], purpose = '', onState, onUser, onAnswer, onTurn, onError, onTool } = {}) {
  let pc = null, dc = null, stream = null, closed = false;
  const audio = new Audio(); audio.autoplay = true;
  const said = {}, heard = {};
  // her sound plays on after the answer is computed: 'speak' lasts from the first to the last of it (WebRTC tells both)
  let playing = false, ready = false, waiting = '';
  const fail = (code, detail) => { if (!closed && onError) onError(code, detail || ''); stop(); };
  function stop() {
    closed = true;
    try { if (dc) dc.close(); } catch { /* closed */ }
    try { if (pc) pc.close(); } catch { /* closed */ }
    if (stream) stream.getTracks().forEach(x => x.stop());
    audio.srcObject = null;
  }
  function on(e) {
    switch (e.type) {
      case 'input_audio_buffer.speech_started': onState && onState('listen'); if (onUser) onUser(e.item_id, '', false); break;
      case 'input_audio_buffer.speech_stopped': onState && onState('wait'); break;
      case 'conversation.item.input_audio_transcription.delta': heard[e.item_id] = (heard[e.item_id] || '') + (e.delta || ''); onUser && onUser(e.item_id, heard[e.item_id], false); break;
      case 'conversation.item.input_audio_transcription.completed': heard[e.item_id] = e.transcript || heard[e.item_id] || ''; onUser && onUser(e.item_id, heard[e.item_id], true); break;
      case 'output_audio_buffer.started': playing = true; onState && onState('speak'); break;
      case 'output_audio_buffer.stopped': case 'output_audio_buffer.cleared': playing = false; onState && onState('listen'); break;
      case 'response.output_audio_transcript.delta': onState && onState('speak'); said[e.item_id] = (said[e.item_id] || '') + (e.delta || ''); onAnswer && onAnswer(e.item_id, said[e.item_id], false); break;
      case 'response.output_audio_transcript.done': said[e.item_id] = e.transcript || said[e.item_id] || ''; onAnswer && onAnswer(e.item_id, said[e.item_id], true); break;
      case 'response.done': if (!playing) onState && onState('listen'); onTurn && onTurn(); break;
      // she looks something up (engine/lib/voice-tools.js, reading only): run it, give her the answer, let her go on
      case 'response.function_call_arguments.done': useTool(e); break;
      case 'error': if (onError) onError('realtime', (e.error && (e.error.message || e.error.code)) || ''); break;
      default: break;
    }
  }
  (async () => {
    onState && onState('connect');
    let k;
    try { k = await api.voiceRealtime({ lang: lang(), ...(purpose ? { purpose } : {}) }); } catch (e) { return fail('net', e.message); }
    if (closed) return;
    if (!k.ok) return fail(k.error || 'http', k.detail);
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { return fail('mic'); }
    if (closed) { stream.getTracks().forEach(x => x.stop()); return; }
    pc = new RTCPeerConnection();
    pc.ontrack = e => { audio.srcObject = e.streams[0]; };
    pc.addTrack(stream.getTracks()[0], stream);
    dc = pc.createDataChannel('oai-events');
    dc.onmessage = m => { try { on(JSON.parse(m.data)); } catch { /* not for us */ } };
    dc.onopen = () => {
      // what was said before in this chat, so she knows it (text only, the last few turns)
      for (const h of history.slice(-12)) {
        const text = speakable(h.content).slice(0, 2000); if (!text) continue;
        const user = h.role === 'user';
        dc.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'message', role: user ? 'user' : 'assistant', content: [{ type: user ? 'input_text' : 'output_text', text }] } }));
      }
      ready = true;
      if (waiting) { const w = waiting; waiting = ''; say(w); }
      else { play('zuhoeren'); onState && onState('listen'); }
    };
    pc.onconnectionstatechange = () => { if (['failed', 'disconnected'].includes(pc.connectionState)) fail('net', pc.connectionState); };
    try {
      const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      const r = await fetch(k.call, { method: 'POST', body: offer.sdp, headers: { Authorization: 'Bearer ' + k.key, 'Content-Type': 'application/sdp' } });
      if (!r.ok) return fail(r.status === 401 ? 'key' : 'http', String(r.status));
      await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
    } catch (e) { fail('net', e.message); }
  })();
  async function useTool(e) {
    onState && onState('work');
    let args = {};
    try { args = JSON.parse(e.arguments || '{}'); } catch { /* none */ }
    let out;
    try { out = (onTool && await onTool(e.name, args)) || await api.voiceTool(e.name, args); } catch (x) { out = { error: x.message }; }
    if (closed || !dc || dc.readyState !== 'open') return;
    dc.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: e.call_id, output: JSON.stringify(out).slice(0, 20000) } }));
    dc.send(JSON.stringify({ type: 'response.create' }));
  }
  // her words exactly: one answer with only this text, as the response's own instructions
  function say(text) {
    const t = speakable(text); if (!t || closed) return;
    if (!ready) { waiting = t; return; }
    dc.send(JSON.stringify({ type: 'response.create', response: { instructions: tr('vo.setup.say', { text: t }) } }));
  }
  return { stop, say, model: () => (voiceStore.settings.realtime || {}).model || '' };
}
