import { computed, reactive, ref, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import { markerFor } from '../core/testing.js';
import { useLayer } from '../core/layers.js';
import { useAnchor } from '../core/anchor.js';

/**
 * The small „Testing“ at a tab of trinity-internal (T-8XPK; core/testing.js, design testing-marker): shown while the
 * feature is younger than 30 days. A click on it (not on the tab) opens a short explanation: what is new, since when
 * it is approved and until when the marker stays — and „Problem melden“: a direct message to the company's admins
 * (decided 2026-11-16: problems go to the company, not to the maker), so the answer comes back in Chat › Direkt.
 * Esc or a click elsewhere closes it. It hangs at the marker (core/anchor.js): below it, above when there is no room,
 * along when the page scrolls, closed when the marker scrolls out of sight.
 */
export default {
  props: {
    where: { type: String, required: true },   // 'nav' | 'project'
    tab: { type: String, required: true },
    label: { type: String, default: '' },      // the tab's name, for the explanation
  },
  setup(props) {
    const m = computed(() => markerFor(props.where, props.tab));
    const st = reactive({ open: false, report: false, text: '', busy: false, sent: false, err: '' });
    const pos = reactive({ left: 0, top: 0, maxHeight: 0 });
    const el = ref(null), pop = ref(null);
    const day = d => d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
    function toggle() {
      if (st.open) { st.open = false; return; }
      Object.assign(st, { open: true, report: false, sent: false, err: '' });
    }
    useAnchor(() => st.open, { anchor: el, pop, width: 300, set: p => Object.assign(pos, p), close: () => { st.open = false; } });
    const away = e => { if (st.open && el.value && !el.value.contains(e.target) && !e.target.closest?.('.tt-pop')) st.open = false; };
    document.addEventListener('pointerdown', away, true);
    onBeforeUnmount(() => document.removeEventListener('pointerdown', away, true));
    useLayer(() => st.open, () => { st.open = false; });
    const online = computed(() => !!(platform.url && platform.me));
    // the report: a direct chat with every admin of the company (not oneself), the text with the feature's name
    async function send() {
      const text = st.text.trim();
      if (!text || st.busy) return;
      st.busy = true; st.err = '';
      try {
        const me = platform.me && platform.me.id;
        const admins = ((await api.platformPeople()).people || []).filter(p => p.role === 'admin' && p.id !== me).map(p => p.id);
        if (!admins.length) { st.err = t('tt.report.noadmin'); return; }
        const r = await api.workDOpen(admins);
        if (!r.ok) { st.err = t('tt.report.err'); return; }
        const s = await api.workDSay(r.chat.id, t('tt.report.msg', { name: props.label, text }));
        if (s && s.ok === false) { st.err = t('tt.report.err'); return; }
        Object.assign(st, { sent: true, report: false, text: '' });
      } catch { st.err = t('tt.report.err'); } finally { st.busy = false; }
    }
    return { t, m, st, pos, el, pop, day, toggle, online, send };
  },
  template: `<span v-if="m" ref="el" class="tt-mark" :title="t('tt.aria', { since: day(m.since) })" :aria-label="t('tt.aria', { since: day(m.since) })" @click.stop.prevent="toggle">{{ t('tt.mark') }}<Teleport to="body"><span v-if="st.open" ref="pop" class="tt-pop" role="dialog" :aria-label="t('tt.title', { name: label })" :style="{ left: pos.left + 'px', top: pos.top + 'px', maxHeight: pos.maxHeight + 'px' }" @click.stop>
    <b>{{ t('tt.title', { name: label }) }}</b>
    <span>{{ t('tt.f.' + m.id) }}</span>
    <small>{{ t('tt.since', { since: day(m.since), until: day(m.until) }) }}</small>
    <span v-if="st.sent" class="tt-ok" role="status">{{ t('tt.report.sent') }}</span>
    <form v-else-if="st.report" class="tt-form" @submit.prevent="send">
      <textarea v-model="st.text" class="inp" rows="3" maxlength="2000" :placeholder="t('tt.report.ph')" :aria-label="t('tt.report.ph')"></textarea>
      <span class="tt-acts"><button class="link" type="button" @click="st.report = false">{{ t('tf.remove.no') }}</button><button class="btn sm primary" type="submit" :disabled="!st.text.trim() || st.busy">{{ t('tt.report.send') }}</button></span>
    </form>
    <span v-else class="tt-acts"><button class="btn sm" type="button" :disabled="!online" :title="online ? '' : t('tt.report.preview')" @click="st.report = true">{{ t('tt.report') }}</button><small v-if="!online">{{ t('tt.report.preview') }}</small></span>
    <span v-if="st.err" class="err" role="alert">{{ st.err }}</span>
  </span></Teleport></span>`,
};
