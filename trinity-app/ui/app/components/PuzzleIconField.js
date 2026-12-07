import { Icon } from './Icon.js';
import { reactive, ref, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { useLayer } from '../core/layers.js';
import { icons, hasIcon, loadIcons, shrink } from '../core/icons.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleImageBuild from './PuzzleImageBuild.js';
import ConfirmRow from './ConfirmRow.js';

/**
 * The picture of a puzzle in the head of its page (design: entwicklung/design/puzzle-bilder.html): a small tile, the rest is
 * in its menu: make one with the AI (Bild bauen, a dialog), choose or replace a file, delete. „Ändern“ leads to
 * Einstellungen › <Puzzle> › Ordner.
 */
export default {
  components: { Icon, PuzzleIcon, PuzzleImageBuild, ConfirmRow },
  props: { kind: { type: String, required: true }, id: { type: String, required: true }, name: { type: String, default: '' }, settings: { type: String, default: '' } },
  setup(props) {
    const st = reactive({ busy: false, error: '', ask: false, where: '', build: false, open: false });
    const file = ref(null), menu = ref(null), btn = ref(null);
    function shut() { st.open = false; st.ask = false; }
    useLayer(() => st.open, shut, { el: menu, keep: [btn], outside: true });
    const has = computed(() => hasIcon(props.kind, props.id));
    const path = computed(() => { const x = icons.map[`${props.kind}:${props.id}`]; return x ? x.path : st.where ? st.where + '.webp' : ''; });
    const text = (code, max) => t('pic.err.' + code, { kb: max || (icons.settings && icons.settings.maxKb) || 100 });

    async function where() { try { st.where = (await api.puzzleIconTarget(props.kind, props.id)).target || ''; } catch { st.where = ''; } }
    onMounted(() => { loadIcons(); where(); });

    async function send(picture) {
      st.busy = true; st.error = '';
      try {
        const r = await api.puzzleIconSet({ kind: props.kind, id: props.id, file: picture });
        if (!r.ok) { st.error = text(r.error, r.max); st.open = true; return false; }
        await loadIcons(true);
        return true;
      } catch (e) { st.error = e.message; st.open = true; return false; } finally { st.busy = false; }
    }
    async function chosen(e) {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try { const s = icons.settings || {}; await send(await shrink(f, s.px, s.maxKb)); } catch { st.error = text('not-image'); st.open = true; }
    }
    async function remove() {
      st.ask = false; st.busy = true; st.error = '';
      try {
        const r = await api.puzzleIconSet({ kind: props.kind, id: props.id, remove: true });
        if (!r.ok) st.error = text(r.error); else st.open = false;
        await loadIcons(true);
        await where();
      } catch (e) { st.error = e.message; } finally { st.busy = false; }
    }
    function build() { shut(); st.error = ''; st.build = true; }
    function pick() { shut(); st.error = ''; file.value.click(); }
    const change = () => { shut(); openSettings(props.settings || props.kind); };

    return { st, t, file, menu, btn, has, path, chosen, remove, build, pick, change };
  },
  template: `
  <div class="pi-hw">
    <button ref="btn" type="button" class="pi-hp" aria-haspopup="menu" :aria-expanded="String(st.open)" :aria-label="t('pic.h')" :title="t('pic.h')" :disabled="st.busy" data-trinity="icon.field" @click="st.open = !st.open">
      <PuzzleIcon :kind="kind" :id="id" />
      <span class="pi-pen" aria-hidden="true"><Icon name="close" /></span>
    </button>
    <div v-if="st.open" ref="menu" class="pi-menu" role="menu" :aria-label="t('pic.h')">
      <button type="button" class="pi-mi" role="menuitem" @click="build">{{ t('pic.ai') }} …</button>
      <button type="button" class="pi-mi" role="menuitem" @click="pick">{{ t(has ? 'pic.replace' : 'pic.choose') }} …</button>
      <button v-if="has" type="button" class="pi-mi" role="menuitem" :aria-expanded="String(st.ask)" @click="st.ask = true">{{ t('pic.remove') }}</button>
      <ConfirmRow v-if="st.ask" :question="t('pic.remove.ask')" @yes="remove" @no="st.ask = false" />
      <p v-if="st.error" class="err" role="alert"><b>{{ st.error }}</b></p>
      <div class="pi-menu-f">
        <small class="hintline">{{ t('pic.hint') }}</small>
        <small v-if="path" class="hintline">{{ t('pic.where') }} <code>{{ path }}</code> <button type="button" class="link accent" @click="change">{{ t('fo.change') }} ›</button></small>
      </div>
    </div>
    <input ref="file" type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" :aria-label="t('pic.choose')" @change="chosen">
    <PuzzleImageBuild v-if="st.build" :kind="kind" :id="id" :name="name || id" @close="st.build = false" />
  </div>`,
};
