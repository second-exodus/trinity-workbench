import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { openSettings } from '../core/store.js';

/**
 * Der Abgleich (T-C3RC step 4; design entwicklung/design/ki-sync.html „Was du siehst“; engine/lib/ai-sync.js), at the
 * top of Brain › Agents › PFC:
 *   ① the bar: when it last ran, how many fields wait, „Jetzt abgleichen“, Einstellungen (rules, when, repo)
 *   ② ③ the table: per puzzle type (row) and AI (column, scrolls sideways for many AIs) the state — ✓ the same,
 *      Brain neuer, bei der KI geändert, beide geändert, fremd, nur hier so, kennt die Art nicht
 *   a field with something open lists its files; one opens the difference side by side: the brain on the left (lines
 *   that differ red), the AI on the right (its own lines green), the AI's proposal with its reason when there is one,
 *   and the ways: Vorschlag übernehmen · Von einer KI zusammenführen lassen · Brain gilt · Nur bei <KI> so lassen.
 * The table looks like the databases' table (table.tl in .lw, DbView.js); states use .chip.
 */
const OPEN = ['ki', 'both', 'foreign'];

/** Lines of a and b, marked: what only a has (del) and what only b has (add), by the longest common subsequence. */
function lineDiff(a, b) {
  const x = String(a || '').replace(/\r\n/g, '\n').split('\n'), y = String(b || '').replace(/\r\n/g, '\n').split('\n');
  if (x.length * y.length > 400000) return { left: x.map(l => ({ l, k: '' })), right: y.map(l => ({ l, k: '' })) };
  const n = x.length, m = y.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const left = [], right = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { left.push({ l: x[i++], k: '' }); right.push({ l: y[j++], k: '' }); }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) right.push({ l: y[j++], k: 'add' });
    else left.push({ l: x[i++], k: 'del' });
  }
  return { left, right };
}

export default {
  setup() {
    const st = reactive({ loading: true, error: '', data: null, cell: null, row: null, one: null, rowLoading: false, busy: '', msg: '', bad: false });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    async function load() {
      try { st.data = await api.aiSync(); st.error = ''; } catch (e) { st.error = e.message; }
      st.loading = false;
      if (st.row) openRow(st.row, true);
    }
    onMounted(load);
    onLive(load);

    const m = computed(() => (st.data ? st.data.matrix : null));
    const nameOf = id => ((m.value && m.value.ais.find(a => a.id === id)) || { name: id }).name;
    const when = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }); };
    const cellOf = (type, ai) => (m.value && m.value.cells[type] && m.value.cells[type][ai]) || { state: 'none', n: 0, open: [] };
    const SIGN = { same: '✓', brain: '↻', missing: '+', ki: '!', both: '!!', foreign: '?', kept: '≠', empty: '–', none: '·' };

    function pick(type, ai) {
      const c = cellOf(type, ai);
      if (!c.open.length) { st.cell = null; st.row = null; st.one = null; return; }
      st.cell = { type, ai }; say('');
      openRow(c.open[0].id);
    }
    async function openRow(id, quiet = false) {
      if (st.row !== id) st.one = null;
      st.row = id; st.rowLoading = !quiet;
      try { const r = await api.aiSyncOne(id); st.one = r && r.id ? r : null; if (!st.one && !quiet) st.row = null; } catch { st.one = null; }
      st.rowLoading = false;
    }
    const openList = computed(() => (st.cell ? cellOf(st.cell.type, st.cell.ai).open : []));
    // left: what the brain has (the brain's file, or what Trinity would write when there is no source text), right: the AI's copy
    const diff = computed(() => {
      const o = st.one;
      if (!o) return null;
      return lineDiff(o.brain === null ? '' : o.brain, o.ki === null ? '' : o.ki);
    });
    const propDiff = computed(() => (st.one && st.one.proposal && st.one.proposal.text ? lineDiff(st.one.sourceText || '', st.one.proposal.text) : null));

    async function act(choice) {
      if (!st.one) return;
      st.busy = choice; say('');
      try {
        const r = choice === 'merge' ? await api.aiSyncMerge(st.one.id) : await api.aiSyncDecide(st.one.id, choice);
        if (r.ok === false) say(t('aisv.err.' + (['connection', 'answer', 'ai', 'readonly', 'proposal', 'exists'].includes(r.error) ? r.error : 'other'), { detail: r.detail || '' }), true);
        else say(t('aisv.done.' + choice, { ai: nameOf(st.one.ai) }));
      } catch (e) { say(e.message, true); }
      st.busy = '';
      await load();
    }
    async function runNow() {
      st.busy = 'run'; say('');
      try {
        const r = await api.aiSyncRun();
        const f = (r.failed || []).find(x => x.error === 'connection');
        say(f ? t('aisv.err.connection') : t('aisv.ran', { taken: (r.taken || []).length, proposed: (r.proposed || []).length, waiting: (r.waiting || []).length }), !!f);
      } catch (e) { say(e.message, true); }
      st.busy = '';
      await load();
    }
    const settings = () => openSettings('agentfiles');
    return { t, st, m, nameOf, when, cellOf, SIGN, pick, openRow, openList, diff, propDiff, act, runNow, settings, OPEN };
  },
  template: `
  <section class="aisv" :aria-label="t('aisv.title')">
    <!-- ① the bar -->
    <div class="aisv-bar">
      <span class="aisv-n">1</span>
      <b>{{ t('aisv.title') }}</b>
      <span class="hintline">{{ st.data && st.data.last ? t('aisv.last', { when: when(st.data.last) }) : t('aisv.never') }}</span>
      <span v-if="st.data" class="chip" :class="{ warn: st.data.waiting }">{{ st.data.waiting ? t('aisv.waiting', { n: st.data.waiting }) : t('aisv.allsame') }}</span>
      <span class="sp"></span>
      <button class="link" type="button" @click="settings">{{ t('aisv.settings') }}</button>
      <button class="btn primary" type="button" :disabled="!!st.busy" @click="runNow">{{ st.busy === 'run' ? t('aisv.running') : t('aisv.run') }}</button>
    </div>
    <!-- what the AI decided at the last sync, and why (rule ki asks nobody) -->
    <details v-if="st.data && st.data.lastResult && st.data.lastResult.items && st.data.lastResult.items.length" class="aisv-last">
      <summary>{{ t('aisv.lastrun', { n: st.data.lastResult.items.length }) }}</summary>
      <div v-for="x in st.data.lastResult.items" :key="x.id + x.how" class="aisv-lastrow"><span class="chip">{{ t('aisv.how.' + x.how) }}</span><code>{{ x.id }}</code><span>{{ x.why }}</span></div>
    </details>
    <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>

    <!-- ② ③ the table: types × AIs -->
    <div v-if="m" class="lw aisv-lw">
      <table class="tl aisv-tl">
        <thead><tr>
          <th><span class="aisv-n">3</span>{{ t('aie.type') }}</th>
          <th v-for="a in m.ais" :key="a.id"><span class="aisv-ai" :style="{ '--c': a.color }">{{ a.short }}</span>{{ a.name }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="ty in m.types" :key="ty">
            <td><b>{{ t('aie.t.' + ty) }}</b></td>
            <td v-for="a in m.ais" :key="a.id">
              <button v-if="cellOf(ty, a.id).open.length" type="button" class="aisv-cell" :class="['s-' + cellOf(ty, a.id).state, { on: st.cell && st.cell.type === ty && st.cell.ai === a.id }]"
                :aria-label="t('aie.t.' + ty) + ' · ' + a.name + ': ' + t('aisv.s.' + cellOf(ty, a.id).state)" @click="pick(ty, a.id)">
                <i aria-hidden="true">{{ SIGN[cellOf(ty, a.id).state] }}</i>{{ t('aisv.s.' + cellOf(ty, a.id).state) }}<small>{{ cellOf(ty, a.id).open.length }}</small>
              </button>
              <span v-else class="aisv-cell" :class="'s-' + cellOf(ty, a.id).state" :title="t('aisv.s.' + cellOf(ty, a.id).state + '.d')">
                <i aria-hidden="true">{{ SIGN[cellOf(ty, a.id).state] }}</i>{{ t('aisv.s.' + cellOf(ty, a.id).state) }}<small v-if="cellOf(ty, a.id).n">{{ cellOf(ty, a.id).n }}</small>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="st.loading" class="hintline">{{ t('aisv.loading') }}</p>

    <!-- a field: its files, then the difference -->
    <div v-if="st.cell && openList.length" class="aisv-open">
      <div class="aisv-files" role="tablist" :aria-label="t('aisv.files')">
        <button v-for="o in openList" :key="o.id" type="button" role="tab" class="aisv-file" :aria-selected="String(st.row === o.id)" @click="openRow(o.id)">
          <span class="aisv-cell" :class="'s-' + o.state"><i aria-hidden="true">{{ SIGN[o.state] }}</i></span><b>{{ o.puzzle }}</b><code>{{ o.id }}</code><span v-if="o.proposal" class="chip">{{ t('aisv.hasprop') }}</span>
        </button>
      </div>

      <p v-if="st.rowLoading && !st.one" class="hintline">{{ t('aisv.loading') }}</p>
      <div v-if="st.one" class="aisv-diff">
        <p class="aisv-what">{{ t('aisv.s.' + st.one.state + '.d', { ai: nameOf(st.one.ai) }) }}</p>
        <div v-if="diff" class="aisv-two">
          <div class="aisv-side"><h5><span class="aisv-n">1</span>{{ t('aisv.inbrain') }}<code v-if="st.one.source">{{ st.one.source }}</code></h5>
            <div class="aisv-code"><div v-for="(x, k) in diff.left" :key="k" :class="x.k">{{ x.l || ' ' }}</div></div></div>
          <div class="aisv-side"><h5><span class="aisv-n">2</span>{{ t('aisv.atai', { ai: nameOf(st.one.ai) }) }}<code>{{ st.one.id }}</code></h5>
            <div class="aisv-code"><div v-for="(x, k) in diff.right" :key="k" :class="x.k">{{ x.l || ' ' }}</div></div></div>
        </div>

        <div v-if="st.one.proposal" class="aisv-prop">
          <h5>{{ t('aisv.prop') }}</h5>
          <p v-if="st.one.proposal.why">{{ st.one.proposal.why }}</p>
          <div v-if="propDiff" class="aisv-code"><div v-for="(x, k) in propDiff.right" :key="k" :class="x.k">{{ x.l || ' ' }}</div></div>
        </div>

        <div class="aisv-acts"><span class="aisv-n">3</span>
          <template v-if="st.one.state === 'kept'">
            <button class="btn" type="button" :disabled="!!st.busy" @click="act('unkeep')">{{ t('aisv.unkeep') }}</button>
          </template>
          <template v-else-if="st.one.type === 'mcp' && !st.one.brain">
            <button class="btn primary" type="button" :disabled="!!st.busy" @click="act('take')">{{ t('aisv.adopt') }}</button>
            <button class="btn" type="button" :disabled="!!st.busy" @click="act('drop')">{{ t('aisv.hide') }}</button>
          </template>
          <template v-else>
            <button v-if="st.one.proposal" class="btn primary" type="button" :disabled="!!st.busy" @click="act('take')">{{ t('aisv.take') }}</button>
            <button v-else-if="OPEN.includes(st.one.state)" class="btn primary" type="button" :disabled="!!st.busy" @click="act('merge')">{{ st.busy === 'merge' ? t('aisv.merging') : t('aisv.merge') }}</button>
            <button class="btn" type="button" :disabled="!!st.busy" @click="act('brain')">{{ t('aisv.brain') }}</button>
            <button v-if="st.one.ki !== null" class="btn" type="button" :disabled="!!st.busy" @click="act('keep')">{{ t('aisv.keep', { ai: nameOf(st.one.ai) }) }}</button>
            <button v-if="st.one.proposal" class="link" type="button" :disabled="!!st.busy" @click="act('drop')">{{ t('aisv.drop') }}</button>
          </template>
        </div>
      </div>
    </div>
  </section>`,
};
