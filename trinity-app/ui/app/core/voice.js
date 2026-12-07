import { I18n } from './i18n.js';

/**
 * Speaking with Trinity (design entwicklung/design/trinity-chat-ausbau.html, packages C4 and C6A), with
 * what the browser has — no library:
 *   listen()   speech → text through the browser's speech recognition. Chrome sends the audio to Google,
 *              Edge to Microsoft; Firefox has none (canListen() is false, the button is greyed out).
 *   speak()    text → speech through the browser's own voices (speechSynthesis), in the app's language.
 * The language is the app's (I18n.state.lang); "de" becomes "de-DE" and so on, as the browser expects.
 */

const REGION = { de: 'de-DE', en: 'en-US', es: 'es-ES', fr: 'fr-FR', pt: 'pt-PT', it: 'it-IT', ru: 'ru-RU', tr: 'tr-TR', hi: 'hi-IN', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', ar: 'ar-SA' };
const tag = () => { const l = I18n.state.lang || 'en'; return l.includes('-') ? l : (REGION[l] || l); };
const Recognition = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;

export const canListen = () => !!Recognition();
export const canSpeak = () => 'speechSynthesis' in window;

/**
 * Listen until stop() (or, with `once`, until a pause after a sentence).
 *   onText(interim, final)  interim: what is being said right now; final: a finished piece
 *   onEnd(reason)           'stopped' | 'pause' | 'error:<code>'
 */
export function listen({ once = false, onText, onEnd } = {}) {
  const R = Recognition();
  if (!R) { onEnd && onEnd('error:unsupported'); return { stop() {} }; }
  const rec = new R();
  rec.lang = tag(); rec.interimResults = true; rec.continuous = !once; rec.maxAlternatives = 1;
  let stopped = false, reason = once ? 'pause' : 'stopped';
  rec.onresult = e => {
    let interim = '', final = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) final += r[0].transcript; else interim += r[0].transcript;
    }
    onText && onText(interim, final);
  };
  rec.onerror = e => { reason = 'error:' + (e.error || 'unknown'); };
  // the browser ends a long dictation by itself after a while: go on until stop() was pressed
  rec.onend = () => {
    if (!stopped && !once && !reason.startsWith('error')) { try { rec.start(); return; } catch { /* fall through */ } }
    onEnd && onEnd(reason);
  };
  try { rec.start(); } catch { onEnd && onEnd('error:start'); }
  return { stop() { stopped = true; reason = 'stopped'; try { rec.stop(); } catch { /* not running */ } } };
}

/** Text the way it should be heard: no code, no markdown signs, links as their words. */
export function speakable(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[#>|-]+\s*/gm, '')
    .replace(/[*_~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Which browser voice: `name` the one chosen in Einstellungen › Trinity › Sprache ('' = Trinity chooses);
 * female/male: parts of voice names (setup/ai/voice.json → choices) — the browser does not say whether a voice
 * is a woman's. Set by voice-cloud.js once the settings are loaded.
 */
export const voicePrefs = { name: '', female: [], male: [] };
// whole words only: "male" is not in "Female"
const words = s => ' ' + String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
const named = (v, list) => list.some(n => words(v.name).includes(words(n)));
/** The browser's voices for a language (de → de-DE, de-AT …). */
export function voicesFor(lang = tag()) {
  const base = lang.slice(0, 2).toLowerCase();
  return canSpeak() ? speechSynthesis.getVoices().filter(v => (v.lang || '').toLowerCase().startsWith(base)) : [];
}
/**
 * A voice for the app's language: the chosen one if the browser has it; else Trinity's — a woman's voice first,
 * and of those the most natural: Edge's online "Natural" voices, then Google's (Chrome), then other online ones;
 * the old local Windows voices only when nothing else speaks it.
 */
function voiceFor(lang) {
  const fits = voicesFor(lang);
  const own = voicePrefs.name && fits.find(v => v.name === voicePrefs.name);
  if (own) return own;
  const who = v => (named(v, voicePrefs.female) ? 0 : named(v, voicePrefs.male) ? 2 : 1) * 4;
  const rank = v => who(v) + (/natural/i.test(v.name) ? 0 : /google/i.test(v.name) ? 1 : !v.localService ? 2 : 3) + ((v.lang || '').toLowerCase() === lang.toLowerCase() ? 0 : .5);
  return fits.sort((a, b) => rank(a) - rank(b))[0] || null;
}
// the browser loads its voices late: ask once early so they are there when needed
if (canSpeak()) { speechSynthesis.getVoices(); speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', () => speechSynthesis.getVoices()); }

let current = null;
/** Read aloud; onStart/onEnd for the face's mouth. stopSpeaking() ends it. */
export function speak(text, { onStart, onEnd } = {}) {
  if (!canSpeak()) { onEnd && onEnd(); return; }
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(speakable(text));
  const lang = tag(); u.lang = lang;
  const v = voiceFor(lang); if (v) u.voice = v;
  u.onstart = () => onStart && onStart(u.text);
  u.onend = u.onerror = () => { if (current === u) current = null; onEnd && onEnd(); };
  current = u;
  speechSynthesis.speak(u);
}
export function stopSpeaking() { if (canSpeak()) { current = null; speechSynthesis.cancel(); } }

/**
 * Read an answer aloud while it is still coming: feed(textSoFar) speaks every finished sentence at once,
 * finish() the rest. For the face's mouth: onSentence(text) when one starts, onWord(charIndex) at each spoken word
 * (where the browser's voice reports it), onSentenceEnd() when it is said; onIdle() when all is said.
 */
export function speaker({ onSentence, onWord, onSentenceEnd, onIdle } = {}) {
  let said = 0, queued = 0, done = false, stopped = false;
  const voice = () => voiceFor(tag());
  function say(t) {
    const s = speakable(t); if (!s || !canSpeak()) return;
    const u = new SpeechSynthesisUtterance(s); u.lang = tag(); const v = voice(); if (v) u.voice = v;
    queued++;
    // Chrome's speech sometimes stays paused after a while: wake it before every sentence
    try { speechSynthesis.resume(); } catch { /* not there */ }
    u.onstart = () => onSentence && onSentence(s);
    u.onboundary = e => { if (onWord && e.name !== 'sentence') onWord(e.charIndex); };
    u.onend = u.onerror = () => { queued--; if (onSentenceEnd) onSentenceEnd(); if (!stopped && done && queued <= 0 && onIdle) onIdle(); };
    speechSynthesis.speak(u);
  }
  return {
    feed(text) {
      const s = String(text || ''), rest = s.slice(said);
      // up to the last end of a sentence followed by a space or line break (not inside code)
      const m = rest.match(/^[\s\S]*[.!?…:](?=\s)|^[\s\S]*\n\n/);
      if (m && m[0].trim().length > 1) { say(m[0]); said += m[0].length; }
    },
    finish(text) { done = true; const rest = String(text || '').slice(said); said = String(text || '').length; if (rest.trim()) say(rest); else if (queued <= 0 && onIdle) onIdle(); },
    stop() { stopped = true; speechSynthesis.cancel(); },
  };
}
export const speaking = () => !!current;
