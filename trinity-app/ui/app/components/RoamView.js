import { ref, reactive, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { createFace } from '../face/face.js';
import { faceStore, loadFace, faceModel } from '../core/face.js';

/**
 * Trinity frei (engine/lib/roam.js): the whole page of her small window on the desktop — only her face and,
 * when she says something (trinity_roam say, live event "roam"), her speech bubble. The window is found by its
 * title (setup/roam/defaults.json → title). A click on her or Esc closes the window.
 */
export const frei = reactive({ say: '', at: 0 });
let faceRef = null;
export function onFreiEvent(e) {
  if (!e) return;
  if (e.close) { try { window.close(); } catch { /* the server ends it anyway */ } return; }
  if (e.say !== undefined) {
    frei.say = e.say; frei.at = Date.now();
    if (faceRef) { try { faceRef.state('speak', faceStore.settings.moods); faceRef.say(e.say); } catch { /* quiet */ } }
    const at = frei.at;
    setTimeout(() => { if (frei.at === at) { frei.say = ''; if (faceRef) faceRef.state('idle', faceStore.settings.moods); } }, Math.max(4000, e.say.length * 70));
  }
}

export default {
  setup() {
    const cv = ref(null);
    let alive = true;
    const close = () => fetch('/api/roam', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ do: 'close' }) }).catch(() => {});
    const key = e => { if (e.key === 'Escape') close(); };
    onMounted(async () => {
      document.title = 'Trinity frei';
      document.addEventListener('keydown', key);
      if (!faceStore.ready) await loadFace();
      if (!alive || !cv.value) return;
      faceRef = createFace(cv.value, { ...faceStore.settings, edge: false, intro: true });
      if (!faceRef) return;
      try { faceRef.model(await faceModel(faceStore.settings.model)); } catch { /* without a model the canvas stays empty */ }
      faceRef.state('idle', faceStore.settings.moods);
    });
    onBeforeUnmount(() => { alive = false; document.removeEventListener('keydown', key); if (faceRef && faceRef.destroy) faceRef.destroy(); faceRef = null; });
    return { t, cv, frei, close };
  },
  template: `
  <main class="frei" :title="t('fr.close')" @click="close">
    <canvas ref="cv" class="frei-face" aria-hidden="true"></canvas>
    <p v-if="frei.say" class="frei-say" role="status" aria-live="polite">{{ frei.say }}</p>
  </main>`,
};
