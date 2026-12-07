import { reactive, computed, onMounted } from 'vue';
import { t, I18n, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, openSettings } from '../core/store.js';
import { stacked, spark, hbar, STATES, COLOR } from '../core/wkchart.js';
import PageHead from './PageHead.js';

/**
 * Übersicht › Nutzung › „Öffnen ›“: what the AI used, and what it brought (design entwicklung/design/wirkung.html).
 *
 *   the list    on top whether the recording works (lib/recording.js; one click sets the start folder), the Befund
 *               in one sentence with the skills by Befund and „Wie liest man das?“, four Kennzahlen with what they
 *               mean, the runs per week by Ausgang, „Was auffällt“ (each with its next step), then the tabs per art
 *               with the list full width (skills: the Befund per skill)
 *   one item    its own screen (emits close on the list): for a skill its Befund, Kennzahlen, weeks, what stands
 *               out and its runs with Ausgang, nachgebessert and Urteil; for others what it was used for
 *
 * GET /api/usage?full=1 (lib/usage.js) and GET /api/effect (lib/effect.js). The AI reads the same with
 * trinity_stats (part wirkung). Doc: trinity-app/docs/nutzung.md, docs/wirkung.md.
 */

const LISTS = ['skill', 'hook', 'agent', 'mcp', 'rule', 'convention', 'module', 'workflow', 'doc'];
const ALWAYS = ['skill', 'hook', 'agent', 'mcp'];
const DAYS = [7, 30, 0];
const TAB = { skill: 'skills', agent: 'agents', hook: 'hooks', mcp: 'mcp', rule: 'rules', convention: 'conventions', module: 'modules', workflow: 'agents', doc: 'docs' };
const BEFUND = ['good', 'care', 'missed', 'bad', 'few', 'idle'];
const MARK = { good: '✓', care: '!', missed: '!', bad: '✗', few: '·', idle: '–' };
const TONE = { good: 'good', care: 'warn', missed: 'warn', bad: 'bad', few: 'none', idle: 'none' };

export default {
  components: { PageHead },
  // backTo: the page Nutzung was opened from (Zurück on the list)
  props: { backTo: { type: String, default: '' } },
  emits: ['close'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', data: null, wk: null, days: 30, tab: 'skill', screen: 'list', pick: '', cmd: '', busy: '', msg: '', bad: false });

    async function load(fresh = false) {
      st.loading = !st.data;
      try {
        const [r, w] = await Promise.all([api.nutzungFull(st.days, fresh), api.wirkung(st.days).catch(() => null)]);
        st.data = r; st.error = r.ok === false ? r.error : ''; st.wk = w && w.ok !== false ? w : null;
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    const top = () => { window.scrollTo(0, 0); const m = document.querySelector('.home-main'); if (m) m.scrollTo(0, 0); };
    function setDays(d) { st.days = d; load(); }
    function setTab(k) { st.tab = k; st.screen = 'list'; }
    function open(r) { st.pick = r.key; st.screen = 'item'; top(); }
    function openCmd(c) { st.cmd = c.cmd; st.screen = 'cmd'; top(); }
    function headBack() { if (st.screen === 'list') emit('close'); else { st.screen = 'list'; top(); } }
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };

    const artName = a => (a === 'mcp' ? t('nu.mcp') : t('lv.k.' + a));
    const tabs = computed(() => {
      const d = st.data; if (!d) return [];
      const lists = LISTS.filter(a => ALWAYS.includes(a) || (d.counts[a] || 0) > 0).map(a => ({ k: a, label: a === 'mcp' ? t('nu.mcp.s') : t('nu.art.' + a), n: d.counts[a] || 0 }));
      return [...lists, { k: 'commands', label: t('nu.t.commands'), n: d.commands.length }, { k: 'files', label: t('nu.t.files'), n: '' }, { k: 'sessions', label: t('nu.t.sessions'), n: d.sessions.n }];
    });
    // skills with runs that are not in the library (still in .claude/skills, not taken over): they have a Befund too
    const extra = computed(() => { if (!st.data || !st.wk) return []; const have = new Set((st.data.arts.skill || []).map(r => r.id)); return Object.values(st.wk.skills).filter(x => x.n && !have.has(x.id)).map(x => ({ key: 'skill:' + x.id, art: 'skill', id: x.id, n: x.n, sessions: x.n, last: x.last, by: {}, kis: {}, calls: 0, results: {}, runs: [], outside: true })); });
    const rows = computed(() => (st.data && LISTS.includes(st.tab) ? [...(st.data.arts[st.tab] || []), ...(st.tab === 'skill' ? extra.value : [])].sort((a, b) => b.n - a.n) : []));
    const cur = computed(() => (st.data ? [...Object.values(st.data.arts).flat(), ...extra.value].find(r => r.key === st.pick) : null) || null);
    const curCmd = computed(() => (st.data ? st.data.commands.find(c => c.cmd === st.cmd) : null) || null);
    const isList = computed(() => LISTS.includes(st.tab));
    const sk = id => (st.wk && st.wk.skills[id]) || null;

    const date = s => { const d = new Date(s); return isNaN(d) ? '–' : d.toLocaleDateString(I18n.state.lang, { day: 'numeric', month: 'short' }); };
    const byLine = r => Object.entries(r.by || {}).sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n} ${k}`).join(' · ');
    const results = r => Object.entries(r.results || {}).filter(([, n]) => n).map(([k, n]) => t('nu.res.' + k, { n }));
    const blocked = r => (r.results && (r.results.blockiert || r.results.erinnert)) || 0;
    const mins = m => (m >= 120 ? t('nu.h', { n: (Math.round(m / 6) / 10).toLocaleString(I18n.state.lang) }) : t('nu.min', { n: m }));
    const kiLine = d => Object.entries(d.sessions.byKi || {}).map(([k, n]) => `${k} ${n}`).join(' · ') || '–';
    const pct = (a, b) => (b ? Math.round(100 * a / b) : 0);
    function openItem(r) { app.homeTab = TAB[r.art] || 'overview'; }

    // ── the recording ──
    const rec = computed(() => (st.wk ? st.wk.recording : null));
    const recBad = computed(() => rec.value && !rec.value.ok && rec.value.elsewhere.length ? rec.value.elsewhere[0] : null);
    async function setHost(dir) {
      st.busy = 'host';
      try { const r = await api.wirkungDo('host', { dir }); if (r.ok === false) return say(r.error || t('wk.err'), true); say(t('wk.rec.done')); await load(true); }
      catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }

    // ── the Befund ──
    const counts = computed(() => (st.wk ? st.wk.counts : {}));
    const total = computed(() => BEFUND.reduce((n, k) => n + (counts.value[k] || 0), 0));
    const lead = computed(() => {
      const c = counts.value, need = (c.care || 0) + (c.missed || 0) + (c.bad || 0);
      if (!st.wk || !st.wk.runs) return t('wk.bf.h.none');
      if (!need) return t('wk.bf.h.mostly');
      return need === 1 ? t('wk.bf.h.one') : (c.good || 0) >= need ? t('wk.bf.h.mostly') : t('wk.bf.h.mixed');
    });
    const needParts = computed(() => ['care', 'missed', 'bad'].filter(k => counts.value[k]).map(k => t('wk.bf.n.' + k, { n: counts.value[k] })).join(' · '));
    const clean = computed(() => (st.wk ? st.wk.kpi.clean : null));
    const delta = computed(() => (clean.value && clean.value.prev !== null && clean.value.prev !== undefined ? clean.value.value - clean.value.prev : null));
    const insightText = (x, part) => t('wk.i.' + x.kind + '.' + part, { skill: x.skill || '', file: x.repeat ? x.repeat.file : '', runs: x.repeat ? x.repeat.runs : 0, of: x.repeat ? x.repeat.of : x.of || 0, n: x.n || 0, missed: x.missed || 0, paths: (x.paths || []).join(', ') || '–', item: (x.item || '').replace(/^[a-z]+:/, ''), cmd: x.cmd || '', sessions: x.sessions || 0, clean: x.clean || 0 });
    const bandText = k => t('wk.bf.band.' + k, { good: st.wk ? st.wk.bands.good : 75, care: st.wk ? st.wk.bands.care : 50 });

    // ── Kennzahlen ──
    const meanClean = computed(() => { const c = clean.value; if (!c) return ''; return c.band === 'few' ? t('wk.m.clean.few', { n: st.wk.runs, min: st.wk.min }) : t('wk.m.clean.' + c.band, { k: c.every || 0 }); });
    const meanTasks = computed(() => { const k = st.wk && st.wk.kpi.tasks; if (!k || k.prev === null || k.prev === undefined) return ''; return t(k.value > k.prev ? 'wk.m.tasks.up' : k.value < k.prev ? 'wk.m.tasks.down' : 'wk.m.tasks.same'); });
    const meanCorr = computed(() => { const k = st.wk && st.wk.kpi.corrected; if (!k) return ''; return k.repeated ? t('wk.m.corr.rep', { n: k.repeated }) : t('wk.m.corr.none'); });
    const signed = n => (n > 0 ? '+' + n : String(n));

    // ── charts (strings for v-html; numbers and own labels only) ──
    const stLabel = k => t('wk.st.' + k);
    const chart = (weeks, w = 1100) => stacked(weeks || [], { label: stLabel, dateOf: date, w });
    const sparkOf = v => spark(v);
    const barOf = (v, max, em) => hbar(v, max, { em });

    // ── what stands out: the next step ──
    async function act(x) {
      if (x.kind === 'off') { openSettings('skills'); return; }
      st.busy = x.id;
      try { const r = await api.wirkungDo('act', { insight: x.id }); if (r.ok === false) return say(t('wk.err'), true); say(t('wk.i.made', { task: r.task })); await load(true); }
      catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    async function leave(x) {
      st.busy = x.id;
      try { await api.wirkungDo('lassen', { insight: x.id }); await load(true); } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    const insightsOf = id => (st.wk ? st.wk.insights.filter(x => x.skill === id) : []);

    // ── one skill ──
    const skHead = s => t('wk.s.h.' + s.befund, { skill: s.id, days: st.days || '∞' });
    function skWhy(s) {
      const out = [];
      if (s.n >= (st.wk ? st.wk.min : 5)) out.push(t('wk.s.why.clean', { v: s.clean, good: st.wk.bands.good }));
      else if (s.n) out.push(t('wk.s.why.few', { n: s.n, min: st.wk ? st.wk.min : 5 }));
      if (s.zeit && s.zeit.ohne > s.zeit.mit) out.push(t('wk.s.why.zeit', { d: s.zeit.ohne - s.zeit.mit, mit: s.zeit.mit, ohne: s.zeit.ohne }));
      if (s.missed) out.push(t('wk.s.why.missed', { n: s.missed }));
      if (s.repeat) out.push(t('wk.s.why.rep', { runs: s.repeat.runs, file: s.repeat.file }));
      return out;
    }
    const runChips = r => [
      r.aufgabe ? { k: r.ausgang === 'offen' ? 'warn' : 'good', text: t('wk.r.a.' + r.ausgang) } : null,
      r.nach.length ? { k: 'warn', text: t('wk.r.nach', { file: r.nach[0].path.split('/').pop() }) } : { k: '', text: t('wk.r.clean') },
      r.urteil ? { k: r.urteil.wert === 'passt' ? 'good' : 'bad', text: t('wk.r.u.' + r.urteil.wert) + (r.urteil.von === 'chat' ? ' · ' + t('wk.r.u.chat') : '') } : { k: '', text: t('wk.r.u.none') },
    ].filter(Boolean);

    onMounted(() => load());
    return { emit, st, t, back, tabs, rows, cur, curCmd, isList, DAYS, BEFUND, MARK, TONE, STATES, COLOR, artName, date, byLine, results, blocked, mins, kiLine, pct, setDays, setTab, open, openCmd, headBack, openItem, load,
      rec, recBad, setHost, counts, total, lead, needParts, clean, delta, insightText, bandText, meanClean, meanTasks, meanCorr, signed, chart, sparkOf, barOf, act, leave, insightsOf, sk, skHead, skWhy, runChips,
      toHistory: () => { app.homeTab = 'history'; }, toSkills: () => { app.homeTab = 'skills'; }, toHooks: () => { app.homeTab = 'hooks'; } };
  },
  template: `
  <!-- the head (design standard B): Zurück above, the title, the sentence as a sentence; it stands while loading too -->
  <PageHead v-if="st.screen === 'list'" :title="t('ov.blk.usage')" :text="t('ov.lib.usage')" :back="backTo || t('bb.back.overview')" @back="emit('close')" />
  <div v-else class="page-head">
    <button class="link back-link" type="button" @click="headBack"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ t('ov.blk.usage') }}</button>
    <div class="pd-top"><div class="ag-head">
      <h3 class="h">{{ st.screen === 'item' && cur ? cur.id : st.screen === 'cmd' && curCmd ? curCmd.cmd : t('ov.blk.usage') }}</h3>
      <span v-if="st.screen === 'item' && cur" class="hintline">{{ t('wk.s.hint', { art: artName(cur.art), days: st.days || '∞' }) }}</span>
    </div></div>
  </div>
  <p v-if="st.loading" class="tf-empty framed" role="status">{{ t('nu.loading') }}</p>
  <p v-else-if="st.error" class="err" role="alert"><b>{{ t('ue.nu.err') }}</b> <span>{{ st.error }}</span></p>
  <p v-else-if="!st.data" class="tf-empty framed">{{ t('ov.use.none') }}</p>

  <!-- ── the list ── -->
  <div v-else-if="st.screen === 'list'" class="bl nu">
    <!-- does the recording work? -->
    <div v-if="recBad" class="bl-card wk-rec" role="status"><span class="dot bad"></span>
      <span class="t"><b>{{ rec.last ? t('wk.rec.bad', { date: date(rec.last) }) : t('wk.rec.never') }}</b><span class="hintline">{{ t('wk.rec.bad.d', { n: recBad.sessions, dir: recBad.dir }) }}</span></span>
      <button class="btn primary" type="button" :disabled="!!st.busy" @click="setHost(recBad.rel)">{{ t('wk.rec.fix', { dir: recBad.dir }) }}</button></div>
    <div v-else-if="st.data.silence" class="bl-card nu-quiet" role="status"><span class="nu-dot"></span>
      <div><b>{{ st.data.silence.last ? t('nu.quiet', { date: date(st.data.silence.last), n: st.data.silence.commits }) : t('nu.quiet.never', { n: st.data.silence.commits }) }}</b><small class="hintline">{{ t('nu.quiet.why') }}</small></div></div>
    <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
    <span v-else-if="st.msg" class="hintline" role="status">{{ st.msg }}</span>

    <template v-if="st.wk">
      <!-- the Befund in one sentence -->
      <div class="bl-card wk-sum">
        <span class="bl-lab">{{ t('wk.bf.lab', { days: st.days || '∞' }) }}</span>
        <h4>{{ lead + (needParts ? ' ' + needParts + '.' : '') }}</h4>
        <p v-if="clean && st.wk.runs">{{ t('wk.bf.clean', { v: clean.value }) }} <b>{{ bandText(clean.band) }}</b><template v-if="delta !== null">, {{ t(delta >= 0 ? 'wk.bf.delta.up' : 'wk.bf.delta.down', { d: Math.abs(delta), days: st.days || 30 }) }}</template>.
          <template v-if="st.wk.top"> {{ t('wk.bf.top') }} {{ insightText(st.wk.top, 't') }}.</template></p>
        <div v-if="total" class="wk-bar" role="img" :aria-label="t('wk.bf.bar')"><i v-for="k in BEFUND.filter(k => counts[k])" :key="k" :class="TONE[k]" :style="{ width: (100 * counts[k] / total) + '%' }" :title="t('wk.b.' + k) + ': ' + counts[k]"></i></div>
        <div v-if="total" class="wk-keys"><span v-for="k in BEFUND.filter(k => counts[k])" :key="k"><i :class="TONE[k]"></i><b>{{ counts[k] }}</b> {{ t('wk.b.' + k) }}</span></div>
        <details class="wk-help"><summary>{{ t('wk.h.title') }}</summary>
          <table><tr><th>{{ t('wk.h.c.befund') }}</th><th>{{ t('wk.h.c.mean') }}</th><th>{{ t('wk.h.c.how') }}</th><th>{{ t('wk.h.c.do') }}</th></tr>
            <tr v-for="k in BEFUND" :key="k"><td><span class="wk-chip" :class="TONE[k]"><i>{{ MARK[k] }}</i>{{ t('wk.b.' + k) }}</span></td><td>{{ t('wk.h.' + k + '.mean') }}</td><td>{{ t('wk.h.' + k + '.how', { good: st.wk.bands.good, care: st.wk.bands.care, min: st.wk.min }) }}</td><td>{{ t('wk.h.' + k + '.do') }}</td></tr></table>
          <p class="hintline">{{ t('wk.h.note') }}</p></details>
      </div>

      <!-- Kennzahlen, each with what it means -->
      <div class="wk-kpis">
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.k.clean') }}</small><b class="wk-tv">{{ st.wk.runs ? clean.value + ' %' : '–' }}</b>
          <span v-if="delta !== null" class="wk-td" :class="delta >= 0 ? 'up good' : 'down bad'">{{ t('wk.k.clean.d', { d: signed(delta), days: st.days || 30 }) }}</span>
          <span class="wk-mean"><span class="wk-chip" :class="TONE[clean.band] || 'none'"><i>{{ MARK[clean.band] || '·' }}</i>{{ t('wk.b.' + (clean.band === 'few' ? 'few' : clean.band === 'good' ? 'good' : clean.band === 'care' ? 'care' : 'bad')) }}</span> {{ meanClean }}</span>
          <span v-html="sparkOf(clean.spark)"></span></div>
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.k.runs') }}</small><b class="wk-tv">{{ st.wk.kpi.runs.value }}</b>
          <span class="wk-td">{{ t('wk.k.runs.d', { days: st.days || '∞', n: st.wk.kpi.runs.tasked }) }}</span>
          <span class="wk-mean">{{ st.wk.kpi.runs.value >= st.wk.min ? t('wk.m.runs.ok') : t('wk.m.runs.few', { min: st.wk.min }) }}</span>
          <span v-html="sparkOf(st.wk.kpi.runs.spark)"></span></div>
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.k.tasks') }}</small><b class="wk-tv">{{ st.wk.kpi.tasks.n ? st.wk.kpi.tasks.value + ' %' : '–' }}</b>
          <span class="wk-td">{{ t('wk.k.tasks.d', { n: st.wk.kpi.tasks.n }) }}</span><span class="wk-mean">{{ meanTasks }}</span></div>
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.k.corr') }}</small><b class="wk-tv">{{ t(st.wk.kpi.corrected.files === 1 ? 'wk.k.corr.v1' : 'wk.k.corr.v', { n: st.wk.kpi.corrected.files }) }}</b>
          <span class="wk-td">{{ t('wk.k.corr.d', { r: st.wk.kpi.corrected.runs }) }}</span><span class="wk-mean">{{ meanCorr }}</span></div>
      </div>

      <!-- runs per week by Ausgang -->
      <div class="bl-card wk-chart"><h5>{{ t('wk.ch.title') }}<span>{{ t('wk.ch.all') }}</span></h5>
        <div v-html="chart(st.wk.weeks)"></div>
        <div class="wk-keys"><span v-for="k in STATES" :key="k"><i :style="{ background: COLOR[k] }"></i>{{ t('wk.st.' + k) }}</span></div>
        <details class="wk-tbl"><summary>{{ t('wk.ch.table') }}</summary><table><tr><th>{{ t('wk.ch.week') }}</th><th v-for="k in STATES" :key="k">{{ t('wk.st.' + k) }}</th></tr>
          <tr v-for="w in st.wk.weeks" :key="w.from"><td>{{ date(w.from) }}</td><td v-for="k in STATES" :key="k">{{ w[k] }}</td></tr></table></details>
      </div>

      <!-- what stands out, each with its next step -->
      <div class="bl-card ba-grp"><h5>{{ t('wk.i.title') }}<span>{{ t('wk.i.sub', { n: st.wk.runs }) }}</span></h5>
        <div v-for="x in st.wk.insights" :key="x.id" class="ba-row wk-ins">
          <span class="t"><b>{{ insightText(x, 't') }}</b><small>{{ insightText(x, 's') }}</small>
            <div v-if="x.repeat" class="ba-after"><div class="ba-dl"><div class="f">{{ x.repeat.file }}</div>
              <div v-for="(l, k) in x.repeat.lines" :key="k" class="l" :class="l.startsWith('-') ? 'del' : 'add'"><i>{{ l[0] }}</i><i></i><span>{{ l.slice(1) }}</span></div></div></div></span>
          <span class="ba-r"><button class="btn" type="button" :disabled="!!st.busy" @click="act(x)">{{ insightText(x, 'b') }}</button><button class="link" type="button" :disabled="!!st.busy" @click="leave(x)">{{ t('wk.i.leave') }}</button></span>
        </div>
        <div v-if="!st.wk.insights.length" class="ba-row"><span class="t"><small>{{ t('wk.i.none') }}</small></span><span></span></div>
        <div v-else class="ba-row"><span class="t"><small>{{ t('wk.i.note') }}</small></span><span></span></div>
      </div>
    </template>

    <div class="bl-bar ue-nubar">
      <div class="vtabs nu-tabs" role="tablist" :aria-label="t('nu.what')">
        <button v-for="x in tabs" :key="x.k" class="vt" type="button" role="tab" :aria-selected="String(st.tab === x.k)" @click="setTab(x.k)">{{ x.label }}<small v-if="x.n !== ''" class="nu-n">{{ x.n }}</small></button>
      </div>
      <span class="seg nu-days" role="radiogroup" :aria-label="t('nu.time')">
        <button v-for="d in DAYS" :key="d" type="button" role="radio" :aria-checked="String(st.days === d)" @click="setDays(d)">{{ d ? t('nu.days', { n: d }) : t('nu.all') }}</button>
      </span>
    </div>

    <!-- a list per art, full width; a row opens its own screen -->
    <div v-if="isList" class="bl-card bl-list">
      <div class="nu-row nu-head" :class="{ wb: st.tab === 'skill' && st.wk }"><span>{{ artName(st.tab) }}</span><span class="nu-num">{{ t('nu.c.uses') }}</span><span v-if="!(st.tab === 'skill' && st.wk)" class="nu-num nu-ses">{{ t('nu.c.sessions') }}</span><span class="nu-when">{{ t('nu.c.last') }}</span>
        <template v-if="st.tab === 'skill' && st.wk"><span class="wk-c">{{ t('wk.c.clean') }}</span><span>{{ t('wk.c.befund') }}</span></template><span></span></div>
      <button v-for="r in rows" :key="r.key" type="button" class="nu-row" :class="{ never: !r.n, wb: st.tab === 'skill' && st.wk }" @click="open(r)">
        <span class="nu-nm"><b>{{ r.id }}</b><small>{{ r.n ? (st.tab === 'hook' ? results(r).join(' · ') : byLine(r)) : t('nu.never') }}</small></span>
        <span class="nu-num">{{ r.n }}</span><span v-if="!(st.tab === 'skill' && st.wk)" class="nu-num nu-ses">{{ r.sessions }}</span><span class="nu-when">{{ r.last ? date(r.last) : '–' }}</span>
        <template v-if="st.tab === 'skill' && st.wk"><span class="wk-c">{{ sk(r.id) && sk(r.id).n >= st.wk.min ? sk(r.id).clean + ' %' : '–' }}</span>
          <span><span v-if="sk(r.id)" class="wk-chip" :class="TONE[sk(r.id).befund]"><i>{{ MARK[sk(r.id).befund] }}</i>{{ t('wk.b.' + sk(r.id).befund) }}</span></span></template>
        <span class="bl-chev">›</span>
      </button>
      <p v-if="!rows.length" class="tf-empty">{{ t('nu.empty') }}</p>
      <div class="nu-foot hintline">{{ t('nu.foot', { n: st.data.runs }) }}<template v-if="st.data.kis.length"> · {{ st.data.kis.join(', ') }}</template></div>
    </div>

    <!-- commands: what the AI ran by hand -->
    <div v-else-if="st.tab === 'commands'" class="bl-card bl-list">
      <div class="nu-row nu-head"><span>{{ t('nu.c.cmd') }}</span><span class="nu-num">{{ t('nu.c.times') }}</span><span class="nu-num nu-ses">{{ t('nu.c.sessions') }}</span><span class="nu-when"></span><span></span></div>
      <button v-for="c in st.data.commands" :key="c.cmd" type="button" class="nu-row" @click="openCmd(c)">
        <span class="nu-nm"><b class="nu-code">{{ c.cmd }}</b><small>{{ c.in.length ? t('nu.cmd.in', { s: c.in.join(', ') }) : c.inline ? t('nu.cmd.inline') : '' }}</small></span>
        <span class="nu-num">{{ c.n }}</span><span class="nu-num nu-ses">{{ c.sessions }}</span><span class="nu-when"><span v-if="c.candidate && !c.in.length" class="bl-st thin">{{ t('nu.cand') }}</span></span><span class="bl-chev">›</span>
      </button>
      <p v-if="!st.data.commands.length" class="tf-empty">{{ st.data.local ? t('nu.empty') : t('nu.local.none') }}</p>
      <div class="nu-foot hintline">{{ t('nu.local') }}</div>
    </div>

    <!-- files and docs -->
    <div v-else-if="st.tab === 'files'" class="nu-grid">
      <div class="bl-card"><div class="bl-group"><h5>{{ t('nu.f.read') }}</h5>
        <div v-for="f in st.data.files.read" :key="f.path" class="nu-frow"><code>{{ f.path }}</code><span class="nu-num">{{ f.n }}</span></div>
        <p v-if="!st.data.files.read.length" class="tf-empty">{{ t('nu.empty') }}</p></div></div>
      <div class="bl-card"><div class="bl-group"><h5>{{ t('nu.f.written') }}</h5>
        <div v-for="f in st.data.files.written" :key="f.path" class="nu-frow"><code>{{ f.path }}</code><span class="nu-num">{{ f.n }}</span></div>
        <p v-if="!st.data.files.written.length" class="tf-empty">{{ t('nu.empty') }}</p></div></div>
      <div class="bl-card nu-wide"><div class="bl-group"><h5>{{ t('nu.f.docs') }}</h5>
        <div v-for="d in st.data.files.docs" :key="d.id" class="nu-frow"><span><b>{{ d.name }}</b> <code>{{ d.path }}</code></span>
          <span v-if="d.n" class="nu-num">{{ t('nu.f.readN', { n: d.n }) }}</span><span v-else class="bl-st thin">{{ t('nu.f.unread') }}</span></div>
        <p v-if="!st.data.files.docs.length" class="tf-empty">{{ t('nu.f.nodocs') }}</p>
        <p v-if="st.data.files.docsNever.length" class="hintline nu-note">{{ t('nu.f.unread.why') }}</p></div></div>
      <div class="nu-foot hintline nu-wide">{{ t('nu.local') }}</div>
    </div>

    <!-- sessions and how much was recorded -->
    <div v-else-if="st.tab === 'sessions'" class="nu-grid">
      <div class="ue-kpis nu-wide">
        <div class="ov-kpi"><small>{{ t('nu.s.n') }}</small><b>{{ st.data.sessions.n }}</b><span>{{ kiLine(st.data) }}</span></div>
        <div class="ov-kpi"><small>{{ t('nu.s.time') }}</small><b>{{ mins(st.data.sessions.minutes) }}</b><span>{{ t('nu.s.median', { m: mins(st.data.sessions.median), l: mins(st.data.sessions.longest) }) }}</span></div>
        <div class="ov-kpi"><small>{{ t('nu.s.sub') }}</small><b>{{ st.data.sessions.subagents }}</b><span>{{ t('nu.s.sub.why') }}</span></div>
      </div>
      <div class="bl-card nu-wide"><div class="bl-group"><h5>{{ t('nu.s.cover') }}</h5>
        <div class="nu-cover"><div class="bl-strip" aria-hidden="true"><i class="s-ok" :style="{ width: pct(st.data.coverage.inRun, st.data.coverage.commits) + '%' }"></i></div>
          <span>{{ t('nu.s.cover.n', { n: st.data.coverage.inRun, of: st.data.coverage.commits, p: pct(st.data.coverage.inRun, st.data.coverage.commits) }) }}</span></div>
        <p class="hintline nu-note">{{ t('nu.s.cover.why') }}</p></div></div>
      <div class="nu-foot hintline nu-wide">{{ t('nu.local') }}</div>
    </div>
  </div>

  <!-- ── one item on its own screen ── -->
  <div v-else-if="st.screen === 'item' && cur" class="bl nu">
    <template v-if="cur.art === 'skill' && sk(cur.id)">
      <div class="bl-card wk-sum"><span class="bl-lab">{{ t('wk.s.lab') }}</span>
        <h4 class="wk-sh"><span class="wk-chip" :class="TONE[sk(cur.id).befund]"><i>{{ MARK[sk(cur.id).befund] }}</i>{{ t('wk.b.' + sk(cur.id).befund) }}</span>{{ skHead(sk(cur.id)) }}</h4>
        <ul v-if="skWhy(sk(cur.id)).length" class="wk-why"><li v-for="(w, k) in skWhy(sk(cur.id))" :key="k">{{ w }}</li></ul>
        <p v-if="insightsOf(cur.id)[0]"><b>{{ t('wk.bf.top') }}</b> {{ insightText(insightsOf(cur.id)[0], 'b') }}.</p></div>
      <div class="wk-kpis">
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.k.clean') }}</small><b class="wk-tv">{{ sk(cur.id).n >= st.wk.min ? sk(cur.id).clean + ' %' : '–' }}</b><span class="wk-td">{{ t('wk.k.of', { n: sk(cur.id).n }) }}</span><span v-html="sparkOf(sk(cur.id).weeks.map(w => w.n ? Math.round(100 * (w.good + w.none) / w.n) : 0))"></span></div>
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.k.uses') }}</small><b class="wk-tv">{{ cur.n }}</b><span class="wk-td">{{ t('wk.k.uses.d', { s: cur.sessions, kis: sk(cur.id).kis.join(', ') || '–' }) }}</span></div>
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.k.missed') }}</small><b class="wk-tv">{{ sk(cur.id).missed }}×</b><span class="wk-td">{{ t('wk.k.missed.d') }}</span></div>
        <div class="ov-kpi wk-tile"><small class="wk-tl">{{ t('wk.s.zeit') }}</small><b class="wk-tv">{{ sk(cur.id).zeit ? (sk(cur.id).zeit.mit - sk(cur.id).zeit.ohne) + ' min' : '–' }}</b><span class="wk-td">{{ sk(cur.id).zeit ? t('wk.s.zeit.v', { mit: sk(cur.id).zeit.mit, ohne: sk(cur.id).zeit.ohne }) : t('wk.s.zeit.few', { min: st.wk.min }) }}</span></div>
      </div>
      <div class="wk-two">
        <div class="bl-card wk-chart"><h5>{{ t('wk.ch.title') }}<span>{{ cur.id }}</span></h5><div v-html="chart(sk(cur.id).weeks, 680)"></div>
          <div class="wk-keys"><span v-for="k in STATES" :key="k"><i :style="{ background: COLOR[k] }"></i>{{ t('wk.st.' + k) }}</span></div></div>
        <div class="bl-card wk-chart"><h5>{{ t('wk.s.zeit') }}<span>{{ t('wk.s.zeit.d') }}</span></h5>
          <template v-if="sk(cur.id).zeit"><div class="wk-pair">
            <div class="wk-pr"><span>{{ t('wk.s.with', { skill: cur.id }) }}</span><span v-html="barOf(sk(cur.id).zeit.mit, Math.max(sk(cur.id).zeit.mit, sk(cur.id).zeit.ohne), true)"></span><b>{{ sk(cur.id).zeit.mit }} min</b></div>
            <div class="wk-pr"><span>{{ t('wk.s.without') }}</span><span v-html="barOf(sk(cur.id).zeit.ohne, Math.max(sk(cur.id).zeit.mit, sk(cur.id).zeit.ohne), false)"></span><b>{{ sk(cur.id).zeit.ohne }} min</b></div></div>
            <span class="hintline">{{ t('wk.s.zeit.n', { n: sk(cur.id).zeit.n, m: sk(cur.id).zeit.m }) }}</span></template>
          <p v-else class="hintline">{{ t('wk.s.zeit.few', { min: st.wk.min }) }}</p></div>
      </div>
      <div v-if="insightsOf(cur.id).length" class="bl-card ba-grp"><h5>{{ t('wk.i.title') }}<span>{{ t('wk.i.next') }}</span></h5>
        <div v-for="x in insightsOf(cur.id)" :key="x.id" class="ba-row wk-ins"><span class="t"><b>{{ insightText(x, 't') }}</b><small>{{ insightText(x, 's') }}</small>
          <div v-if="x.repeat" class="ba-after"><div class="ba-dl"><div class="f">{{ x.repeat.file }}</div><div v-for="(l, k) in x.repeat.lines" :key="k" class="l" :class="l.startsWith('-') ? 'del' : 'add'"><i>{{ l[0] }}</i><i></i><span>{{ l.slice(1) }}</span></div></div></div></span>
          <span class="ba-r"><button class="btn" type="button" :disabled="!!st.busy" @click="act(x)">{{ insightText(x, 'b') }}</button><button class="link" type="button" @click="leave(x)">{{ t('wk.i.leave') }}</button></span></div></div>
    </template>
    <div class="wk-item">
      <div class="bl-card bl-pane">
        <div><span class="bl-lab">{{ artName(cur.art) }}</span><p v-if="!cur.n">{{ t('nu.never.long', { days: st.days || '∞' }) }}</p></div>
        <div v-if="cur.n"><span class="bl-lab">{{ t('nu.who') }}</span>
          <div class="bl-checks"><div v-for="(n, who) in cur.by" :key="who"><span class="y">✓</span><span>{{ t('nu.who.n', { who, n }) }}</span></div>
            <div v-for="(n, ki) in cur.kis" :key="'k' + ki"><span class="y">·</span><span>{{ t('nu.ki.n', { ki, n }) }}</span></div></div></div>
        <div v-if="cur.art === 'hook' && cur.n"><span class="bl-lab">{{ t('nu.effect') }}</span>
          <div class="bl-checks"><div v-for="x in results(cur)" :key="x"><span :class="blocked(cur) ? 'w' : 'y'">•</span><span>{{ x }}</span></div></div></div>
        <div v-if="cur.art === 'mcp' && cur.n"><span class="bl-lab">{{ t('nu.tools') }}</span><p>{{ t('nu.calls', { n: cur.calls }) }}</p>
          <div v-if="(st.data.sessions.mcpTools[cur.id] || []).length" class="nu-tl"><div v-for="x in st.data.sessions.mcpTools[cur.id]" :key="x.tool"><code>{{ x.tool }}</code><span>{{ x.n }}</span></div></div></div>
        <div><button class="btn" type="button" @click="openItem(cur)">{{ t('nu.open.in') }} ›</button></div>
      </div>
      <div class="bl-card"><div class="bl-pane" style="position:static"><div><span class="bl-lab">{{ t('nu.runs') }}</span></div></div>
        <div class="wk-runs">
          <template v-if="cur.art === 'skill' && sk(cur.id)">
            <div v-for="r in sk(cur.id).runs" :key="r.file" class="wk-run"><b>{{ date(r.von) }} · {{ r.ki || '–' }} · {{ mins(r.mins) }}</b><span class="hintline">{{ r.aufgabe || t('wk.r.chat') }}</span>
              <span class="wk-chips"><span v-for="(c, k) in runChips(r)" :key="k" class="wk-tag" :class="c.k">{{ c.text }}</span></span></div>
          </template>
          <template v-else><div v-for="r in cur.runs" :key="r.file" class="wk-run"><b>{{ date(r.von) }}</b><span class="hintline">{{ r.agents.join(', ') }}<template v-if="r.aufgabe"> · {{ r.aufgabe }}</template></span></div></template>
          <p v-if="!cur.runs.length" class="tf-empty">{{ t('nu.empty') }}</p>
        </div></div>
    </div>
  </div>

  <!-- ── one command ── -->
  <div v-else-if="st.screen === 'cmd' && curCmd" class="bl nu"><div class="bl-card bl-pane" style="position:static">
    <div><span class="bl-lab">{{ t('nu.c.cmd') }}</span><p>{{ t('nu.cmd.n', { n: curCmd.n, s: curCmd.sessions }) }}</p></div>
    <div><span class="bl-lab">{{ t('nu.example') }}</span><pre class="nu-pre">{{ curCmd.example }}</pre></div>
    <div v-if="curCmd.in.length"><span class="bl-lab">{{ t('nu.cmd.known') }}</span><p>{{ t('nu.cmd.in', { s: curCmd.in.join(', ') }) }}</p></div>
    <div v-else-if="curCmd.candidate"><span class="bl-lab">{{ t('nu.cand') }}</span><p>{{ t('nu.cand.why') }}</p>
      <div class="nu-go"><button class="btn" type="button" @click="toSkills">{{ t('nu.cand.skill') }} ›</button><button class="link" type="button" @click="toHooks">{{ t('nu.cand.hook') }} ›</button></div></div>
  </div></div>`,
};
