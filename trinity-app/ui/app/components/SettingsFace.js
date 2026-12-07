import { ref, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { faceStore, loadFace, setFace, resetFace } from '../core/face.js';
import { app } from '../core/store.js';
import FaceView from './FaceView.js';

/**
 * Trinity's face as the person wants it (package K3), with a live preview. Part of Einstellungen › Trinity,
 * below the connections (components/SettingsAi.js).
 * Left the face (try the chat's states, let it speak, show the hidden template), right the values of
 * the Punktgesicht study: model, what is to be seen (presence, surface, eyes, mouth, nose, flow, size,
 * the free field), colour, the expression at rest and per state, mouth and intro. Every change shows at
 * once and is saved to the person's own file (engine/lib/face-file.js), never to the project.
 */
const SLIDERS = [['pres', 0, 100], ['surf', 0, 100], ['eyes', 0, 100], ['mouth', 0, 100], ['nose', 0, 100], ['flow', 0, 100], ['size', 50, 140]];
const COLORS = ['tint', 'roles', 'move', 'sound'];

export default {
  components: { FaceView },
  setup() {
    const phase = ref('idle'), wire = ref(false), preview = ref(null);
    onMounted(() => { if (!faceStore.ready) loadFace(); });
    const s = computed(() => faceStore.settings);
    // the preview: a framed face, always on, with the points fading out at the frame
    const shown = computed(() => ({ ...faceStore.settings, on: true, wire: wire.value, edge: true }));
    const model = computed(() => faceStore.models.find(m => m.id === s.value.model) || {});
    const speak = () => { phase.value = 'speak'; preview.value && preview.value.say(t('fc.sample')); setTimeout(() => { if (phase.value === 'speak') phase.value = 'idle'; }, 6000); };
    const setMood = (p, v) => setFace({ moods: { ...s.value.moods, [p]: v } });
    const retry = () => loadFace();
    // Trinity erwacht once more (components/TrinityAwake.js), with sound: the click lets the browser play it
    const awaken = () => { app.awake = 'scene'; };
    return { t, faceStore, retry, s, shown, model, phase, wire, preview, speak, awaken, setFace, setMood, resetFace, SLIDERS, COLORS };
  },
  template: `
  <div v-if="faceStore.ready" class="sfc">
    <div class="sfc-prev">
      <div class="sfc-stage"><FaceView ref="preview" :settings="shown" :phase="phase" :label="t('fc.preview')" /></div>
      <div class="sfc-try">
        <span class="seg"><button v-for="p in faceStore.phases" :key="p" type="button" :aria-pressed="String(phase === p)" @click="phase = p">{{ t('aic.phase.' + p) }}</button></span>
        <div class="row">
          <button class="btn" type="button" @click="speak">{{ t('fc.speak') }}</button>
          <button class="btn" type="button" @click="preview && preview.intro()">{{ t('fc.intro.play') }}</button>
          <button class="btn" type="button" @click="awaken">{{ t('fc.awake.play') }}</button>
          <button class="link" type="button" :aria-pressed="String(wire)" @click="wire = !wire">{{ wire ? t('fc.wire.hide') : t('fc.wire.show') }}</button>
        </div>
      </div>
    </div>

    <div class="sfc-set">
      <div class="locks">
        <h4><b>{{ t('fc.box.face') }}</b><span>{{ t('fc.box.face.hint') }}</span></h4>
        <div class="q-row sfc-line">
          <span class="q-l">{{ t('fc.on') }}</span>
          <button class="sw" type="button" role="switch" :aria-checked="String(s.on !== false)" :aria-label="t('fc.on')" @click="setFace({ on: s.on === false })"></button>
          <small class="hintline">{{ t('fc.on.hint') }}</small>
        </div>
        <div v-if="faceStore.models.length > 1" class="q-row">
          <span class="q-l">{{ t('fc.model') }}</span>
          <span class="seg"><button v-for="m in faceStore.models" :key="m.id" type="button" :aria-pressed="String(s.model === m.id)" @click="setFace({ model: m.id })">{{ m.name }}</button></span>
          <small class="hintline">{{ t('fc.model.licence', { licence: model.licence || '—' }) }} · <a class="link" :href="model.source" target="_blank" rel="noopener">{{ t('fc.model.source') }}</a></small>
        </div>
      </div>

      <div class="locks">
        <h4><b>{{ t('fc.box.see') }}</b><span>{{ t('fc.box.see.hint') }}</span></h4>
        <div v-for="[k, lo, hi] in SLIDERS" :key="k" class="q-row sfc-slider">
          <label class="q-l" :for="'fc-' + k">{{ t('fc.s.' + k) }}</label>
          <input :id="'fc-' + k" type="range" :min="lo" :max="hi" :value="s[k]" @input="setFace({ [k]: +$event.target.value })">
          <output :for="'fc-' + k">{{ s[k] }}</output>
          <small class="hintline">{{ t('fc.s.' + k + '.hint') }}</small>
        </div>
        <div class="q-row sfc-line">
          <span class="q-l">{{ t('fc.field') }}</span>
          <button class="sw" type="button" role="switch" :aria-checked="String(s.field !== false)" :aria-label="t('fc.field')" @click="setFace({ field: s.field === false })"></button>
          <small class="hintline">{{ t('fc.field.hint') }}</small>
        </div>
      </div>

      <div class="locks">
        <h4><b>{{ t('fc.box.color') }}</b></h4>
        <div class="q-row">
          <span class="seg"><button v-for="c in COLORS" :key="c" type="button" :aria-pressed="String(s.color === c)" @click="setFace({ color: c })">{{ t('fc.color.' + c) }}</button></span>
          <small class="hintline">{{ t('fc.color.' + s.color + '.hint') }}</small>
        </div>
        <div v-if="s.color === 'tint'" class="q-row">
          <div class="sfc-sw">
            <button type="button" class="sfc-dot theme" :aria-pressed="String(!s.tint)" :title="t('fc.tint.theme')" :aria-label="t('fc.tint.theme')" @click="setFace({ tint: '' })"></button>
            <button v-for="c in faceStore.swatches" :key="c" type="button" class="sfc-dot" :style="{ background: c }" :aria-pressed="String(s.tint === c)" :aria-label="c" @click="setFace({ tint: c })"></button>
            <label class="sfc-pick"><input type="color" :value="s.tint || faceStore.swatches[0]" :aria-label="t('fc.tint.own')" @input="setFace({ tint: $event.target.value })">{{ t('fc.tint.own') }}</label>
          </div>
          <small class="hintline">{{ t('fc.tint.hint') }}</small>
        </div>
      </div>

      <div class="locks">
        <h4><b>{{ t('fc.box.mood') }}</b><span>{{ t('fc.box.mood.hint') }}</span></h4>
        <div class="q-row sfc-pair">
          <label class="q-l" for="fc-rest">{{ t('fc.mood.rest') }}</label>
          <select id="fc-rest" class="inp" :value="s.expression" @change="setFace({ expression: $event.target.value })">
            <option v-for="e in faceStore.expressions" :key="e" :value="e">{{ t('fc.ex.' + e) }}</option>
          </select>
        </div>
        <div v-for="p in faceStore.phases.filter(x => x !== 'idle')" :key="p" class="q-row sfc-pair">
          <label class="q-l" :for="'fc-m-' + p">{{ t('aic.phase.' + p) }}</label>
          <select :id="'fc-m-' + p" class="inp" :value="(s.moods || {})[p] || s.expression" @change="setMood(p, $event.target.value)">
            <option v-for="e in faceStore.expressions" :key="e" :value="e">{{ t('fc.ex.' + e) }}</option>
          </select>
        </div>
      </div>

      <div class="locks">
        <h4><b>{{ t('fc.box.more') }}</b></h4>
        <div class="q-row sfc-line">
          <span class="q-l">{{ t('fc.lipsync') }}</span>
          <button class="sw" type="button" role="switch" :aria-checked="String(s.lipsync !== false)" :aria-label="t('fc.lipsync')" @click="setFace({ lipsync: s.lipsync === false })"></button>
          <small class="hintline">{{ t('fc.lipsync.hint') }}</small>
        </div>
        <div class="q-row sfc-line">
          <span class="q-l">{{ t('fc.intro') }}</span>
          <button class="sw" type="button" role="switch" :aria-checked="String(s.intro !== false)" :aria-label="t('fc.intro')" @click="setFace({ intro: s.intro === false })"></button>
          <small class="hintline">{{ t('fc.intro.hint') }}</small>
        </div>
        <div class="q-row">
          <small class="hintline">{{ t('fc.where', { path: faceStore.path }) }}</small>
          <div class="row"><button class="btn" type="button" @click="resetFace">{{ t('fc.reset') }}</button></div>
        </div>
      </div>
    </div>
  </div>
  <div v-else-if="faceStore.error" class="ea-err">
    <p class="err" role="alert"><b>{{ t('ea.face.loadFail') }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <button class="btn" type="button" @click="retry">{{ t('ea.retry') }}</button>
  </div>
  <p v-else class="tf-empty" role="status" aria-busy="true">{{ t('ds.loading') }}</p>`,
};
