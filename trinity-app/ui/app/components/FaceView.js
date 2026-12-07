import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { createFace } from '../face/face.js';
import { faceStore, loadFace, faceModel } from '../core/face.js';

/**
 * Trinity's face on a canvas (ui/app/face/face.js). Shows the settings from Einstellungen › Gesicht,
 * or `settings` given here (the preview there). `phase` is the chat's state, `text` the answer so far:
 * while it grows, the mouth follows the new words. Without WebGL 2, or switched off, the slot shows
 * the Trinity mark instead.
 */
const MARK = '<svg viewBox="46 27 164 164" aria-hidden="true"><polygon class="left" points="128,44 53,173.9 87.64,153.9 128,84"/><polygon class="base" points="53,173.9 203,173.9 168.36,153.9 87.64,153.9"/><polygon class="right" points="203,173.9 128,44 128,84 168.36,153.9"/></svg>';

export default {
  props: { phase: { type: String, default: 'idle' }, text: { type: String, default: '' }, settings: { type: Object, default: null }, label: { type: String, default: '' } },
  setup(props, { expose }) {
    const cv = ref(null), failed = ref(false);
    let face = null, said = 0, modelId = '';
    const conf = () => props.settings || faceStore.settings;

    async function useModel() {
      const id = conf().model;
      if (!face || id === modelId) return;
      modelId = id;
      try { face.model(await faceModel(id)); } catch { failed.value = true; }
    }
    async function start() {
      await nextTick();
      if (face || !cv.value) return;
      face = createFace(cv.value, conf());
      if (!face) { failed.value = true; return; }
      modelId = '';
      await useModel();
      face.state(props.phase, conf().moods);
    }
    onMounted(async () => {
      if (!faceStore.ready) await loadFace();
      if (conf().on === false && !props.settings) return;
      start();
    });
    // switched off and on again in Einstellungen › Gesicht
    watch(() => conf().on, on => {
      if (props.settings) return;
      if (on === false) { if (face) face.destroy(); face = null; } else start();
    });
    onBeforeUnmount(() => { if (face) face.destroy(); face = null; });

    watch(() => JSON.stringify(conf()), () => { if (!face) return; face.set(conf()); useModel(); face.state(props.phase, conf().moods); });
    watch(() => props.phase, p => {
      if (!face) return;
      face.state(p, conf().moods);
      if (p !== 'speak') face.hush(p === 'done' ? 1.2 : 0);
    });
    // the answer grows: the mouth says the new part
    watch(() => props.text, t => {
      if (!face || conf().lipsync === false) { said = (t || '').length; return; }
      const s = t || '';
      if (s.length < said) said = 0;
      const part = s.slice(said); said = s.length;
      if (part.trim()) face.say(part.replace(/[`*#_>|-]+/g, ' '), { append: true });
    });

    expose({ say: (t) => face && face.say(t), hush: () => face && face.hush(), intro: () => face && face.intro() });
    return { cv, failed, faceStore, conf, MARK };
  },
  template: `
  <span class="face-slot" :class="{ off: failed || (!settings && faceStore.ready && faceStore.settings.on === false) }">
    <canvas v-if="!failed && (settings || !faceStore.ready || faceStore.settings.on !== false)" ref="cv" class="face-cv" :aria-label="label" role="img"></canvas>
    <span v-else class="face-mark" v-html="MARK"></span>
  </span>`,
};
