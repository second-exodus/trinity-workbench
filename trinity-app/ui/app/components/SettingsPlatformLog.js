import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import StateLine from './StateLine.js';

/**
 * Settings of trinity-internal › Admin › Protokoll: who changed rights, published or removed something. Newest first,
 * kept 365 days, and as a file for whoever has to check it.
 */
const PAGE = 100;
export default {
  components: { StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', entries: [], more: false, busy: false });
    async function load(before = '') {
      st.busy = true;
      try {
        const r = await api.platformAudit(before, PAGE);
        if (!r.ok) { st.error = r.error; return; }
        st.entries = before ? [...st.entries, ...r.entries] : r.entries;
        st.more = r.entries.length === PAGE;
        st.error = '';
      } catch { st.error = 'unreachable'; }
      finally { st.loading = false; st.busy = false; }
    }
    onMounted(() => load());
    const more = () => load(st.entries[st.entries.length - 1].at);
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
    const line = e => t('pfa.log.k.' + e.kind, { target: e.target || '', detail: e.detail || '' });
    return { t, st, more, when, line };
  },
  template: `
  <div class="locks cn-box">
    <h4>{{ t('pfset.log') }}<span>{{ t('pfa.log.tag') }}</span></h4>
    <StateLine v-if="st.loading" loading />
    <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('pfa.err.' + st.error) }}</p></div>
    <template v-else>
      <p v-if="!st.entries.length" class="srow"><small>{{ t('pfa.log.empty') }}</small></p>
      <div v-for="e in st.entries" :key="e.id" class="srow pfa-line"><b>{{ e.name }} {{ line(e) }}</b><small>{{ when(e.at) }}</small></div>
      <div v-if="st.more" class="cn-in"><button type="button" class="link" :disabled="st.busy" @click="more">{{ t('pfa.log.more') }}</button></div>
      <div class="srow">
        <b>{{ t('pfa.log.file') }}</b><small>{{ t('pfa.log.file.d') }}</small>
        <span class="ep-ctl"><a class="btn sm" href="/api/platform/audit.csv" download="protokoll.csv">{{ t('pfa.log.download') }}</a></span>
      </div>
    </template>
  </div>`,
};
