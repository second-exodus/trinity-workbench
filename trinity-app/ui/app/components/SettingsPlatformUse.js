import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import StateLine from './StateLine.js';

/**
 * Settings of trinity-internal › Admin › Nutzen: what the platform brought in the last 30 days.
 * For the company and per item, never per person (decision F3).
 */
export default {
  components: { StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', r: null });
    onMounted(async () => {
      try {
        const r = await api.platformUsage();
        if (!r.ok) st.error = r.error; else st.r = r;
      } catch { st.error = 'unreachable'; }
      finally { st.loading = false; }
    });
    function money(n, currency) {
      if (n === null || n === undefined) return '–';
      try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(n); }
      catch { return n.toLocaleString() + (currency ? ' ' + currency : ''); }
    }
    const where = n => t(n === 1 ? 'pfa.use.in1' : 'pfa.use.in', { n });
    return { t, st, money, where };
  },
  template: `
  <div class="locks cn-box">
    <h4>{{ t('pfset.use') }}<span>{{ t('pfa.use.tag') }}</span></h4>
    <StateLine v-if="st.loading" loading />
    <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('pfa.err.' + st.error) }}</p></div>
    <template v-else>
      <div class="cn-in">
        <div class="cards">
          <div class="card"><small>{{ t('pfa.use.projects') }}</small><div class="n">{{ st.r.projects }}</div></div>
          <div class="card"><small>{{ t('pfa.use.shared') }}</small><div class="n">{{ st.r.shared }}</div></div>
          <div class="card"><small>{{ t('pfa.use.taken') }}</small><div class="n">{{ st.r.taken }}</div></div>
          <div class="card"><small>{{ t('pfa.use.cost') }}</small><div class="n">{{ money(st.r.cost, st.r.currency) }}</div></div>
        </div>
      </div>
      <p v-if="!st.r.items.length" class="srow"><small>{{ t('pfa.use.empty') }}</small></p>
      <div v-for="i in st.r.items" :key="i.id" class="srow pfa-line"><b>{{ i.name }}</b><small>{{ where(i.projects) }} · {{ t('pf.kindh.' + i.kind) }}</small></div>
    </template>
  </div>`,
};
