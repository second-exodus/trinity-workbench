import { reactive, ref, watch, nextTick, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import DialogShell from './DialogShell.js';
import ConfirmRow from './ConfirmRow.js';
import PlatformError from './PlatformError.js';
import { useUnsaved } from '../core/leave.js';

/**
 * The pictures and videos of one item this project shares (A1), before it goes out: add (drop or choose), put in
 * order, give each a caption, take one out. They lie next to the item (media/) and travel with its next version.
 * Adding and taking out are a commit each right away (only what is committed can be shared); order and captions are
 * one commit when saved. The engine is engine/lib/platform-media.js.
 * The shell is DialogShell (md). With order or captions changed, ✕, Esc and a click beside it ask first
 * („Änderungen verwerfen? Weiter bearbeiten · Verwerfen“, design standard D); „Fertig“ stays the way to keep them.
 */
export const localUrl = (kind, name, m) => '/api/platform/local-media?' + new URLSearchParams({ kind, name, file: m.name, s: String(m.size) });
const MAX_MB = 40;
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'video/mp4', 'video/webm'];

export default {
  components: { DialogShell, ConfirmRow, PlatformError },
  // pending: files laid on „Teile den ersten Inhalt“ (PlatformFirstPost), attached once when this opens
  props: { item: { type: Object, required: true }, pending: { type: Array, default: () => [] } },
  emits: ['close', 'changed', 'took'],
  setup(props, { emit }) {
    const st = reactive({ list: (props.item.media || []).map(m => ({ ...m })), busy: '', error: '', over: false, dirty: false, ask: false, rm: '' });
    useUnsaved(() => st.dirty);
    const pickBtn = ref(null), file = ref(null);
    watch(() => props.item, it => { st.list = (it.media || []).map(m => ({ ...m })); st.dirty = false; });
    const url = m => localUrl(props.item.kind, props.item.name, m);

    const asBase64 = f => new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = reject;
      r.readAsDataURL(f);
    });
    async function add(files) {
      const list = [...files];
      st.error = '';
      for (const [i, f] of list.entries()) {
        if (!TYPES.includes(f.type)) { st.error = t('pfm.err.type', { name: f.name }); continue; }
        if (f.size > MAX_MB * 1024 * 1024) { st.error = t('pfm.err.too-large', { name: f.name, max: MAX_MB }); continue; }
        st.busy = t('pfm.busy', { n: i + 1, of: list.length });
        try {
          const r = await api.platformLocalMedia({ kind: props.item.kind, name: props.item.name, files: [{ name: f.name, data: await asBase64(f) }] });
          if (!r.ok) { st.error = t('pfm.err.' + r.error, { name: f.name, max: r.max || MAX_MB }); continue; }
          st.list = r.media; st.dirty = false;
          emit('changed');
        } catch { st.error = t('pfm.err.server'); }
      }
      st.busy = '';
    }
    async function remove(m) {
      st.rm = '';
      st.busy = t('pfm.removing'); st.error = '';
      try { const r = await api.platformLocalMedia({ kind: props.item.kind, name: props.item.name, remove: m.file }); if (r.ok) { st.list = r.media; emit('changed'); } else st.error = t('pfm.err.server'); }
      catch { st.error = t('pfm.err.server'); }
      st.busy = '';
    }
    function move(i, d) {
      const j = i + d;
      if (j < 0 || j >= st.list.length) return;
      const l = st.list.slice(); [l[i], l[j]] = [l[j], l[i]]; st.list = l; st.dirty = true;
    }
    async function save() {
      st.busy = t('pfm.saving'); st.error = '';
      try {
        const r = await api.platformLocalMedia({ kind: props.item.kind, name: props.item.name, order: st.list.map(m => ({ name: m.name, caption: m.caption })) });
        if (r.ok) { st.list = r.media; st.dirty = false; emit('changed'); } else st.error = t('pfm.err.server');
      } catch { st.error = t('pfm.err.server'); }
      st.busy = '';
    }
    function drop(e) { st.over = false; if (e.dataTransfer && e.dataTransfer.files.length) add(e.dataTransfer.files); }
    function chosen(e) { if (e.target.files.length) add(e.target.files); e.target.value = ''; }
    function close() { if (st.busy) return; if (st.dirty) { st.ask = true; return; } emit('close'); }
    function discard() { st.ask = false; st.dirty = false; emit('close'); }
    // Fertig keeps what was put in order or captioned
    async function finish() { if (st.dirty) await save(); if (!st.dirty && !st.error) close(); }
    onMounted(async () => {
      await nextTick(); if (pickBtn.value) pickBtn.value.focus();
      if (props.pending.length) { const files = [...props.pending]; emit('took'); await add(files); }
    });
    const size = n => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    return { t, st, url, add, remove, move, save, drop, chosen, close, discard, finish, pickBtn, file, size };
  },
  template: `
  <DialogShell :title="t('pfm.title', { name: item.title })" size="md" @close="close">
    <div class="pfm pfm-in">
      <p class="p">{{ t('pfm.lead') }}</p>
      <ConfirmRow v-if="st.ask" :question="t('dsp.media.ask')" :yes="t('ds.leave.discard')" :no="t('ds.leave.stay')" @yes="discard" @no="st.ask = false" />

      <div class="pfm-drop" :class="{ over: st.over }" @dragover.prevent="st.over = true" @dragleave="st.over = false" @drop.prevent="drop">
        <span>{{ t('pfm.drop') }}</span>
        <button ref="pickBtn" type="button" class="btn" :disabled="!!st.busy" @click="file.click()">{{ t('pfm.pick') }}</button>
        <input ref="file" type="file" multiple hidden accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,video/mp4,video/webm" @change="chosen">
        <small>{{ t('pfm.types', { max: 40 }) }}</small>
      </div>

      <PlatformError v-if="st.error" :what="t('dsp.fail.media')" :text="st.error" todo="-" />
      <p v-if="!st.list.length" class="tf-empty framed">{{ t('pfm.empty') }}</p>
      <ol v-else class="pfm-list">
        <li v-for="(m, i) in st.list" :key="m.name">
          <span class="pfm-thumb">
            <img v-if="m.type === 'image'" :src="url(m)" alt="" loading="lazy">
            <video v-else :src="url(m) + '#t=0.1'" muted preload="metadata"></video>
            <i v-if="m.type === 'video'" aria-hidden="true">▶</i>
            <b v-if="i === 0" class="pfm-first">{{ t('pfm.first') }}</b>
          </span>
          <span class="pfm-meta">
            <label class="sr-only" :for="'cap-' + i">{{ t('pfm.caption') }}</label>
            <input :id="'cap-' + i" v-model="m.caption" class="inp" :placeholder="t('pfm.caption')" maxlength="300" @input="st.dirty = true">
            <small class="mono">{{ m.name }} · {{ size(m.size) }}<template v-if="!m.committed"> · {{ t('pfm.uncommitted') }}</template></small>
          </span>
          <span class="pfm-acts">
            <button type="button" class="pfm-ic" :disabled="i === 0 || !!st.busy" :aria-label="t('pfm.up')" @click="move(i, -1)">↑</button>
            <button type="button" class="pfm-ic" :disabled="i === st.list.length - 1 || !!st.busy" :aria-label="t('pfm.down')" @click="move(i, 1)">↓</button>
            <button type="button" class="pfm-ic" :disabled="!!st.busy" :aria-label="t('pfm.remove', { name: m.name })" :title="t('pfm.remove', { name: m.name })" @click="st.rm = m.file">✕</button>
          </span>
          <ConfirmRow v-if="st.rm === m.file" class="pfm-ask" :question="t('dsp.media.rm', { name: m.name })" @yes="remove(m)" @no="st.rm = ''" />
        </li>
      </ol>

    </div>
    <template #foot>
      <span class="hintline dsp-foot-note">{{ st.busy || (st.dirty ? t('pfm.dirty') : t('pfm.where')) }}</span>
      <button type="button" class="btn primary" :disabled="!!st.busy" @click="finish">{{ t('pfm.done') }}</button>
    </template>
  </DialogShell>`,
};
