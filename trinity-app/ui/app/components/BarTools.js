import { ref, reactive, computed } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { app } from '../core/store.js';
import { look } from '../core/look.js';
import { useLayer } from '../core/layers.js';
import { screen } from '../core/screen.js';
import { Icon } from './Icon.js';

/**
 * The wrench at the top right of the workbench (draft „Fehler oder Wunsch melden“ Fassung 4, trinity-design
 * screens/rueckmeldungen): one menu instead of the „?“ and the brush. Erklärung zeigen (App.js help), a line, then
 * Aussehen und Sprache (the panel the brush opened, components/LookPanel.js) with what is chosen now beside it. The
 * mascot is not here: it is a section of Einstellungen › Aussehen (docs/maskottchen.md). Hilfe und FAQ and Fehler oder Wunsch melden
 * come into this menu when the help pages and the reporting are live. The menu lies on the body (like the bell's), so the
 * mini chat and the pages never cover it.
 */
export default {
  emits: ['explain'],
  components: { Icon },
  setup(_, { emit }) {
    const open = ref(false), btn = ref(null), pop = ref(null);
    const at = reactive({ top: 0, left: 0, width: 320 });
    function place() {
      if (!btn.value) return;
      const z = screen.zoom || 1, r = btn.value.getBoundingClientRect(), vw = window.innerWidth / z;
      const w = Math.min(320, vw - 32), start = I18n.dir() === 'rtl' ? r.left / z : r.right / z - w;
      Object.assign(at, { width: w, left: Math.max(16, Math.min(start, vw - 16 - w)), top: r.bottom / z + 6 });
    }
    function toggle() { if (!open.value) place(); open.value = !open.value; }
    useLayer(() => open.value, () => { open.value = false; }, { el: pop, keep: [btn], outside: true });
    const langName = computed(() => (I18n.state.languages.find(l => l.code === I18n.state.lang) || {}).name || I18n.state.lang);
    const lookNow = computed(() => langName.value + ' · ' + t('look.mode.' + (['light', 'dark'].includes(look.mode) ? look.mode : 'system')));
    function pick(what) {
      open.value = false;
      if (what === 'explain') emit('explain');
      else if (what === 'look') app.lookOpen = true;
    }
    return { t, open, at, btn, pop, toggle, lookNow, pick };
  },
  template: `
  <span class="btm">
    <button ref="btn" class="icon-btn" type="button" :aria-label="t('bar.tools')" :title="t('bar.tools')" aria-haspopup="menu" :aria-expanded="String(open)" @click="toggle"><Icon name="wrench" /></button>
    <Teleport to="body"><div v-if="open" ref="pop" class="btm-pop" role="menu" :style="{ top: at.top + 'px', left: at.left + 'px', width: at.width + 'px' }">
      <button type="button" role="menuitem" @click="pick('explain')"><span>{{ t('bar.help') }}</span></button>
      <div class="btm-sep" role="separator"></div>
      <button type="button" role="menuitem" @click="pick('look')"><span>{{ t('bar.look') }}</span><small>{{ lookNow }}</small></button>
    </div></Teleport>
  </span>`,
};
