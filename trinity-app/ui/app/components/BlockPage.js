import { ref, onMounted, onBeforeUnmount } from 'vue';
import { t, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onBlock } from '../core/live.js';
import { frameFor, dropFrame } from '../core/blockframe.js';
import { openAs } from '../core/windows.js';
import PageHead from './PageHead.js';

/**
 * Detail-Seite of a code block: Trinity's head with Zurück to where it was opened from (backTo), below the block's
 * page.html in its sealed frame. It loads each time it opens, and again when its Hook
 * fires and the Bedingung holds.
 */
export default {
  components: { PageHead },
  // backTo: the page it was opened from (an own page or the Übersicht), the name of Zurück
  props: { block: { type: Object, required: true }, backTo: { type: String, default: '' } },
  emits: ['back', 'edit'],
  setup(props, { emit }) {
    const event = ref(null), n = ref(0), err = ref('');
    const id = 'bp-' + props.block.id;
    async function load() { try { event.value = (await api.kanaeleEvent(props.block.id, 'page')).event; } catch { event.value = null; } n.value++; }
    onMounted(load);
    onBlock(parts => { if (parts.includes(props.block.id + '/page')) load(); });
    onBeforeUnmount(() => dropFrame(id));
    // the page is as tall as the room left in the window and scrolls in itself: every browser scrolls a
    // frame under the mouse, while handing the wheel on from a frame to the app does not work everywhere
    const room = el => Math.max(320, Math.round(window.innerHeight - el.getBoundingClientRect().top - 24));
    const frame = () => frameFor(id, props.block.page, props.block.needs, { event: event.value, max: room, writes: props.block.writes, block: { id: props.block.id, title: props.block.title }, onError: m => { err.value = m; } });
    // ↗ this page as a window of its own (core/windows.js; Einstellungen › Fenster)
    const asWindow = () => openAs({ kind: 'page', id: props.block.id }, props.block.title);
    return { t, back, emit, frame, n, err, id, asWindow };
  },
  template: `
  <div class="bp">
    <PageHead :title="block.title" :back="backTo || t('bb.back.overview')" @back="emit('back')">
      <template #actions><button class="link bp-win" type="button" :title="t('win.as.title')" @click="asWindow">↗ {{ t('win.as') }}</button><button class="link bp-edit" type="button" @click="emit('edit')">{{ t('bp.edit') }}</button></template>
    </PageHead>
    <div class="locks bp-body">
      <iframe :key="n" class="ov-frame" sandbox="allow-scripts" :data-frame="id" :title="block.title" :srcdoc="frame()"></iframe>
    </div>
    <p v-if="err" class="err" role="alert"><b>{{ err }}</b></p>
  </div>`,
};
