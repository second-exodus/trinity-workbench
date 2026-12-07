import { reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { onBlock } from '../core/live.js';
import { frameFor, dropFrame } from '../core/blockframe.js';
import DialogShell from './DialogShell.js';

/**
 * The welcome: when the workbench opens, one slide per block whose Modal reacted since the
 * last visit (Hook fired, Bedingung held), newest first. Arrow keys and the segments move;
 * „Fertig“ on the last slide (or Esc) closes and counts as seen. While the workbench is
 * open, a new Modal event shows the same way.
 * The app's dialog shell (DialogShell.js, size mittel): „Seit deinem letzten Besuch“ is its title, ✕ closes it like Esc
 * and a click beside it.
 */
export default {
  components: { DialogShell },
  emits: ['open'],
  setup(props, { emit }) {
    const st = reactive({ open: false, slides: [], i: 0 });
    async function look() {
      // while Trinity wakes up after the first setup (TrinityAwake) the welcome waits until she is in the chat
      if (app.awake) { const stop = watch(() => app.awake, v => { if (!v) { stop(); look(); } }); return; }
      try {
        const w = await api.kanaeleWelcome();
        if (!w.on || !w.slides.length) return;
        st.slides = w.slides; st.i = 0; st.open = true;
      } catch { /* no welcome then */ }
    }
    onMounted(look);
    onBlock(parts => { if (!st.open && parts.some(p => p.endsWith('/modal'))) look(); });
    const cur = computed(() => st.slides[st.i] || null);
    const last = computed(() => st.i >= st.slides.length - 1);
    async function close() { st.open = false; for (const s of st.slides) dropFrame('nw-' + s.block); try { await api.kanaeleSeen(); } catch { /* next time again */ } }
    function go(i) { st.i = Math.max(0, Math.min(st.slides.length - 1, i)); }
    function next() { if (last.value) close(); else go(st.i + 1); }
    function openPage() { const id = cur.value.block; close(); emit('open', id); }
    function key(e) {
      if (!st.open) return;
      if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') go(st.i - 1);
    }
    onMounted(() => window.addEventListener('keydown', key, true));
    onBeforeUnmount(() => window.removeEventListener('keydown', key, true));
    // the slide's frame gets the newest event it reacted to as trinity.event
    const frame = s => frameFor('nw-' + s.block, s.modal, s.needs, { event: s.events[s.events.length - 1], max: 560 });
    const ago = at => { const m = Math.round((Date.now() - Date.parse(at)) / 60000); return m < 60 ? t('ov.ago.now') : m < 1440 ? t('ov.ago.h', { n: Math.round(m / 60) }) : t('ov.ago.d', { n: Math.round(m / 1440) }); };
    return { st, t, cur, last, close, go, next, openPage, frame, ago };
  },
  template: `
  <DialogShell v-if="st.open && cur" :title="t('nw.since')" size="md" @close="close">
    <div class="abl-nwtop">
      <div class="nw-meta"><span><b>{{ cur.title }}</b><template v-if="cur.count > 1"> · {{ t('nw.count', { n: cur.count }) }}</template> · {{ ago(cur.at) }}</span></div>
      <div class="abl-dots"><button v-for="(s, j) in st.slides" :key="s.block" type="button" :class="{ on: j === st.i }" :aria-label="s.title" :aria-current="String(j === st.i)" @click="go(j)"></button></div>
    </div>
    <iframe :key="cur.block" class="ov-frame ue-nwframe" sandbox="allow-scripts" :data-frame="'nw-' + cur.block" :title="cur.title" :srcdoc="frame(cur)"></iframe>
    <template #foot>
      <button v-if="cur.page" class="link abl-footleft" type="button" @click="openPage">{{ t('nw.page') }} ›</button>
      <button class="btn primary" type="button" @click="next">{{ last ? t('nav.done') : t('nw.next') }}</button>
    </template>
  </DialogShell>`,
};
