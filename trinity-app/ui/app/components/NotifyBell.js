import { reactive, ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { inbox, inboxUnread, watchInbox, loadInbox, readAllNotes } from '../core/notify.js';
import { platform, platformOn } from '../core/platform.js';
import { show } from '../core/store.js';
import { leaveOk } from '../core/leave.js';
import { useLayer } from '../core/layers.js';
import { screen } from '../core/screen.js';
import { Icon } from './Icon.js';
import NotifyList from './NotifyList.js';

/**
 * The bell in the head (Mitteilungen, design trinity-design/screens/internal/mitteilungen.html, F1): in the workbench
 * left of „Live“ (App.js), in the internal in the browser next to the person's menu (screens/Platform.js). The number
 * counts what is unread (core/notify.js, live). A click opens the popover: „Mitteilungen“ with „Alle gelesen“, the
 * filters and the newest entries (components/NotifyList.js), „Alle ansehen“ (the page Ich › Mitteilungen) and the way
 * to Einstellungen › Benachrichtigungen. Esc or a click beside it closes it (core/layers.js), the focus goes back to
 * the bell. The popover lies in <body> (a glass head would hold a fixed layer inside it) and is placed from the bell's
 * box, divided by the zoom of large screens (core/screen.js).
 */
let seq = 0;

export default {
  components: { Icon, NotifyList },
  setup() {
    watchInbox();
    const id = 'nt-pop-' + (++seq);
    const st = reactive({ open: false, top: 0, left: 0, width: 452, maxH: 640 });
    const btn = ref(null), pop = ref(null);
    const n = computed(inboxUnread);
    const label = computed(() => (n.value ? t('nt.bell.n', { n: n.value }) : t('nt.title')));
    function place() {
      if (!btn.value) return;
      const z = screen.zoom || 1;
      const r = btn.value.getBoundingClientRect();
      const vw = window.innerWidth / z, vh = window.innerHeight / z;
      const w = Math.min(452, vw - 32);
      const start = I18n.dir() === 'rtl' ? r.left / z - 8 : r.right / z + 8 - w;
      Object.assign(st, { width: w, left: Math.max(16, Math.min(start, vw - 16 - w)), top: r.bottom / z + 8 });
      st.maxH = Math.max(240, Math.min(760, vh - st.top - 16));
    }
    async function openPop() {
      place();
      st.open = true;
      inbox.views++;
      loadInbox();
      await nextTick();
      if (pop.value) pop.value.focus();
    }
    function close(back = true) {
      if (!st.open) return;
      st.open = false;
      inbox.views = Math.max(0, inbox.views - 1);
      if (back && btn.value) btn.value.focus();
    }
    const toggle = () => (st.open ? close() : openPop());
    useLayer(() => st.open, () => close(), { el: pop, keep: [btn], outside: true });
    // the focus left the popover (Tab past its end): it closes, the focus stays where it went
    function left(e) { const to = e.relatedTarget; if (to && pop.value && !pop.value.contains(to) && to !== btn.value) close(false); }
    const onResize = () => { if (st.open) place(); };
    onMounted(() => window.addEventListener('resize', onResize));
    onBeforeUnmount(() => { window.removeEventListener('resize', onResize); if (st.open) inbox.views = Math.max(0, inbox.views - 1); });
    // „Alle ansehen“: the page lives in the internal (there whenever it is: connected or the preview)
    const pageOk = computed(() => platformOn());
    async function all() {
      if (!(await leaveOk())) return;
      close(false);
      Object.assign(platform, { settings: '', item: '', take: '', person: '', project: '', from: null, tab: 'notes' });
      show('platform');
    }
    const settingsOk = computed(() => !!(platform.url && platform.me));
    async function settings() {
      if (!(await leaveOk())) return;
      close(false);
      platform.settings = 'notify';
      show('platform');
    }
    const went = () => close(false);
    return { t, id, st, btn, pop, n, label, toggle, left, pageOk, all, settingsOk, settings, went, inbox, readAllNotes };
  },
  template: `
  <span class="nt-bell-wrap">
    <button ref="btn" type="button" class="icon-btn nt-bell" :class="{ on: st.open }" aria-haspopup="dialog" :aria-expanded="String(st.open)" :aria-controls="st.open ? id : null" :aria-label="label" :title="label" @click="toggle">
      <Icon name="notes" /><span v-if="n" class="nt-n" aria-hidden="true">{{ n > 99 ? '99+' : n }}</span>
    </button>
    <Teleport to="body">
      <div v-if="st.open" :id="id" ref="pop" class="nt-pop" role="dialog" :aria-labelledby="id + '-h'" tabindex="-1"
        :style="{ top: st.top + 'px', left: st.left + 'px', width: st.width + 'px', maxHeight: st.maxH + 'px' }" @focusout="left">
        <div class="nt-pop-h">
          <b :id="id + '-h'">{{ t('nt.title') }}</b>
          <button type="button" class="link accent" :disabled="!n" @click="readAllNotes">{{ t('nt.allRead') }}</button>
        </div>
        <NotifyList :limit="pageOk ? 6 : 0" @went="went" />
        <div v-if="pageOk || settingsOk" class="nt-pop-f">
          <button v-if="pageOk" type="button" class="link accent" @click="all">{{ t('nt.all') }}</button>
          <button v-if="settingsOk" type="button" class="link" @click="settings">{{ t('nt.settings') }}</button>
        </div>
      </div>
    </Teleport>
  </span>`,
};
