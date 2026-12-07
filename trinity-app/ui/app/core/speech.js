import { ref, computed, onBeforeUnmount } from 'vue';
import { t } from './i18n.js';
import { voiceStore, loadVoice, canHear, hearing, speaking } from './voice-cloud.js';
import { canSpeak, stopSpeaking } from './voice.js';

/**
 * Speaking in the builders' chats (Block bauen, Theme bauen), as in the big chat (AiChat.js, packages C4 and C6A),
 * with what Einstellungen › Trinity › Sprache chose (the browser's recognition and voice, or a connected one):
 *   dictation   the microphone writes into the input; the person sends
 *   voice mode  listen → a pause sends → her answer is read aloud → listen again, until it is switched off
 * The realtime mode (one model hears, thinks and speaks) stays in the big chat: here voice mode always goes in parts.
 *
 *   const sp = useSpeech({ text, send, busy })   text: the input (a ref), send(): asks, busy(): she is answering
 *   sp.answered(answerText)                      call when her answer is complete; in voice mode it is read aloud
 */
export function useSpeech({ text, send, busy = () => false }) {
  if (!voiceStore.ready) loadVoice();
  const micOk = computed(() => voiceStore.ready && canHear());
  const ttsOk = computed(() => (voiceStore.settings.speak || {}).via !== 'browser' || canSpeak());
  const dictating = ref(false), voiceOn = ref(false), state = ref(''), err = ref('');   // state: listen | wait | speak
  let dict = null, base = '', spk = null;

  const errText = reason => {
    const [, code = 'other', ...rest] = String(reason).split(':');
    const k = 'vo.err.' + code, s = t(k);
    return (s === k ? t('vo.err.other', { code }) : s) + (rest.length ? ' (' + rest.join(':') + ')' : '');
  };
  // the first time: what happens with the microphone is said in the big chat (aic.mic.note); here only remembered
  function noted() { try { localStorage.setItem('trinity-mic-ok', '1'); } catch { /* not kept */ } }

  function start(once, onDone) {
    base = text.value ? text.value.replace(/\s*$/, ' ') : '';
    let finals = '';
    dict = hearing({ once,
      onText: (interim, final) => { finals += final; text.value = base + finals + interim; },
      onEnd: reason => { dict = null; dictating.value = false; text.value = (base + finals).trim(); if (onDone) onDone(reason); },
    });
  }
  function toggleDictate() {
    if (!micOk.value || voiceOn.value) return;
    if (dictating.value) { if (dict) dict.stop(); return; }
    noted(); err.value = ''; dictating.value = true; start(false, reason => { if (String(reason).startsWith('error')) err.value = errText(reason); });
  }
  function listen() {
    if (!voiceOn.value || busy()) return;
    state.value = 'listen'; dictating.value = true;
    start(true, reason => {
      if (!voiceOn.value) return;
      if (text.value.trim()) { state.value = 'wait'; send(); }
      else if (!String(reason).startsWith('error')) listen();            // nothing said: listen on
      else { state.value = ''; err.value = errText(reason); }
    });
  }
  function stopAll() { if (dict) dict.stop(); if (spk) { spk.stop(); spk = null; } stopSpeaking(); }
  function toggleVoice() {
    if (!micOk.value) return;
    voiceOn.value = !voiceOn.value;
    err.value = '';
    if (voiceOn.value) { noted(); if (dict) dict.stop(); listen(); }
    else { state.value = ''; stopAll(); }
  }
  /** Her answer is complete: in voice mode read it aloud (without code), then listen again. */
  function answered(answer) {
    if (!voiceOn.value) return;
    const said = String(answer || '').replace(/```[\s\S]*?```/g, ' ').trim();
    if (!said || !ttsOk.value) { listen(); return; }
    state.value = 'speak';
    spk = speaking({ onIdle: () => { spk = null; listen(); } });
    spk.finish(said);
  }
  onBeforeUnmount(stopAll);
  return { micOk, dictating, voiceOn, state, err, toggleDictate, toggleVoice, answered };
}
