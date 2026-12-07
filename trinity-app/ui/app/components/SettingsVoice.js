import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { voiceStore, loadVoice, saveVoice, speaking, sampleRealtime } from '../core/voice-cloud.js';
import { canListen, canSpeak, voicesFor } from '../core/voice.js';
import VoiceEleven from './VoiceEleven.js';

/**
 * Trinity's voice (C6B): how the voice mode hears, thinks and speaks. Part of Einstellungen › Trinity,
 * below the face (components/SettingsAi.js). Two ways:
 *   Einzeln    Hören (browser or an OpenAI connection) · Denken (the chat's connection or one of its own,
 *              e.g. Claude over the API) · Sprechen (browser voices — one chosen, or Trinity picks a woman's —
 *              an OpenAI connection, or ElevenLabs with the person's own key: the voice list of the setup step,
 *              components/VoiceEleven.js)
 *   Realtime   one OpenAI model hears, thinks and speaks; answers in about half a second, can be interrupted
 * Keys come from the connections above (their value only ever goes into the .env). Every change is saved
 * at once to the person's own file (engine/lib/voice.js), never to the project.
 * "add" asks the page to open a new OpenAI connection.
 */
export default {
  components: { VoiceEleven },
  emits: ['add'],
  setup() {
    // the browser's voices for the app's language; the browser loads them late
    const browserVoices = ref([]);
    const readVoices = () => { browserVoices.value = voicesFor().map(v => v.name); };
    onMounted(() => {
      if (!voiceStore.ready) loadVoice();
      readVoices();
      if (canSpeak() && speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', readVoices);
    });
    onBeforeUnmount(() => { if (canSpeak() && speechSynthesis.removeEventListener) speechSynthesis.removeEventListener('voiceschanged', readVoices); });
    const s = computed(() => voiceStore.settings);
    const audio = computed(() => voiceStore.conns.filter(c => voiceStore.audio.includes(c.id)));
    const name = id => (voiceStore.conns.find(c => c.id === id) || {}).name || id;
    const modelsOf = id => ((voiceStore.conns.find(c => c.id === id) || {}).models || []).filter(m => m.enabled !== false);
    const msg = ref(''), bad = ref(false);
    async function set(part, values) {
      const next = part ? { ...s.value, [part]: { ...(s.value[part] || {}), ...values } } : { ...s.value, ...values };
      const r = await saveVoice(next);
      msg.value = r.ok ? t('vo.saved') : t('vo.err.other', { code: r.error || '' }); bad.value = !r.ok;
    }
    const realtimeReady = computed(() => !!s.value.realtime.conn && audio.value.some(c => c.id === s.value.realtime.conn));
    // a sample of the chosen voice
    let probe = null;
    const probing = ref(false);
    function tryVoice() {
      if (probe) { probe.stop(); probe = null; probing.value = false; return; }
      probing.value = true; msg.value = '';
      const play = s.value.mode === 'realtime' ? (o => sampleRealtime(t('vo.sample'), o)) : (o => { const p = speaking(o); p.finish(t('vo.sample')); return p; });
      probe = play({ onIdle: () => { probe = null; probing.value = false; }, onError: r => { bad.value = true; msg.value = t('vo.err.' + (r.error || 'other')) + (r.detail ? ' (' + r.detail + ')' : ''); probe = null; probing.value = false; } });
    }
    // a voice's name with whether it sounds like a woman, a man or neither (setup/ai/voice.json → voiceKinds)
    const voiceLabel = v => { const k = (voiceStore.choices.voiceKinds || {})[v]; return k ? v + ' · ' + t('vo.kind.' + k) : v; };
    const retry = () => loadVoice();
    // ElevenLabs: a voice ({ voice, name }) or a take ({ model }) from the list, saved at once
    const pickEleven = p => set('speak', p.model ? { elModel: p.model } : { elVoice: p.voice, elName: p.name || '' });
    return { t, voiceStore, retry, s, audio, name, modelsOf, set, msg, bad, realtimeReady, tryVoice, probing, browserVoices, voiceLabel, pickEleven, browserHears: canListen(), browserSpeaks: canSpeak() };
  },
  template: `
  <div v-if="voiceStore.ready" class="svo">
    <div v-if="voiceStore.error" class="ea-err">
      <p class="err" role="alert"><b>{{ t('ea.voice.loadFail') }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
      <button class="btn" type="button" @click="retry">{{ t('ea.retry') }}</button>
    </div>
    <p v-if="msg && bad" class="err" role="alert"><b>{{ msg }}</b></p>
    <p v-else-if="msg" class="note" role="status">{{ msg }}</p>
    <div class="locks">
      <h4><b>{{ t('vo.way') }}</b></h4>
      <div class="q-row">
        <span class="q-l">{{ t('vo.way.q') }}</span>
        <span class="seg">
          <button type="button" :aria-pressed="String(s.mode !== 'realtime')" @click="set(null, { mode: 'parts' })">{{ t('vo.mode.parts') }}</button>
          <button type="button" :aria-pressed="String(s.mode === 'realtime')" @click="set(null, { mode: 'realtime' })">{{ t('vo.mode.realtime') }}</button>
        </span>
        <small class="hintline">{{ t(s.mode === 'realtime' ? 'vo.mode.realtime.hint' : 'vo.mode.parts.hint') }}</small>
      </div>
      <div v-if="!audio.length" class="q-row">
        <small class="hintline">{{ t('vo.noaudio') }}</small>
        <div class="row"><button class="btn" type="button" @click="$emit('add')">+ {{ t('vo.addopenai') }}</button></div>
      </div>
    </div>

    <div v-if="s.mode !== 'realtime'" class="locks">
      <h4><b>{{ t('vo.parts') }}</b><span>{{ t('vo.parts.hint') }}</span></h4>
      <div class="q-row">
        <label class="q-l" for="vo-hear">{{ t('vo.hear') }}</label>
        <select id="vo-hear" class="inp" :value="s.hear.via" @change="set('hear', { via: $event.target.value })">
          <option value="browser">{{ t('vo.browser.hear') }}</option>
          <option v-for="c in audio" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <template v-if="s.hear.via !== 'browser'">
          <label class="q-l" for="vo-hear-model">{{ t('vo.model') }}</label>
          <select id="vo-hear-model" class="inp" :value="s.hear.model" @change="set('hear', { model: $event.target.value })">
            <option v-for="m in voiceStore.choices.hearModels || []" :key="m" :value="m">{{ m }}</option>
          </select>
        </template>
        <small class="hintline">{{ s.hear.via === 'browser' ? (browserHears ? t('vo.browser.hear.hint') : t('vo.browser.hear.none')) : t('vo.cloud.hear.hint', { name: name(s.hear.via) }) }}</small>
      </div>
      <div class="q-row">
        <label class="q-l" for="vo-think">{{ t('vo.think') }}</label>
        <select id="vo-think" class="inp" :value="s.think.conn" @change="set('think', { conn: $event.target.value, model: '' })">
          <option value="">{{ t('vo.think.chat') }}</option>
          <option v-for="c in voiceStore.conns" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <template v-if="s.think.conn">
          <label class="q-l" for="vo-think-model">{{ t('vo.model') }}</label>
          <select v-if="modelsOf(s.think.conn).length" id="vo-think-model" class="inp" :value="s.think.model" @change="set('think', { model: $event.target.value })">
            <option value="">{{ t('ai.f.model.none') }}</option>
            <option v-for="m in modelsOf(s.think.conn)" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
          <input v-else id="vo-think-model" class="inp mono" spellcheck="false" :value="s.think.model" @change="set('think', { model: $event.target.value.trim() })">
        </template>
        <small class="hintline">{{ t('vo.think.hint') }}</small>
      </div>
      <div class="q-row">
        <label class="q-l" for="vo-speak">{{ t('vo.speak') }}</label>
        <select id="vo-speak" class="inp" :value="s.speak.via" @change="set('speak', { via: $event.target.value })">
          <option value="browser">{{ t('vo.browser.speak') }}</option>
          <option value="elevenlabs">{{ t('vo.el.name') }}</option>
          <option v-for="c in audio" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <VoiceEleven v-if="s.speak.via === 'elevenlabs'" :voice="s.speak.elVoice" :model="s.speak.elModel" @pick="pickEleven" />
        <template v-else-if="s.speak.via !== 'browser'">
          <label class="q-l" for="vo-speak-model">{{ t('vo.model') }}</label>
          <select id="vo-speak-model" class="inp" :value="s.speak.model" @change="set('speak', { model: $event.target.value })">
            <option v-for="m in voiceStore.choices.speakModels || []" :key="m" :value="m">{{ m }}</option>
          </select>
          <label class="q-l" for="vo-speak-voice">{{ t('vo.voice') }}</label>
          <select id="vo-speak-voice" class="inp" :value="s.speak.voice" @change="set('speak', { voice: $event.target.value })">
            <option v-for="v in voiceStore.choices.voices || []" :key="v" :value="v">{{ voiceLabel(v) }}</option>
          </select>
        </template>
        <template v-else-if="browserSpeaks && browserVoices.length">
          <label class="q-l" for="vo-speak-bvoice">{{ t('vo.voice') }}</label>
          <select id="vo-speak-bvoice" class="inp" :value="s.speak.browserVoice || ''" @change="set('speak', { browserVoice: $event.target.value })">
            <option value="">{{ t('vo.browser.auto') }}</option>
            <option v-for="v in browserVoices" :key="v" :value="v">{{ v }}</option>
          </select>
        </template>
        <small class="hintline">{{ s.speak.via === 'browser' ? (browserSpeaks ? t('vo.browser.speak.hint') : t('vo.browser.speak.none')) : s.speak.via === 'elevenlabs' ? t('vo.el.speak.hint') : t('vo.cloud.speak.hint', { name: name(s.speak.via) }) }}</small>
        <!-- ElevenLabs: its list has a free sample per voice; this sentence would cost characters -->
        <div v-if="s.speak.via !== 'elevenlabs'" class="row"><button class="btn" type="button" @click="tryVoice">{{ probing ? t('vo.try.stop') : t('vo.try') }}</button></div>
      </div>
    </div>

    <div v-else class="locks">
      <h4><b>{{ t('vo.mode.realtime') }}</b><span>{{ t('vo.rt.hint') }}</span></h4>
      <div class="q-row">
        <label class="q-l" for="vo-rt">{{ t('vo.rt.conn') }}</label>
        <select id="vo-rt" class="inp" :value="s.realtime.conn" @change="set('realtime', { conn: $event.target.value })">
          <option value="">{{ t('vo.rt.none') }}</option>
          <option v-for="c in audio" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <label class="q-l" for="vo-rt-model">{{ t('vo.model') }}</label>
        <select id="vo-rt-model" class="inp" :value="s.realtime.model" @change="set('realtime', { model: $event.target.value })">
          <option v-for="m in voiceStore.choices.realtimeModels || []" :key="m" :value="m">{{ m }}</option>
        </select>
        <label class="q-l" for="vo-rt-voice">{{ t('vo.voice') }}</label>
        <select id="vo-rt-voice" class="inp" :value="s.realtime.voice" @change="set('realtime', { voice: $event.target.value })">
          <option v-for="v in voiceStore.choices.voices || []" :key="v" :value="v">{{ voiceLabel(v) }}</option>
        </select>
        <label class="q-l" for="vo-rt-tr">{{ t('vo.rt.transcribe') }}</label>
        <select id="vo-rt-tr" class="inp" :value="s.realtime.transcribe" @change="set('realtime', { transcribe: $event.target.value })">
          <option value="">{{ t('vo.rt.transcribe.off') }}</option>
          <option v-for="m in voiceStore.choices.hearModels || []" :key="m" :value="m">{{ m }}</option>
        </select>
        <small class="hintline">{{ realtimeReady ? t('vo.rt.ready', { name: name(s.realtime.conn) }) : t('vo.rt.notready') }}</small>
        <div v-if="realtimeReady" class="row"><button class="btn" type="button" @click="tryVoice">{{ probing ? t('vo.try.stop') : t('vo.try') }}</button></div>
      </div>
    </div>
    <p class="hintline hk-pad">{{ t('vo.where', { path: voiceStore.path }) }}</p>
  </div>
  <p v-else class="tf-empty" role="status" aria-busy="true">{{ t('ds.loading') }}</p>`,
};
