// Brain › Agents › Läufe › Läufe (task T-QBSY, plan step 5): every run as a table over the whole width — numbers on top,
// a search, filters (agent or team, status, trigger, where, period) and grouping (none, agent, team). The rows come
// from GET /api/agent-runs/all (lib/agent-run-index.js), filtered there; a click opens the run on the Trinity page,
// the only run page (ChatRunPane.js). Looking back happens here, working there.
//
//   props   agents (names for the filter, from the overview), readOnly (the internal: no jump to Trinity — a click emits
//           open with the row, the page shows its own run page), rows (the internal passes its own rows instead of loading)
//   emits   open (row) when readOnly
import { computed, onBeforeUnmount, onMounted, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { onAgentRuns } from '../core/live.js';
import { arText as tr, arRequest, openText } from '../core/agent-runs.js';
import { app, show } from '../core/store.js';
import { openRun } from '../core/chat.js';
import { num, dollars, duration, when, statusText } from './agent-run-bits.js';

const STATUSES = ['running', 'waiting', 'done', 'failed', 'stopped', 'incomplete', 'loop', 'time', 'queued'];
const TRIGGERS = ['manual', 'schedule', 'event', 'source', 'webhook', 'message', 'test'];
const WHERES = ['here', 'worktree', 'runner', 'github', 'azure'];
const PERIODS = { 7: 7, 30: 30, 90: 90, all: 0 };
const BAD = ['failed', 'loop', 'time', 'stopped', 'incomplete'];

export default {
  name: 'RunTable',
  props: { agents: { type: Array, default: () => [] }, readOnly: { type: Boolean, default: false }, rows: { type: Array, default: null } },
  emits: ['open'],
  setup(props, { emit }) {
    const st = reactive({ q: '', agent: '', status: '', trigger: '', where: '', period: '30', group: 'agent',
      rows: [], total: 0, more: false, next: '', loading: true, error: '' });
    const query = () => {
      const f = { limit: 100 };
      for (const k of ['q', 'agent', 'status', 'trigger', 'where']) if (st[k]) f[k] = st[k];
      const days = PERIODS[st.period];
      if (days) f.from = new Date(Date.now() - days * 864e5).toISOString();
      return f;
    };
    let revision = 0;
    async function load(more = false) {
      if (props.rows) return;
      const current = ++revision;
      st.loading = true;
      try {
        const r = await arRequest('/all', { query: { ...query(), ...(more && st.next ? { before: st.next } : {}) } });
        if (current !== revision) return;
        st.rows = more ? [...st.rows, ...r.rows] : r.rows;
        Object.assign(st, { total: r.total, more: r.more, next: r.next, error: '' });
      } catch (e) { if (current === revision) st.error = e.message; }
      finally { if (current === revision) st.loading = false; }
    }
    // the internal's rows, filtered here (it sends them all)
    const shown = computed(() => {
      if (!props.rows) return st.rows;
      const q = st.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const from = PERIODS[st.period] ? new Date(Date.now() - PERIODS[st.period] * 864e5).toISOString() : '';
      return props.rows.filter(r => (!st.agent || r.agent === st.agent || r.team === st.agent) && (!st.status || r.status === st.status)
        && (!st.trigger || r.trigger === st.trigger) && (!st.where || r.where === st.where) && (!from || r.start >= from)
        && q.every(w => [r.id, r.agent, r.team, r.title, r.task].join(' ').toLowerCase().includes(w)));
    });
    const total = computed(() => props.rows ? shown.value.length : st.total);
    // the numbers over what is loaded (the newest up to 100, more after „Mehr laden“)
    const kpi = computed(() => {
      const rows = shown.value;
      const minutes = rows.map(r => r.minutes).filter(m => typeof m === 'number');
      return {
        failed: rows.filter(r => BAD.includes(r.status)).length,
        open: rows.reduce((n, r) => n + (r.resultsOpen || 0), 0),
        usd: rows.reduce((n, r) => n + (r.usd || 0), 0),
        minutes: minutes.length ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length * 10) / 10 : null,
      };
    });
    const who = r => r.kind === 'team' ? (r.title || r.team || r.id) : (r.agent || r.id);
    const groups = computed(() => {
      if (st.group === 'none') return [{ key: '', label: '', rows: shown.value }];
      const by = new Map();
      for (const r of shown.value) {
        if (st.group === 'team' && r.kind !== 'team') continue;
        const key = who(r);
        if (!by.has(key)) by.set(key, []);
        by.get(key).push(r);
      }
      return [...by].map(([key, rows]) => ({ key, rows, label: key,
        bad: rows.filter(r => BAD.includes(r.status)).length }));
    });
    const agentOptions = computed(() => [...new Set([...props.agents, ...shown.value.map(who)].filter(Boolean))].sort());
    const triggerText = r => r.job ? r.job : tr('trigger.' + (r.trigger || 'manual'));
    const whereText = w => t('arl.ui.tbl.where.' + w);
    function open(r) {
      if (props.readOnly) { emit('open', r); return; }
      app.homeTab = 'ai'; show('home');
      openRun(r.id, r.run);
    }

    let timer;
    watch(() => [st.agent, st.status, st.trigger, st.where, st.period], () => load());
    watch(() => st.q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
    onAgentRuns(() => { if (!props.rows) load(); });
    onMounted(load);
    onBeforeUnmount(() => { clearTimeout(timer); revision++; });

    return { st, t, tr, STATUSES, TRIGGERS, WHERES, PERIODS, shown, total, kpi, groups, agentOptions, who, triggerText, whereText, open, load,
      num, dollars, duration, when, statusText, openText };
  },
  template: `
  <div class="rt-tbl-view">
    <div class="rt-kpis">
      <span><b>{{ num(total) }}</b> {{ tr('tbl.runs') }}</span>
      <span><b>{{ num(kpi.failed) }}</b> {{ tr('tbl.failed') }}</span>
      <span v-if="kpi.open"><b>{{ num(kpi.open) }}</b> {{ tr('tbl.open') }}</span>
      <span><b>{{ duration(kpi.minutes) }}</b> {{ tr('tbl.avg') }}</span>
      <span v-if="kpi.usd"><b>{{ dollars(kpi.usd) }}</b> {{ tr('tbl.cost') }}</span>
    </div>
    <div class="rt-filters">
      <input v-model="st.q" class="ar-input rt-search" type="search" :placeholder="tr('tbl.search')" :aria-label="tr('tbl.search')">
      <label class="rt-f"><span>{{ tr('tbl.f.agent') }}</span><select v-model="st.agent" class="ar-input"><option value="">{{ tr('tbl.all') }}</option><option v-for="a in agentOptions" :key="a" :value="a">{{ a }}</option></select></label>
      <label class="rt-f"><span>{{ tr('tbl.f.status') }}</span><select v-model="st.status" class="ar-input"><option value="">{{ tr('tbl.all') }}</option><option v-for="s in STATUSES" :key="s" :value="s">{{ statusText(s) }}</option></select></label>
      <label class="rt-f"><span>{{ tr('tbl.f.trigger') }}</span><select v-model="st.trigger" class="ar-input"><option value="">{{ tr('tbl.all') }}</option><option v-for="x in TRIGGERS" :key="x" :value="x">{{ tr('trigger.' + x) }}</option></select></label>
      <label class="rt-f"><span>{{ tr('tbl.f.where') }}</span><select v-model="st.where" class="ar-input"><option value="">{{ tr('tbl.all') }}</option><option v-for="w in WHERES" :key="w" :value="w">{{ whereText(w) }}</option></select></label>
      <label class="rt-f"><span>{{ tr('tbl.f.period') }}</span><select v-model="st.period" class="ar-input"><option v-for="(d, k) in PERIODS" :key="k" :value="k">{{ tr('tbl.period.' + k) }}</option></select></label>
      <label class="rt-f rt-f-group"><span>{{ tr('tbl.group') }}</span><select v-model="st.group" class="ar-input"><option v-for="g in ['agent', 'team', 'none']" :key="g" :value="g">{{ tr('tbl.group.' + g) }}</option></select></label>
    </div>
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
    <div class="ar-box rt-table" role="table" :aria-busy="st.loading ? 'true' : null">
      <div class="rt-tr rt-th" role="row">
        <span role="columnheader">{{ tr('tbl.when') }}</span><span role="columnheader">{{ tr('tbl.who') }}</span><span role="columnheader">{{ tr('tbl.trigger') }}</span>
        <span role="columnheader">{{ tr('tbl.where') }}</span><span role="columnheader">{{ tr('tbl.duration') }}</span><span role="columnheader">{{ tr('tbl.status') }}</span>
      </div>
      <template v-for="g in groups" :key="g.key">
        <div v-if="g.key" class="rt-group" role="row"><span role="cell">{{ g.label }} · {{ tr(g.rows.length === 1 ? 'tbl.n.one' : 'tbl.n', { n: num(g.rows.length) }) }}<template v-if="g.bad"> · {{ tr('tbl.nBad', { n: num(g.bad) }) }}</template></span></div>
        <button v-for="r in g.rows" :key="r.id + '/' + r.run" class="rt-tr" role="row" type="button" @click="open(r)">
          <span role="cell" class="ar-mono">{{ when(r.start) }}</span>
          <span role="cell" class="rt-who"><b>{{ who(r) }}</b><small v-if="r.task || r.title">{{ r.task || r.title }}</small></span>
          <span role="cell">{{ triggerText(r) }}</span>
          <span role="cell">{{ whereText(r.where) }}</span>
          <span role="cell" class="ar-mono">{{ duration(r.minutes) }}</span>
          <span role="cell" class="rt-st"><span class="ar-status" :class="'ar-status-' + r.status"><i></i>{{ statusText(r.status) }}</span><span v-if="r.resultsOpen" class="ag-tag acc">{{ openText(r.resultsOpen) }}</span></span>
        </button>
      </template>
      <p v-if="!st.loading && !shown.length" class="hintline rt-empty">{{ tr('tbl.empty') }}</p>
    </div>
    <button v-if="st.more && !rows" class="btn sm" type="button" :disabled="st.loading" @click="load(true)">{{ tr('tbl.more') }}</button>
    <p v-if="!readOnly" class="hintline">{{ tr('tbl.hint') }}</p>
  </div>`,
};
