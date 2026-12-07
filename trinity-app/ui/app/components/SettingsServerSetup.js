import { computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { platform } from '../core/platform.js';
import { sv, loadServerSetup, openFlow, flowList, flowSteps, pageOf, count } from '../core/server-setup.js';
import StateLine from './StateLine.js';

/**
 * trinity-internal › Einstellungen › Admin › Server einrichten (contract 1.64, design server-einrichten.html v2): the
 * overview after the guided flow — a bar with how much is in order, then every step with its state and one sentence
 * what it means for the people. „Einrichten“ opens the flow right at that slide, „Geführt einrichten“ goes through
 * everything open; Anmeldung and Protokoll lead to their own pages. In the Installer (screens/Installer.js) the sign-in
 * is a slide too and the log has no page there.
 */
const ORDER = ['run', 'address', 'db', 'auth', 'mail', 'turn', 'backup', 'repo', 'log'];
const since = iso => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export default {
  components: { StateLine },
  setup() {
    onMounted(loadServerSetup);
    const rows = computed(() => ORDER.map(id => sv.steps.find(s => s.id === id)).filter(Boolean));
    const counts = computed(() => ({ n: rows.value.length, ok: rows.value.filter(s => s.state === 'ok').length, no: rows.value.filter(s => s.state === 'no').length, warn: rows.value.filter(s => s.state === 'warn').length }));
    // the names of the sign-in ways as Plattform einrichten › Anmeldung calls them
    const ways = w => (w || []).map(x => t(x === 'open' ? 'cn.setup.auth.open' : 'pfa.signin.' + x)).join(' · ');
    // one sentence per step: what is set up, or what is missing means for the people
    function detail(s) {
      const f = s.facts || {};
      switch (s.id) {
        // the counts in one and many (sv.n.*.one); before, „1 Personen“
        case 'run': return t('sv.d.run', { contract: f.contract, since: since(f.since), people: count('sv.n.people', f.people), projects: count('sv.n.projects', f.projects) });
        case 'address': return s.state === 'ok' ? f.publicUrl + (f.trustProxy ? ' · ' + t('sv.d.proxy') : '') : t('sv.d.address.no');
        case 'db': return s.state === 'ok' ? t('cn.setup.db.' + f.db) : t('sv.d.db.warn');
        case 'auth': return s.state === 'ok' ? ways(f.ways) + (f.domains ? ' · ' + t('sv.d.domains', { n: f.domains }) : '') : t('sv.d.auth.open');
        case 'mail': return s.state === 'ok' ? t('sv.d.mail.ok', { host: f.host, from: f.from }) : t('sv.d.mail.no');
        case 'turn': return s.state === 'ok' ? t('sv.d.turn.ok') : t('sv.d.turn.warn');
        case 'backup': return f.at ? t(s.state === 'ok' ? 'sv.d.backup.ok' : 'sv.d.backup.same', { at: f.at, keep: f.keep, copy: f.copy }) : t('sv.d.backup.no');
        case 'repo': return s.state === 'ok' ? t('sv.d.repo.ok', { where: t('sv.where.' + f.key) }) : t('sv.d.repo.no');
        case 'log': return f.problems ? count('sv.d.log.warn', f.problems) : t('sv.d.log.ok');
        default: return '';
      }
    }
    const canFlow = id => flowSteps().includes(id);
    function act(s) { if (pageOf(s.id)) platform.settings = pageOf(s.id); else openFlow(s.id); }
    const actLabel = s => (pageOf(s.id) ? t('sv.open.' + pageOf(s.id)) : s.state === 'ok' ? t('sv.change') : t('sv.do'));
    const pct = computed(() => (counts.value.n ? Math.round(counts.value.ok / counts.value.n * 100) : 0));
    return { t, count, sv, rows, counts, detail, canFlow, act, actLabel, pct, openFlow, flowList, pageOf };
  },
  template: `
  <div class="ep-stack sv-ov">
    <div class="sv-ov-head"><p class="ep-lead">{{ t('sv.lead') }}</p><button type="button" class="btn primary sm" :disabled="!flowList().length" @click="openFlow()">{{ t('sv.guided') }}</button></div>
    <StateLine v-if="!sv.loaded && sv.busy" loading />
    <p v-else-if="sv.error" class="err" role="alert">{{ t('cn.setup.err.' + sv.error) }}</p>
    <template v-else-if="sv.loaded">
      <div class="sv-sum"><div class="sv-bar"><i :style="{ width: pct + '%' }"></i></div><span>{{ t('sv.sum', counts) }}</span></div>
      <section class="locks cn-box sv-rows">
        <div v-for="s in rows" :key="s.id" class="sv-row" :class="'s-' + s.state">
          <i class="sv-dot" aria-hidden="true"></i>
          <div><b>{{ t('sv.step.' + s.id) }}</b><small>{{ detail(s) }}</small></div>
          <span class="sv-st">{{ t('sv.state.' + s.state) }}</span>
          <button v-if="canFlow(s.id) || pageOf(s.id)" type="button" class="btn sm" :class="{ primary: s.state === 'no' }" @click="act(s)">{{ actLabel(s) }}</button><span v-else></span>
        </div>
      </section>
    </template>
  </div>`,
};
