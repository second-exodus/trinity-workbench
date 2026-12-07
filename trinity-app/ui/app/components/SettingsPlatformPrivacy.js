import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import StateLine from './StateLine.js';

/**
 * Settings of trinity-internal › Admin › Datenschutz (design entwicklung/design/datenschutz-v1.html): what shows
 * something about a person can be switched off for the whole company, and the server then does not take the data.
 * How long things are kept. Every change stands with date and admin below, so nothing is switched on quietly.
 * The sheet is a template for the data protection officer and the works council, not a finished contract.
 */
const SWITCHES = ['status', 'names', 'personCounts', 'transcript', 'mail', 'busy'];
const PERIODS = { channels: [730, 365, 0], direct: [365, 90, 0], news: [365, 90, 0], calls: [90, 30, 0] };
export default {
  components: { StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', p: null, log: [], saved: false, saveError: '' });
    async function changes() { const r = await api.platformAudit('', 50, 'privacy').catch(() => null); st.log = r && r.ok ? r.entries : []; }
    onMounted(async () => {
      try { const r = await api.platformPrivacy(); if (r.ok) st.p = r; else st.error = r.error; }
      catch { st.error = 'unreachable'; }
      finally { st.loading = false; }
      await changes();
    });
    async function save(body) {
      st.saved = false; st.saveError = '';
      try {
        const r = await api.platformPrivacySave(body);
        if (r.ok) { st.p = r; platform.privacy = r; st.saved = true; await changes(); } else st.saveError = r.error;
      } catch { st.saveError = 'unreachable'; }
    }
    const flip = k => save({ [k]: !st.p[k] });
    const period = (k, e) => save({ retention: { [k]: Number(e.target.value) } });
    const span = d => (!d ? t('pfa.priv.forever') : d % 365 === 0 ? t(d === 365 ? 'pfa.priv.year' : 'pfa.priv.years', { n: d / 365 }) : t('pfa.priv.days', { n: d }));
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };
    return { t, st, flip, period, span, when, SWITCHES, PERIODS };
  },
  template: `
  <div class="ep-stack">
    <StateLine v-if="st.loading" loading />
    <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('pfa.err.' + st.error) }}</p></div>
    <template v-else>
      <div class="locks cn-box">
        <h4>{{ t('pfa.priv.sw') }}<span>{{ t('pfa.priv.forall') }}</span></h4>
        <div v-for="k in SWITCHES" :key="k" class="srow">
          <b>{{ t('pfa.priv.' + k) }}</b><small>{{ t('pfa.priv.' + k + '.d') }}</small>
          <span class="ep-ctl"><button class="sw" type="button" role="switch" :aria-checked="String(st.p[k])" :aria-label="t('pfa.priv.' + k)" @click="flip(k)"></button></span>
        </div>
        <div class="srow"><b>{{ t('pfa.priv.view') }}</b><small>{{ t('pfa.priv.view.d') }}</small></div>
        <div class="cn-in"><small class="hintline">{{ t('pfa.priv.never') }}</small></div>
      </div>

      <div class="locks cn-box">
        <h4>{{ t('pfa.priv.keep') }}<span>{{ t('pfa.priv.keep.tag') }}</span></h4>
        <div v-for="(opts, k) in PERIODS" :key="k" class="srow">
          <b>{{ t('pfa.priv.keep.' + k) }}</b><small>{{ t('pfa.priv.keep.' + k + '.d') }}</small>
          <span class="ep-ctl"><select class="inp" :value="st.p.retention[k]" :aria-label="t('pfa.priv.keep.' + k)" @change="period(k, $event)"><option v-for="o in (opts.includes(st.p.retention[k]) ? opts : [st.p.retention[k], ...opts])" :key="o" :value="o">{{ span(o) }}</option></select></span>
        </div>
      </div>
      <p v-if="st.saved" class="note" role="status">{{ t('cn.setup.saved') }}</p>
      <p v-if="st.saveError" class="err" role="alert">{{ t('pfa.err.' + st.saveError) }}</p>

      <div class="locks cn-box">
        <h4>{{ t('pfa.priv.sheet') }}<span>{{ t('pfa.only') }}</span></h4>
        <div class="srow"><b>{{ t('pfa.priv.sheet.b') }}</b><small>{{ t('pfa.priv.sheet.d') }}</small><span class="ep-ctl"><a class="btn sm" href="/api/platform/privacy-sheet.md" download="datenschutz-blatt.md">{{ t('pfa.log.download') }}</a></span></div>
      </div>

      <div class="locks cn-box">
        <h4>{{ t('pfa.priv.changes') }}<span>{{ t('pfa.only') }}</span></h4>
        <p v-if="!st.log.length" class="srow"><small>{{ t('pfa.priv.changes.none') }}</small></p>
        <div v-for="e in st.log" :key="e.id" class="srow"><b>{{ e.name }}: {{ e.detail }}</b><small>{{ when(e.at) }}</small></div>
      </div>
    </template>
  </div>`,
};
