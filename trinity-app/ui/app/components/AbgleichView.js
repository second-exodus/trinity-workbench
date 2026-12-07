import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { onLive } from '../core/live.js';
import { abgleich } from '../core/abgleich.js';
import PageHead from './PageHead.js';
import StateLine from './StateLine.js';

/**
 * Abgleich (T-JW39; engine/lib/ai-compare.js, docs/ki-sync.md; design entwicklung/design/pfc-vergleich-v3.html): does
 * every AI have every puzzle, and the same? Opened by the icon in the header. One thing per screen:
 *   over    a row per puzzle type, a column per AI: ✓ nothing open · a number: spots open · – not needed
 *   type    the puzzles of one type
 *   detail  the differences, with a decision per spot (all of them, or one puzzle's)
 *   whole   original and copy in full
 *   apply   what Trinity writes, what the AI does, what stays; „Übernehmen“ writes
 *   prop    the AI's proposals after a comment: written only when taken
 */
const wait = ms => new Promise(r => setTimeout(r, ms));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const DiffLines = {
  props: { lines: { type: Array, required: true } },
  template: `
  <div class="gd-body"><template v-for="(l, i) in lines" :key="i">
    <div v-if="!l" class="gd-gap" aria-hidden="true">⋯</div>
    <div v-else class="gd-l" :class="{ add: l.s === '+', del: l.s === '-' }"><span class="gd-n">{{ l.o }}</span><span class="gd-n">{{ l.n }}</span><span class="gd-t"><i>{{ l.s }}</i>{{ l.t }}</span></div>
  </template></div>`,
};

export default {
  components: { PageHead, StateLine, DiffLines },
  setup() {
    const st = reactive({ data: null, error: '', view: 'over', type: '', puzzle: '', same: false, how: false, scan: -1, busy: '', msg: '', bad: false,
      done: {}, ki: [], who: '', whole: null, again: '', againText: '' });
    const d = abgleich;   // the decisions stay while one looks at another page
    async function load(again = false) {
      try { st.data = await api.aiCompare(again); abgleich.n = st.data.spots.length; st.error = ''; if (!st.who) st.who = st.data.ki || (st.data.connections[0] || {}).id || ''; } catch (e) { st.error = e.message; }
    }
    onMounted(() => load());
    onLive(() => { if (!st.busy) load(); });

    const ais = computed(() => (st.data ? st.data.ais : []));
    const aiOf = id => ais.value.find(a => a.id === id) || { name: id, short: id.slice(0, 2).toUpperCase(), color: 'var(--text-3)' };
    const typeName = key => (key.startsWith('eigen:') ? key.slice(6) : t('aie.t.' + key));
    const spots = computed(() => (st.data ? st.data.spots.filter(s => !s.proposal) : []));
    const choiceOf = s => d.choice[s.id] || s.def;
    const label = (s, c) => t('abg.c.' + c);
    const n = k => t(k === 1 ? 'abg.open.one' : 'abg.open', { n: k });
    const when = iso => { const x = new Date(iso); return isNaN(x) ? '' : x.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }); };
    function go(view, o = {}) { Object.assign(st, { view, msg: '', how: false }, o); window.scrollTo({ top: 0 }); const m = document.querySelector('.home-main'); if (m) m.scrollTop = 0; }

    // ── over: compare again, row by row ──
    async function compare() {
      st.busy = 'compare'; st.msg = ''; st.scan = 0;
      const ready = load(true);
      for (let i = 0; i < (st.data ? st.data.types.length : 0) && !calm(); i++) { st.scan = i; await wait(110); }
      await ready;
      st.scan = -1; st.busy = '';
    }
    const cellText = c => (c.state === 'open' ? String(c.n) : c.state === 'ok' ? '✓' : '–');
    const openType = x => { if (st.data.puzzles[x.key] || Object.values(x.cells).some(c => c.n)) go('type', { type: x.key }); };
    const rows = computed(() => {
      if (!st.data || !st.type) return [];
      const all = { ...(st.data.puzzles[st.type] || {}) };
      for (const s of st.data.spots) if (s.type === st.type && s.row.startsWith('guide:')) all[s.puzzle] = { [s.ai]: s.kind === 'missing' ? 'missing' : 'changed' };
      return Object.entries(all).map(([name, per]) => ({ name, per, open: st.data.spots.some(s => s.type === st.type && s.puzzle === name) })).filter(r => st.same || r.open).sort((a, b) => b.open - a.open || (a.name < b.name ? -1 : 1));
    });

    // ── detail: grouped by puzzle ──
    const groups = computed(() => {
      const out = [];
      for (const s of spots.value) {
        if (st.puzzle && (s.puzzle !== st.puzzle || s.type !== st.type)) continue;
        let g = out.find(x => x.type === s.type && x.puzzle === s.puzzle);
        if (!g) out.push(g = { type: s.type, puzzle: s.puzzle, spots: [] });
        g.spots.push(s);
      }
      return out;
    });
    function pick(s, c) { d.choice[s.id] = c; }
    async function openWhole(s) { try { st.whole = await api.aiCompareWhole(s.row); go('whole'); } catch (e) { st.msg = e.message; st.bad = true; } }

    // ── apply ──
    const plan = computed(() => {
      const g = { trinity: [], ki: [], keep: [] };
      for (const s of spots.value) { const c = choiceOf(s); g[c === 'ki' ? 'ki' : c && c !== 'keep' ? 'trinity' : 'keep'].push(s); }
      return g;
    });
    /** One job for the AI per puzzle: the comments together, and the other AIs' copies that changed as well. */
    function jobs(list) {
      const out = [];
      for (const s of list) {
        let j = out.find(x => x.type === s.type && x.puzzle === s.puzzle);
        if (!j) out.push(j = { type: s.type, puzzle: s.puzzle, id: s.row, with: [], notes: [], spots: [] });
        if (s.row !== j.id && !j.with.includes(s.row)) j.with.push(s.row);
        if ((d.note[s.id] || '').trim()) j.notes.push(d.note[s.id].trim());
        j.spots.push(s.id);
      }
      return out;
    }
    const errText = r => t('aisv.err.' + (['connection', 'answer', 'ai', 'readonly', 'exists'].includes(r.error) ? r.error : 'other'), { detail: r.detail || '' });
    async function ask(list) {
      let bad = '';
      for (const j of list) {
        for (const id of j.spots) st.done[id] = 'busy';
        let r; try { r = await api.aiSyncMerge(j.id, { note: j.notes.join('\n'), with: j.with, connection: st.who }); } catch (e) { r = { ok: false, error: 'ai', detail: e.message }; }
        for (const id of j.spots) st.done[id] = r.ok ? 'ok' : 'bad';
        if (!r.ok) bad = errText(r);
      }
      return bad;
    }
    async function apply() {
      st.busy = 'apply'; st.msg = ''; st.bad = false; st.done = {};
      const p = plan.value, write = [...p.trinity, ...p.keep.filter(s => choiceOf(s) === 'keep')], byId = Object.fromEntries(spots.value.map(s => [s.id, s]));
      let ki = [...p.ki], bad = '', count = 0;
      try {
        if (write.length) {
          for (const s of write) st.done[s.id] = 'busy';
          const r = await api.aiCompareApply(Object.fromEntries(write.map(s => [s.id, choiceOf(s)])));
          for (const id of r.done) { st.done[id] = 'ok'; delete d.choice[id]; if (!calm()) await wait(45); }
          for (const f of r.failed) { st.done[f.id] = 'bad'; bad = errText(f); }
          count = r.done.length;
          ki = [...ki, ...r.ki.map(id => byId[id]).filter(Boolean)];
          for (const id of r.ki) st.done[id] = 'busy';
        }
        if (ki.length) bad = await ask(jobs(ki)) || bad;
      } catch (e) { bad = e.message; }
      await wait(calm() ? 0 : 500);
      await load(true);
      st.busy = ''; st.done = {};
      const waits = st.data && st.data.proposals.length;
      go(bad ? 'apply' : waits ? 'prop' : 'over');
      st.msg = bad || t('abg.done', { n: count }); st.bad = !!bad;
    }

    // ── proposals ──
    async function decide(p, choice) {
      st.busy = p.id; st.msg = '';
      try {
        const r = choice === 'again' ? await api.aiSyncMerge(p.id, { note: [p.note, st.againText].filter(Boolean).join('\n'), connection: st.who }) : await api.aiSyncDecide(p.id, choice);
        if (r.ok === false) { st.msg = errText(r); st.bad = true; }
      } catch (e) { st.msg = e.message; st.bad = true; }
      await load();
      st.busy = ''; st.again = ''; st.againText = '';
      if (!st.bad && !st.data.proposals.length) go('over');
    }
    return { t, st, d, ais, aiOf, typeName, spots, choiceOf, label, n, when, go, compare, cellText, openType, rows, groups, pick, openWhole, plan, apply, decide, openSettings };
  },
  template: `
  <section class="ag abg">
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
    <StateLine v-if="!st.data && !st.error" loading framed />

    <template v-else-if="st.data && st.view === 'over'">
      <PageHead :title="t('home.nav.abgleich')" :text="t('abg.sub')">
        <template #actions>
          <span class="abg-iw"><button class="icon-btn abg-i" type="button" :aria-expanded="String(st.how)" :aria-label="t('abg.how')" :title="t('abg.how')" @click="st.how = !st.how">i</button>
            <span v-if="st.how" class="ag-pop abg-pop" role="dialog" :aria-label="t('abg.how')"><b>{{ t('abg.how') }}</b><span>{{ t('abg.how.d') }}</span>
              <span v-for="c in ['all', 'back', 'keep', 'ki']" :key="c"><b>{{ t('abg.c.' + c) }}</b> · {{ t('abg.c.' + c + '.d') }}</span></span></span>
          <button class="btn" type="button" @click="openSettings('agentfiles')">{{ t('abg.ais') }}</button>
        </template>
      </PageHead>
      <div class="abg-todo"><span>{{ st.data.spots.length ? n(st.data.spots.length) : t('abg.same') }} <small v-if="st.data.last">· {{ t('abg.when', { when: when(st.data.last) }) }}</small></span>
        <span class="abg-btns"><button class="btn" type="button" :disabled="!!st.busy" @click="compare">{{ st.busy === 'compare' ? t('abg.busy') : t('abg.again') }}</button>
          <button v-if="spots.length" class="btn" type="button" :disabled="!!st.busy" @click="go('detail', { puzzle: '' })">{{ t('abg.detail') }}</button>
          <button v-if="st.data.proposals.length" class="btn primary" type="button" @click="go('prop')">{{ t('abg.check') }}</button>
          <button v-else-if="spots.length" class="btn primary" type="button" :disabled="!!st.busy" @click="go('apply')">{{ t('abg.all') }}</button></span></div>
      <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
      <div class="locks"><div class="ssk-mx-wrap"><table class="abg-t abg-ov" :class="{ scan: st.busy === 'compare' }">
        <thead><tr><th>{{ t('aie.type') }}</th><th class="k">Trinity</th><th v-for="a in ais" :key="a.id" class="k" :title="a.name"><span class="aisv-ai" :style="{ '--c': a.color }">{{ a.short }}</span></th></tr></thead>
        <tbody><tr v-for="(x, i) in st.data.types" :key="x.key" class="abg-r go" :class="{ now: st.scan === i }" tabindex="0" @click="openType(x)" @keydown.enter="openType(x)">
          <td>{{ x.name || t('aie.t.' + x.key) }}</td><td class="k abg-n">{{ x.total }}</td>
          <td v-for="a in ais" :key="a.id" class="k"><span v-if="st.busy === 'compare' && i >= st.scan" class="abg-dot" aria-hidden="true"></span>
            <span v-else class="abg-c" :class="x.cells[a.id].state" :title="t('abg.leg.' + x.cells[a.id].state)">{{ cellText(x.cells[a.id]) }}</span></td>
        </tr></tbody>
      </table></div></div>
      <small class="hintline"><span class="abg-c ok">✓</span> {{ t('abg.leg.ok') }} · <span class="abg-c open">2</span> {{ t('abg.leg.open') }} · <span class="abg-c none">–</span> {{ t('abg.leg.none') }}</small>
    </template>

    <template v-else-if="st.data && st.view === 'type'">
      <PageHead :title="typeName(st.type)" :back="t('home.nav.abgleich')" @back="go('over')" />
      <label class="abg-same"><button class="sw" type="button" role="switch" :aria-checked="String(st.same)" :aria-label="t('abg.showsame')" @click="st.same = !st.same"></button>{{ t('abg.showsame') }}</label>
      <div class="locks"><StateLine v-if="!rows.length" :text="t('abg.none')" /><div v-else class="ssk-mx-wrap"><table class="abg-t">
        <thead><tr><th>Puzzle</th><th v-for="a in ais" :key="a.id" class="k" :title="a.name"><span class="aisv-ai" :style="{ '--c': a.color }">{{ a.short }}</span></th></tr></thead>
        <tbody><tr v-for="r in rows" :key="r.name" class="abg-r" :class="{ go: r.open }" :tabindex="r.open ? 0 : null" @click="r.open && go('detail', { puzzle: r.name })" @keydown.enter="r.open && go('detail', { puzzle: r.name })">
          <td>{{ r.name }}</td><td v-for="a in ais" :key="a.id" class="k"><span class="abg-s" :class="r.per[a.id] || 'na'">{{ r.per[a.id] ? (['same', 'kept'].includes(r.per[a.id]) ? '✓' : t('abg.s.' + r.per[a.id])) : '–' }}</span></td>
        </tr></tbody>
      </table></div></div>
    </template>

    <template v-else-if="st.data && st.view === 'detail'">
      <PageHead :title="st.puzzle || t('abg.diffs')" :text="t('abg.diffs.sub')" :back="st.puzzle ? typeName(st.type) : t('home.nav.abgleich')" @back="go(st.puzzle ? 'type' : 'over')" />
      <p v-if="st.msg" class="err" role="alert">{{ st.msg }}</p>
      <StateLine v-if="!groups.length" :text="t('abg.none')" framed />
      <div v-for="g in groups" :key="g.type + g.puzzle" class="abg-g">
        <div v-if="!st.puzzle" class="abg-gh"><h3>{{ g.puzzle }}</h3><small>{{ typeName(g.type) }}</small></div>
        <div v-for="s in g.spots" :key="s.id" class="locks abg-sec">
          <div class="abg-sh"><span class="aisv-ai" :style="{ '--c': aiOf(s.ai).color }">{{ aiOf(s.ai).short }}</span><span>{{ t('abg.k.' + s.kind, { ai: aiOf(s.ai).name }) }} <template v-if="s.clash">{{ t('abg.clash') }}</template></span>
            <button v-if="['changed', 'added', 'gone'].includes(s.kind)" class="link" type="button" @click="openWhole(s)">{{ t('abg.whole') }} ›</button></div>
          <DiffLines v-if="s.lines.length" :lines="s.lines" />
          <p v-if="s.more" class="hintline abg-more">{{ t('abg.more', { n: s.more }) }}</p>
          <div v-if="s.choices.length > 1" class="abg-dec">
            <span class="seg" role="radiogroup" :aria-label="t('abg.decide')"><button v-for="c in s.choices" :key="c" type="button" role="radio" :aria-checked="String(choiceOf(s) === c)" @click="pick(s, c)">{{ label(s, c) }}</button></span>
            <span class="hintline">{{ choiceOf(s) ? t('abg.c.' + choiceOf(s) + '.d') : t('abg.mcp') }}</span>
            <textarea v-if="choiceOf(s) === 'ki'" v-model="d.note[s.id]" class="inp" rows="2" maxlength="2000" :aria-label="t('abg.c.ki')" :placeholder="t('abg.note.ph')"></textarea>
          </div>
        </div>
      </div>
      <div v-if="groups.length" class="abg-next"><button class="btn primary" type="button" @click="go('apply')">{{ t('abg.next') }} ›</button></div>
    </template>

    <template v-else-if="st.view === 'whole' && st.whole">
      <PageHead :title="st.whole.puzzle" :back="t('abg.diffs')" @back="go('detail')" />
      <div class="abg-two"><div class="locks"><h4>{{ t('abg.original') }}</h4><pre class="abg-pre">{{ st.whole.original }}</pre></div>
        <div class="locks"><h4>{{ t('abg.copy', { ai: aiOf(st.whole.ai).name }) }}</h4><pre class="abg-pre">{{ st.whole.copy }}</pre></div></div>
    </template>

    <template v-else-if="st.data && st.view === 'apply'">
      <PageHead :title="t('abg.apply')" :text="t('abg.apply.sub')" :back="t('home.nav.abgleich')" @back="go('over')" />
      <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
      <template v-for="g in ['trinity', 'ki', 'keep']" :key="g"><div v-if="plan[g].length" class="locks">
        <h4>{{ t('abg.g.' + g) }}<span>{{ plan[g].length }}</span></h4>
        <div v-if="g === 'ki' && st.data.connections.length" class="q-row abg-who"><span class="q-l">{{ t('aiss.who') }}</span><select v-model="st.who" class="inp" :disabled="!!st.busy" :aria-label="t('aiss.who')"><option v-for="c in st.data.connections" :key="c.id" :value="c.id">{{ c.name }}</option></select></div>
        <p v-else-if="g === 'ki'" class="hintline abg-more">{{ t('aisv.err.connection') }}</p>
        <ul class="abg-ul"><li v-for="s in plan[g]" :key="s.id" :class="{ now: st.done[s.id] === 'busy' }"><span class="abg-ic" :class="st.done[s.id]" aria-hidden="true"></span>
          <div><b>{{ s.puzzle }}</b> <span class="aisv-ai" :style="{ '--c': aiOf(s.ai).color }">{{ aiOf(s.ai).short }}</span><p>{{ choiceOf(s) ? t('abg.c.' + choiceOf(s) + '.d') : t('abg.mcp') }}</p></div>
          <button v-if="s.choices.length > 1 && !st.busy" class="link" type="button" @click="go('detail', { type: s.type, puzzle: s.puzzle })">{{ t('abg.change') }}</button></li></ul>
      </div></template>
      <div v-if="spots.length" class="abg-next"><button class="btn" type="button" :disabled="!!st.busy" @click="go('over')">{{ t('aie.cancel') }}</button>
        <button class="btn primary" type="button" :disabled="!!st.busy" @click="apply">{{ st.busy ? t('abg.applying') : t('abg.apply') }}</button></div>
      <StateLine v-else :text="t('abg.none')" framed />
    </template>

    <template v-else-if="st.data && st.view === 'prop'">
      <PageHead :title="t('abg.props')" :text="t('abg.props.sub')" :back="t('home.nav.abgleich')" @back="go('over')" />
      <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
      <StateLine v-if="!st.data.proposals.length" :text="t('abg.none')" framed />
      <div v-for="p in st.data.proposals" :key="p.id" class="locks abg-sec">
        <div class="abg-sh"><b>{{ p.puzzle }}</b><span>{{ p.why }}</span></div>
        <DiffLines :lines="p.lines" />
        <div v-if="st.busy === p.id" class="abg-dec"><span class="abg-ic busy" aria-hidden="true"></span><span class="hintline">{{ t('abg.applying') }}</span></div>
        <div v-else class="abg-dec"><button class="btn primary" type="button" :disabled="!!st.busy" @click="decide(p, 'take')">{{ t('abg.yes') }}</button>
          <button class="btn" type="button" :disabled="!!st.busy" :aria-expanded="String(st.again === p.id)" @click="st.again = st.again === p.id ? '' : p.id">{{ t('abg.no') }}</button>
          <button class="link" type="button" :disabled="!!st.busy" @click="decide(p, 'drop')">{{ t('aisv.drop') }}</button>
          <span v-if="st.again === p.id" class="abg-again"><input v-model="st.againText" class="inp" maxlength="2000" :aria-label="t('abg.no.ph')" :placeholder="t('abg.no.ph')" @keydown.enter="decide(p, 'again')"><button class="btn" type="button" @click="decide(p, 'again')">{{ t('abg.send') }}</button></span></div>
      </div>
    </template>
  </section>`,
};
