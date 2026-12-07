import { reactive } from 'vue';
import { api } from './api.js';
import { voiceStore } from './voice-cloud.js';

/**
 * ElevenLabs in the page (engine/lib/voice-eleven.js), for the voice list (components/VoiceEleven.js) that the setup
 * step „Trinity eine Stimme geben“ and Einstellungen › Trinity › Stimme share:
 *   saveElevenKey  the key goes to the server, into the project's .env; it never comes back (voiceStore.eleven.set says
 *                  only whether it is there)
 *   loadEleven     the six voices chosen for Trinity and the account's own, each with whether it has a sample
 *   playSample     a voice's sample (free: ElevenLabs' preview through the server), one at a time
 */
// error: the last load or key failed (its code, vo.err.*); sampleError: a sample could not be played (its voice id)
export const eleven = reactive({ loaded: false, loading: false, saving: false, error: '', detail: '', curated: [], own: [], playing: '', sampleError: '' });

export const keySet = () => !!(voiceStore.eleven && voiceStore.eleven.set);

export async function saveElevenKey(value) {
  eleven.saving = true; eleven.error = ''; eleven.detail = '';
  try {
    const r = await api.voiceElKey(value);
    if (!r.ok) { eleven.error = r.error || 'other'; return false; }
    voiceStore.eleven = { key: r.key, set: r.set };
    return true;
  } catch { eleven.error = 'net'; return false; } finally { eleven.saving = false; }
}

export async function loadEleven() {
  eleven.loading = true; eleven.error = ''; eleven.detail = '';
  try {
    const r = await api.voiceElVoices();
    if (!r.ok) { eleven.error = r.error || 'http'; eleven.detail = r.detail || ''; return false; }
    eleven.curated = r.curated || []; eleven.own = r.own || []; eleven.loaded = true;
    return true;
  } catch { eleven.error = 'net'; return false; } finally { eleven.loading = false; }
}

let audio = null, ctl = null;
export function stopSample() {
  if (ctl) ctl.abort();
  ctl = null;
  if (audio) { audio.pause(); URL.revokeObjectURL(audio.src); audio = null; }
  eleven.playing = '';
}
/** Play a voice's sample; the same voice again stops it. */
export async function playSample(id) {
  const was = eleven.playing;
  stopSample();
  if (was === id) return;
  eleven.playing = id; eleven.sampleError = '';
  const c = ctl = new AbortController();
  const r = await api.voiceElPreview(id, c.signal).catch(() => ({ ok: false, error: 'net' }));
  if (c.signal.aborted) return;
  if (!r.ok) { eleven.playing = ''; eleven.sampleError = id; return; }
  const a = audio = new Audio(URL.createObjectURL(r.blob));
  a.onended = a.onerror = () => { if (audio === a) stopSample(); };
  a.play().catch(() => { if (audio === a) stopSample(); });
}
