import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { voiceStore } from '../core/voice-cloud.js';
import { eleven, keySet, saveElevenKey, loadEleven, playSample, stopSample } from '../core/voice-eleven.js';
import { Icon } from './Icon.js';

/**
 * Trinity's voice from ElevenLabs (design trinity-design screens/setup/stimme-und-toene.html, „Neuer Schritt im
 * Setup“). One component for the setup step „Trinity eine Stimme geben“ (screens/Setup.js) and Einstellungen ›
 * Trinity › Stimme (SettingsVoice.js):
 *   the key       a password field and „Stimmen laden“; the key goes into the project's .env and is never shown
 *                 again, only that it is there („Ändern“ opens the field again)
 *   the take      A (multilingual v2, natural) or B (v3, freer expression)
 *   the voices    the six chosen for Trinity (setup/ai/voice.json, Natasha first), then the account's own (folded);
 *                 ▶ plays the voice's sample, which costs nothing (ElevenLabs' preview through the server)
 *   props: voice (id), model;  emits: pick({ voice, name } | { model })  — the parent keeps or saves it
 */
export default {
  components: { Icon },
  props: { voice: String, model: String },
  emits: ['pick'],
  setup(props, { emit }) {
    const key = ref(''), changing = ref(false);
    const hasKey = computed(keySet);
    const models = computed(() => voiceStore.choices.elevenModels || []);
    const take = computed(() => (models.value.some(m => m.id === props.model) ? props.model : (models.value[0] || {}).id));
    // Trinity's six from the program (shown before anything is loaded), with whether ElevenLabs has a sample of each
    const curated = computed(() => {
      const got = new Map(eleven.curated.map(v => [v.id, v]));
      return (voiceStore.choices.elevenVoices || []).map(v => ({ ...v, sample: !!(got.get(v.id) || {}).sample }));
    });
    const ownChosen = computed(() => eleven.own.some(v => v.id === props.voice));
    async function load() {
      if (key.value.trim()) {
        if (!(await saveElevenKey(key.value.trim()))) return;
        key.value = ''; changing.value = false;
      }
      if (keySet()) await loadEleven();
    }
    onMounted(() => { if (keySet() && !eleven.loaded && !eleven.loading) loadEleven(); });
    onBeforeUnmount(stopSample);
    const pick = v => emit('pick', { voice: v.id, name: v.key ? '' : v.name });
    const kind = g => (['female', 'male', 'neutral'].includes(g) ? t('vo.kind.' + g) : g);
    const about = v => (v.key ? t('vo.el.v.' + v.key) : [kind(v.labels?.gender), v.labels?.accent, v.labels?.descriptive].filter(Boolean).join(' · '));
    // a sample: there is one, or the list is not loaded yet and a key is there (the server finds it)
    const canPlay = v => v.sample || (!eleven.loaded && hasKey.value);
    const playLabel = v => (eleven.playing === v.id ? t('vo.el.stop', { name: v.name }) : canPlay(v) ? t('vo.el.play', { name: v.name }) : t(hasKey.value ? 'vo.el.nosample' : 'vo.el.needkey'));
    const errText = c => t('vo.el.err.' + c) !== 'vo.el.err.' + c ? t('vo.el.err.' + c) : t('vo.err.' + c) !== 'vo.err.' + c ? t('vo.err.' + c) : t('vo.err.other', { code: c });
    return { t, voiceStore, eleven, key, changing, hasKey, models, take, curated, ownChosen, load, pick, about, canPlay, playLabel, playSample, errText };
  },
  template: `
  <div class="vel">
    <div v-if="!hasKey || changing" class="vel-key">
      <label for="vel-key-in">{{ t('vo.el.key') }}</label>
      <div class="url-row">
        <input id="vel-key-in" v-model="key" type="password" autocomplete="off" spellcheck="false" placeholder="sk_…" aria-describedby="vel-key-note" @keydown.enter="load">
        <button class="btn" :class="{ primary: !eleven.loaded }" type="button" :disabled="eleven.loading || eleven.saving || !key.trim()" @click="load">{{ eleven.loading || eleven.saving ? t('vo.el.loading') : t('vo.el.load') }}</button>
      </div>
      <small id="vel-key-note" class="hintline">{{ t('vo.el.key.where', { key: voiceStore.eleven.key }) }}</small>
      <button v-if="hasKey" class="link vel-keep" type="button" @click="changing = false; key = ''">{{ t('vo.el.key.keep') }}</button>
    </div>
    <div v-else class="vel-keyset">
      <span class="hintline">{{ t('vo.el.key.set', { key: voiceStore.eleven.key }) }}</span>
      <button class="link" type="button" @click="changing = true">{{ t('vo.el.key.change') }}</button>
      <button v-if="!eleven.loaded || eleven.error" class="btn" type="button" :disabled="eleven.loading" @click="load">{{ eleven.loading ? t('vo.el.loading') : t('vo.el.load') }}</button>
    </div>
    <div v-if="eleven.error" class="err" role="alert"><b>{{ errText(eleven.error) }}</b><span>{{ t('vo.el.fix') }}<template v-if="eleven.detail"> ({{ eleven.detail }})</template></span></div>

    <div class="vel-take">
      <b>{{ t('vo.el.take') }}</b>
      <span class="seg" role="radiogroup" :aria-label="t('vo.el.take')">
        <button v-for="m in models" :key="m.id" type="button" role="radio" :aria-checked="String(take === m.id)" @click="$emit('pick', { model: m.id })">{{ t('vo.el.take.' + m.take) }}</button>
      </span>
    </div>

    <div class="vel-head"><b>{{ t('vo.el.curated') }}</b><span class="hintline">{{ t('vo.el.free') }}</span></div>
    <div class="vel-list" role="radiogroup" :aria-label="t('vo.el.curated')">
      <div v-for="v in curated" :key="v.id" class="vel-row" :class="{ on: voice === v.id }">
        <button class="icon-btn vel-play" type="button" :class="{ on: eleven.playing === v.id }" :disabled="!canPlay(v)" :aria-label="playLabel(v)" :title="playLabel(v)" @click="playSample(v.id)"><Icon :name="eleven.playing === v.id ? 'stop' : 'play'" /></button>
        <button class="vel-who" type="button" role="radio" :aria-checked="String(voice === v.id)" @click="pick(v)">
          <span class="vel-name"><b>{{ v.name }}</b><span>{{ about(v) }}</span></span>
          <span class="chip" :class="{ on: voice === v.id }">{{ voice === v.id ? t('vo.el.chosen') : t('vo.el.choose') }}</span>
        </button>
        <small v-if="eleven.sampleError === v.id" class="hintline vel-sampleerr" role="status">{{ t('vo.el.sampleFail') }}</small>
      </div>
    </div>

    <details v-if="eleven.own.length" class="vel-own" :open="ownChosen">
      <summary>{{ t('vo.el.own', { n: eleven.own.length }) }}</summary>
      <div class="vel-list" role="radiogroup" :aria-label="t('vo.el.own', { n: eleven.own.length })">
        <div v-for="v in eleven.own" :key="v.id" class="vel-row" :class="{ on: voice === v.id }">
          <button class="icon-btn vel-play" type="button" :class="{ on: eleven.playing === v.id }" :disabled="!canPlay(v)" :aria-label="playLabel(v)" :title="playLabel(v)" @click="playSample(v.id)"><Icon :name="eleven.playing === v.id ? 'stop' : 'play'" /></button>
          <button class="vel-who" type="button" role="radio" :aria-checked="String(voice === v.id)" @click="pick(v)">
            <span class="vel-name"><b>{{ v.name }}</b><span>{{ about(v) }}</span></span>
            <span class="chip" :class="{ on: voice === v.id }">{{ voice === v.id ? t('vo.el.chosen') : t('vo.el.choose') }}</span>
          </button>
          <small v-if="eleven.sampleError === v.id" class="hintline vel-sampleerr" role="status">{{ t('vo.el.sampleFail') }}</small>
        </div>
      </div>
    </details>
    <p class="hintline">{{ t('vo.el.note') }}</p>
  </div>`,
};
