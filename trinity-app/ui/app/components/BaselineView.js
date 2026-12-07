import { reactive, computed, onMounted, watch } from 'vue';
import { t, tw, I18n, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { app, openSettings, show } from '../core/store.js';
import { platform } from '../core/platform.js';
import { chat, loadChat, newChat, send, setMini } from '../core/chat.js';
import BaselineStocktake from './BaselineStocktake.js';
import PageHead from './PageHead.js';

/**
 * Übersicht › Baseline: what the project has so the AI works well (lib/basis.js, GET /api/overview/baseline).
 * The same list as the setup slide „Baseline“ and the MCP tool trinity_baseline.
 *
 *   <BaselineView />        the card: how much is there in per cent, and the line (da · dünn/woanders · fehlt)
 *   <BaselineView full />   „Öffnen ›“, three screens (design entwicklung/design/startklar-helfer.html):
 *                           the list   per cent, the three groups, the Bestandsaufnahme as one line, the list (gaps or all)
 *                           a standard what it is and who does it (the doc writer for README, architecture, glossary),
 *                                      the ways; what Trinity checked, the task for the AI, the start of the file or template
 *                           Bestandsaufnahme  its own screen (BaselineStocktake.js, lib/stocktake.js)
 *                           emits close: Zurück on the list, named after where it was opened from (backTo)
 *                           The head (Zurück, title, sentence) stands while it loads or fails too; a failure is an error
 *                           box with „Nochmal prüfen“ below it (design standard D).
 *   <BaselineView full item="readme" />  only the screen of one standard, without the head and the list: Bereiche › Basis ›
 *                           a condition shows it under its own head (components/AreasView.js, design bereiche-v5 part 3);
 *                           emits changed after an action, so the condition's state follows
 * Design: entwicklung/design/basis-ki.html, bestandsaufnahme.html, startklar-helfer.html. Doc: trinity-app/docs/baseline.md.
 */

const GROUPS = ['know', 'rules', 'safe'];
const GAP = ['missing', 'else', 'thin'];
// where a standard that is not one file is set up in the app
const GO = { product: () => { app.homeTab = 'project'; }, architecture: () => { app.homeTab = 'project'; }, conventions: () => { app.homeTab = 'conventions'; }, 'ai-file': () => openSettings('agentfiles'), 'puzzle-rules': () => openSettings('puzzlerules') };

export default {
  components: { BaselineStocktake, PageHead },
  props: { full: { type: Boolean, default: false }, backTo: { type: String, default: '' }, item: { type: String, default: '' } },
  emits: ['open', 'close', 'changed'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', data: null, suites: {}, only: true, group: '', pick: props.item, busy: '', msg: '', bad: false, screen: props.item ? 'item' : 'list', bs: null });
    watch(() => props.item, v => { if (v) { st.pick = v; st.screen = 'item'; st.msg = ''; } });

    async function load() {
      st.error = '';
      try { const r = await api.baseline(I18n.state.lang); st.data = r; st.error = r.ok === false ? r.error : ''; }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    // Aus Suite (design baseline-suite.html): which suites of trinity-internal fill a gap; asked once, never blocks the page
    async function loadSuites() { try { const r = await api.baselineSuites(); st.suites = (r && r.suites) || {}; } catch { st.suites = {}; } }
    // the suite chosen in the setup (choice suite) first
    const suitesOf = i => { const l = (GAP.includes(i.status) && st.suites[i.id]) || []; return i.suite ? [...l.filter(x => x.id === i.suite), ...l.filter(x => x.id !== i.suite)] : l; };
    function openSuite(id) { Object.assign(platform, { tab: 'suites', item: id, project: '', take: '', person: '' }); show('platform'); }
    // the Bestandsaufnahme as it stands: its line on the list, and the doc writer's finding of a gap (gap:<id>)
    async function loadBestand() { try { const r = await api.bestand(I18n.state.lang); st.bs = r && r.ok !== false ? r : null; } catch { st.bs = null; } }
    onMounted(() => { load(); if (props.full) { loadSuites(); loadBestand(); } });
    onLive(() => { if (!st.busy) { load(); if (props.full && st.screen !== 'bestand') loadBestand(); } });

    const items = computed(() => (st.data ? st.data.items : []));
    const gaps = computed(() => items.value.filter(i => GAP.includes(i.status)));
    const inGroup = computed(() => items.value.filter(i => !st.group || i.group === st.group));
    const ORDER = { missing: 0, else: 1, thin: 2, ok: 3, no: 4 }, LV = { must: 0, should: 1, may: 2 };
    const shown = computed(() => inGroup.value.filter(i => !st.only || GAP.includes(i.status)));
    const byGroup = computed(() => GROUPS.map(g => ({ g, rows: shown.value.filter(i => i.group === g).sort((a, b) => ORDER[a.status] - ORDER[b.status] || LV[a.level] - LV[b.level]) })).filter(x => x.rows.length));
    const cur = computed(() => items.value.find(i => i.id === st.pick) || null);
    const gapOf = i => (st.bs && i ? st.bs.items.find(f => f.id === 'gap:' + i.id) : null) || null;

    const widths = c => { const n = Math.max(1, Object.values(c).reduce((a, b) => a + b, 0) - c.no); return { ok: 100 * c.ok / n, thin: 100 * (c.thin + c.else) / n, miss: 100 * c.missing / n }; };
    const pathOf = i => i.found[0] || i.to || i.check[0] || i.name;

    /** The task for the AI, in the work language: what, why, when it is done. */
    function prompt(i) {
      const lines = [
        i.status === 'else' ? tw('bl.p.else', { at: i.at, path: i.to || i.check[0] || i.name }) : i.status === 'thin' ? tw('bl.p.fill', { path: pathOf(i), name: i.name }) : tw('bl.p.make', { path: pathOf(i), name: i.name }),
        tw('bl.p.why', { why: i.why }),
      ];
      if (i.reason) lines.push(tw('bl.p.r.' + i.reason, { files: (i.stale || []).join(', ') }));
      if (i.ai && i.linked === false) lines.push(tw('bl.p.link'));
      if (i.ai && i.status === 'missing') lines.push(tw('bl.p.link'));
      lines.push(tw('bl.p.true'));
      return [...new Set(lines)].join('\n');
    }
    const promptAll = () => gaps.value.map((i, n) => `${n + 1}. ${prompt(i).split('\n').join('\n   ')}`).join('\n\n');

    /** „Mit KI füllen“: a new chat in Trinity's window with the task; no AI connected → copied instead. */
    async function toChat(text) {
      try { if (!chat.ready) await loadChat(); } catch { /* no AI page */ }
      if (!chat.cur.conn || chat.busy) return copy(text, chat.busy ? 'bl.busy' : 'bl.nochat');
      newChat(); setMini(true);
      send(text);
      say(t('bl.sent'));
    }
    async function copy(text, why = 'bl.copied') { try { await navigator.clipboard.writeText(text); say(t(why)); } catch { say(t('copy.fail'), true); } }
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };

    async function act(i, what, more = {}) {
      st.busy = i.id + what; st.pick = i.id; st.only = st.only && what !== 'no';
      try {
        const r = await api.baselineAct(i.id, what, { lang: I18n.state.lang, ...more });
        if (r.ok === false) return say(r.error, true);
        st.data = r;
        emit('changed');
        say(what === 'make' ? (r.made && r.made.length ? t('bl.made', { path: r.made.join(', ') }) : t('bl.kept')) : t('bl.saved'));
      } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }

    /** The screens: a row opens its own screen; the Bestandsaufnahme has one too. */
    const top = () => { window.scrollTo(0, 0); const m = document.querySelector('.home-main'); if (m) m.scrollTo(0, 0); };
    function pick(i) { st.pick = i.id; st.screen = 'item'; say(''); top(); }
    function openBestand() { st.screen = 'bestand'; say(''); top(); }
    function toList() { st.screen = 'list'; st.pick = ''; say(''); loadBestand(); top(); }
    function headBack() { if (st.screen === 'list') emit('close'); else toList(); }

    /** „Doku-Schreiber füllt es“: the gap becomes a task in the flow „Einzug“ that names the agent (committed). */
    async function helperTask(i) {
      const g = gapOf(i); if (!g) return;
      st.busy = 'helper';
      try {
        const r = await api.bestandDo('tasks', { ids: [g.id], lang: I18n.state.lang });
        if (r.ok === false) return say(r.error, true);
        st.bs = r;
        const made = (r.done && r.done.made || [])[0];
        say(made ? t('bl.helper.made', { id: made.task }) : t('bs.m.saved'));
      } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    const openTasks = () => { app.homeTab = 'tasks'; };
    const bsOpen = computed(() => (st.bs ? st.bs.counts : null));
    const bsEmpty = computed(() => (st.bs ? st.bs.counts.empty || 0 : 0));

    /** What the right side shows as checks: ✓ / – with a short reason. */
    function checks(i) {
      const out = [];
      if (i.status === 'no') return out;
      if (i.status === 'else') out.push({ ok: 'w', text: t('bl.c.else', { at: i.at }), sub: t('bl.c.else.d', { path: i.to || i.check[0] || '' }) });
      else out.push(i.found.length ? { ok: 'y', text: t('bl.c.found'), sub: i.section ? t('bl.c.section', { head: i.section, file: i.found[0] }) : i.found.join(' · ') } : { ok: 'n', text: t('bl.c.notfound'), sub: i.check.length ? t('bl.c.looked', { paths: i.check.slice(0, 4).join(', ') }) : '' });
      if (i.found.length) out.push(i.status === 'thin' ? { ok: 'w', text: t('bl.c.thin'), sub: i.stale ? t(i.reason === 'deviate' ? 'bl.c.deviate' : 'bl.c.stale', { files: i.stale.join(', ') }) : t('bl.r.' + i.reason) } : { ok: 'y', text: t('bl.c.full') });
      if (i.systems) for (const s of i.systems) out.push({ ok: s.ok ? 'y' : 'n', text: s.name, sub: s.ok ? t('bl.c.sys.ok') : t('bl.c.sys.old') });
      if (i.ai && i.found.length) out.push(i.linked ? { ok: 'y', text: t('bl.c.linked') } : { ok: 'n', text: t('bl.c.unlinked'), sub: t('bl.c.unlinked.d') });
      return out;
    }

    function open() { emit('open'); }
    const goTo = i => GO[i.id] && GO[i.id]();
    const ago = iso => { if (!iso) return ''; const d = Math.round((Date.now() - new Date(iso)) / 86400000); return d <= 0 ? t('bl.today') : t('bl.days', { n: d }); };
    const kb = n => (n == null ? '' : n < 1024 ? n + ' B' : (n / 1024).toFixed(1).replace('.', I18n.state.lang === 'en' ? '.' : ',') + ' KB');

    // „Nochmal prüfen“ under the error
    function retry() { st.loading = true; st.error = ''; load(); }
    // one main button per standard (design standard E): the first way that fits is primary, the others plain
    const mainWay = c => {
      if (!c || c.status === 'no') return '';
      if (gapOf(c) && !gapOf(c).taskId) return 'helper';
      if (c.status === 'else') return 'map';
      if (c.status === 'missing' && c.canMake) return 'make';
      if (c.id === 'ai-file' && c.status !== 'ok') return 'sync';
      if (c.id === 'registry' && c.reason === 'stale') return 'rebuild';
      return '';
    };
    return { emit, retry, mainWay, st, t, back, pick, openBestand, toList, headBack, helperTask, gapOf, openTasks, bsOpen, bsEmpty, toChat, suitesOf, openSuite, items, gaps, inGroup, shown, byGroup, cur, widths, prompt, promptAll, copy, act, checks, open, goTo, GO, GAP, GROUPS, ago, kb };
  },
  template: `
  <div v-if="!full && st.loading" class="bl-sum"><span class="hintline">{{ t('bl.loading') }}</span></div>
  <div v-else-if="!full && (st.error || !st.data)" class="bl-sum"><span class="hintline">{{ st.error || t('bl.none') }}</span></div>

  <!-- the card: per cent and the line -->
  <div v-else-if="!full" class="bl-sum bl-click" role="button" tabindex="0" :aria-label="t('ov.open')" @click="open" @keydown.enter="open">
    <div class="bl-big">{{ st.data.pct }}<small>{{ t('bl.pct') }}</small></div>
    <div class="bl-strip" aria-hidden="true"><i class="s-ok" :style="{ width: widths(st.data.counts).ok + '%' }"></i><i class="s-thin" :style="{ width: widths(st.data.counts).thin + '%' }"></i><i class="s-miss" :style="{ width: widths(st.data.counts).miss + '%' }"></i></div>
  </div>

  <!-- the page: three screens -->
  <div v-else class="bl">
    <!-- the head stands on every screen, also while it loads or fails; Zurück above it (design standard B) -->
    <template v-if="!item">
    <PageHead v-if="st.screen === 'list' || !st.data || (st.screen === 'item' && !cur)" :title="t('ov.blk.baseline')" :text="t('ov.lib.baseline')" :back="backTo || t('bb.back.overview')" @back="emit('close')" />
    <div v-else class="page-head">
      <button class="link back-link" type="button" @click="toList"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ t('bl.back') }}</button>
      <div class="pd-top"><div class="ag-head">
        <h3 class="h">{{ st.screen === 'item' && cur ? cur.name : t('bl.bs.title') }}</h3>
        <p v-if="st.screen === 'item' && cur && cur.why" class="p">{{ cur.why }}</p>
        <p v-else-if="st.screen === 'bestand'" class="p">{{ t('bl.bs.hint') }}</p>
        <span v-if="st.screen === 'item' && cur" class="hintline">{{ t('bl.item.hint', { group: t('bl.g.' + cur.group), level: t('s3.level.' + cur.level), n: items.length }) }}</span>
      </div></div>
    </div>
    </template>

    <p v-if="st.loading" class="tf-empty framed" role="status">{{ t('bl.loading') }}</p>
    <div v-else-if="st.error || !st.data" class="ue-errbox">
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ue.bl.err') }}</b> <span>{{ st.error }}</span></p>
      <p v-else class="tf-empty framed">{{ t('bl.none') }}</p>
      <button class="btn" type="button" @click="retry">{{ t('ue.bl.retry') }}</button>
    </div>

    <!-- 1 · the list -->
    <template v-else-if="st.screen === 'list' || (st.screen === 'item' && !cur)">
      <div class="bl-card bl-top">
        <div class="bl-big">{{ st.data.pct }}<small>{{ t('bl.pct') }}</small></div>
        <div class="bl-mid">
          <div class="bl-strip" aria-hidden="true"><i class="s-ok" :style="{ width: widths(st.data.counts).ok + '%' }"></i><i class="s-thin" :style="{ width: widths(st.data.counts).thin + '%' }"></i><i class="s-miss" :style="{ width: widths(st.data.counts).miss + '%' }"></i></div>
          <div class="bl-legend"><span><i class="s-ok"></i>{{ t('bl.n.ok', { n: st.data.counts.ok, of: items.length - st.data.counts.no }) }}</span><span><i class="s-thin"></i>{{ t('bl.n.thin', { n: st.data.counts.thin }) }}<template v-if="st.data.counts.else"> · {{ t('bl.n.else', { n: st.data.counts.else }) }}</template></span><span><i class="s-miss"></i>{{ t('bl.n.miss', { n: st.data.counts.missing }) }}</span><span v-if="st.data.counts.no">{{ t('bl.n.no', { n: st.data.counts.no }) }}</span></div>
          <span class="hintline">{{ t('bl.when') }}</span>
        </div>
        <button v-if="gaps.length" class="btn primary" type="button" @click="toChat(promptAll())">{{ t('bl.aiAll', { n: gaps.length }) }}</button>
      </div>

      <div class="bl-tiles">
        <button v-for="g in GROUPS" :key="g" class="bl-tile" type="button" :aria-pressed="String(st.group === g)" @click="st.group = st.group === g ? '' : g">
          <b>{{ t('bl.g.' + g) }}<span>{{ st.data.groups[g].pct }} %</span></b>
          <span class="bl-strip" aria-hidden="true"><i class="s-ok" :style="{ width: widths(st.data.groups[g].counts).ok + '%' }"></i><i class="s-thin" :style="{ width: widths(st.data.groups[g].counts).thin + '%' }"></i><i class="s-miss" :style="{ width: widths(st.data.groups[g].counts).miss + '%' }"></i></span>
          <small>{{ t('bl.g.sum', { ok: st.data.groups[g].counts.ok, gaps: st.data.groups[g].counts.thin + st.data.groups[g].counts.else + st.data.groups[g].counts.missing }) }}</small>
        </button>
      </div>

      <!-- the Bestandsaufnahme: one line, its own screen -->
      <div v-if="st.bs" class="bl-card bl-bsline">
        <span class="t"><b>{{ t('bl.bs.title') }}</b>
          <span class="hintline">{{ st.bs.never ? t('bs.never') : t('bl.bs.line', { pct: st.bs.pct, n: bsOpen.tasks, d: bsOpen.diffs, at: new Date(st.bs.at).toLocaleDateString() }) }}</span>
          <!-- the parts of the workbench still empty (group fill): said on the list, not only behind „Öffnen ›“ -->
          <span v-if="bsEmpty" class="hintline">{{ t('bl.bs.empty', { n: bsEmpty }) }}</span></span>
        <button class="btn" type="button" @click="openBestand">{{ t('bl.bs.open') }}</button>
      </div>

      <div class="bl-bar">
        <span class="seg" role="group" :aria-label="t('bl.show')"><button type="button" :aria-pressed="String(st.only)" @click="st.only = true">{{ t('bl.only', { n: inGroup.filter(i => GAP.includes(i.status)).length }) }}</button><button type="button" :aria-pressed="String(!st.only)" @click="st.only = false">{{ t('bl.all', { n: inGroup.length }) }}</button></span>
        <button v-if="st.group" class="link" type="button" @click="st.group = ''">{{ t('bl.allGroups') }}</button>
        <span v-if="st.msg && !st.bad" class="hintline" role="status">{{ st.msg }}</span>
      </div>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>

      <!-- the groups in the app's box (.locks > h4), each its own box -->
      <div class="ue-blgroups">
        <div v-for="x in byGroup" :key="x.g" class="locks bl-group">
          <h4>{{ t('bl.g.' + x.g) }} <span>{{ t(st.only ? 'ue.bl.gaps' : 'ue.bl.rows', { n: x.rows.length }) }}</span></h4>
          <button v-for="i in x.rows" :key="i.id" type="button" class="bl-row" @click="pick(i)">
            <span class="bl-st" :class="i.status">{{ t('bl.s.' + i.status) }}</span>
            <span class="bl-t"><b>{{ i.name }}<span class="lvl">{{ t('s3.level.' + i.level) }}</span><span v-if="suitesOf(i).length" class="bl-sn">{{ t(suitesOf(i).length === 1 ? 'bl.su.n1' : 'bl.su.n', { n: suitesOf(i).length }) }}</span></b><code>{{ i.status === 'else' ? i.at : (i.found[0] || i.to || i.check[0] || '') }}</code>
              <span v-if="i.status === 'thin'" class="bl-why">{{ t('bl.r.' + i.reason) }}</span>
              <span v-if="i.choice === 'later' && i.status === 'missing'" class="hintline">{{ t('bl.later') }}</span>
              <span v-if="i.choice === 'suite' && i.status === 'missing'" class="hintline">{{ t('bl.su.setup') }}</span></span>
            <span class="bl-chev" aria-hidden="true">›</span>
          </button>
        </div>
        <div v-if="!byGroup.length" class="locks"><div class="bl-row"><span class="bl-st ok">{{ t('bl.s.ok') }}</span><span class="bl-t"><b>{{ t('bl.nogaps') }}</b></span><span></span></div></div>
      </div>
    </template>

    <!-- 2 · one standard on its own screen: left what it is, who does it and the ways; right what Trinity checked, the task, the file -->
    <div v-else-if="st.screen === 'item'" class="bl-item">
      <div class="bl-card bl-pane">
        <div><h4><span class="bl-st" :class="cur.status">{{ t('bl.s.' + cur.status) }}</span></h4>
          <p>{{ cur.why }}</p>
          <a v-if="cur.abs" class="bl-path" :href="'vscode://file/' + cur.abs">{{ cur.found[0] }}</a><code v-else class="bl-path">{{ cur.to || cur.check[0] || '' }}</code>
          <span class="hintline">{{ t('s3.level.' + cur.level) }}<template v-if="cur.changed"> · {{ kb(cur.size) }} · {{ ago(cur.changed) }}</template></span></div>
        <div v-if="gapOf(cur)"><span class="bl-lab">{{ t('bl.who') }}</span>
          <div class="bl-checks"><div><span class="y">✓</span><span>{{ t('bs.helper.doc-writer') }}<small>{{ t('bl.helper.doc-writer.d') }}</small></span></div></div>
          <span v-if="gapOf(cur).taskId" class="hintline">{{ t('bs.ts.' + (gapOf(cur).taskState || 'open'), { id: gapOf(cur).taskId }) }} · <button class="link" type="button" @click="openTasks">{{ t('bs.flowLink') }}</button></span></div>
        <div v-if="suitesOf(cur).length"><span class="bl-lab">{{ t('bl.su.h', { n: suitesOf(cur).length }) }}</span>
          <div class="bl-suites"><div v-for="x in suitesOf(cur)" :key="x.id" class="bl-suite"><b>{{ x.name }}</b>
            <button class="btn" type="button" @click="openSuite(x.id)">{{ t('bl.su.open') }}</button>
            <span class="bl-sm"><span v-if="x.topic">{{ x.topic }}</span><span>v{{ x.latest }}</span><code v-if="x.part">{{ x.part }}</code><span class="bl-how">{{ t('bl.su.how.' + x.how) }}</span><span v-if="cur.suite === x.id" class="bl-how">{{ t('bl.su.chosen') }}</span></span></div></div>
          <span class="hintline">{{ t('bl.su.note') }}</span></div>
        <div>
          <div class="bl-act">
            <template v-if="cur.status === 'no'"><button class="btn" type="button" :disabled="!!st.busy" @click="act(cur, 'undo')">{{ t('bl.undo') }}</button></template>
            <template v-else>
              <button v-if="gapOf(cur) && !gapOf(cur).taskId" class="btn" :class="{ primary: mainWay(cur) === 'helper' }" type="button" :disabled="!!st.busy" @click="helperTask(cur)">{{ t('bl.helper.go') }}</button>
              <button v-if="cur.status === 'else'" class="btn" :class="{ primary: mainWay(cur) === 'map' }" type="button" :disabled="!!st.busy" @click="act(cur, 'map', { path: cur.at })">{{ t('bl.map') }}</button>
              <button v-if="cur.status === 'missing' && cur.canMake" class="btn" :class="{ primary: mainWay(cur) === 'make' }" type="button" :disabled="!!st.busy" @click="act(cur, 'make')">{{ t('bl.make') }}</button>
              <button v-if="cur.id === 'ai-file' && cur.status !== 'ok'" class="btn" :class="{ primary: mainWay(cur) === 'sync' }" type="button" :disabled="!!st.busy" @click="act(cur, 'sync')">{{ t('bl.sync') }}</button>
              <button v-if="cur.id === 'registry' && cur.reason === 'stale'" class="btn" :class="{ primary: mainWay(cur) === 'rebuild' }" type="button" :disabled="!!st.busy" @click="act(cur, 'make')">{{ t('bl.rebuild') }}</button>
              <button v-if="GAP.includes(cur.status) && cur.reason !== 'stale' && !gapOf(cur)" class="btn" type="button" @click="toChat(prompt(cur))">{{ t('bl.ai') }}</button>
              <button v-if="GAP.includes(cur.status) && cur.reason !== 'stale'" class="btn" type="button" @click="copy(prompt(cur))">{{ t('bl.copy') }}</button>
              <a v-if="cur.abs" class="btn" :href="'vscode://file/' + cur.abs">{{ t('bl.openFile') }}</a>
              <button v-if="GO[cur.id]" class="btn" type="button" @click="goTo(cur)">{{ t('bl.go.' + cur.id) }}</button>
              <button v-if="cur.level !== 'must' && ['missing', 'else'].includes(cur.status)" class="btn" type="button" :disabled="!!st.busy" @click="act(cur, 'no')">{{ t('bs.leave') }}</button>
            </template>
          </div>
          <span v-if="cur.status === 'missing' && cur.canMake" class="hintline">{{ t('bl.never') }}</span>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
          <span v-else-if="st.msg" class="hintline" role="status">{{ st.msg }}</span>
        </div>
      </div>
      <div class="bl-card bl-pane">
        <div v-if="cur.status !== 'no'"><span class="bl-lab">{{ t('bl.checks') }}</span>
          <div class="bl-checks"><div v-for="(c, k) in checks(cur)" :key="k"><span :class="c.ok">{{ c.ok === 'y' ? '✓' : '–' }}</span><span>{{ c.text }}<small v-if="c.sub">{{ c.sub }}</small></span></div></div></div>
        <div v-else><p>{{ t('bl.isNo') }}</p></div>
        <div v-if="GAP.includes(cur.status)"><span class="bl-lab">{{ t('bl.task') }}</span><pre class="bl-pre">{{ prompt(cur) }}</pre></div>
        <div v-if="cur.peek"><span class="bl-lab">{{ cur.peekIs === 'file' ? t('bl.peek.file') : t('bl.peek.tpl') }}</span><pre class="bl-pre">{{ cur.peek }}</pre></div>
      </div>
    </div>

    <!-- 3 · the Bestandsaufnahme on its own screen -->
    <BaselineStocktake v-else-if="st.screen === 'bestand'" />
  </div>`,
};
