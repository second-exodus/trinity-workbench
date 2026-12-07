import { reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';
import { initials as peopleInitials } from '../core/people.js';

/**
 * The platform's settings › Prüfungen und Einreichungen (Prüfen, design entwicklung/design/start-v1.html), no tab any more; what happens in the company is the tab Neuigkeiten (PlatformNews);
 * what opens a project or Übernehmen closes the settings, an item opens as its own page and Zurück brings them back:
 *   Zur Prüfung      submissions the person may decide (admin, or looks after the topic): what it is, who, from which
 *                    project, the files it changes (+/− lines), the diff on demand; Annehmen, or Ablehnen with a reason
 *                    the person sees
 *   Für dein Projekt updates for what this project took (Update opens Übernehmen), the person's own submissions:
 *                    waiting, accepted, declined with the reason (Erneut teilen opens the share screen)
 * Blocks with nothing in them are left out. The engine is engine/lib/platform-start.js.
 */
const RELOAD = ['submitted', 'accepted', 'published', 'taken', 'updated'];

export default {
  components: { Avatar, PlatformError, StateLine },
  setup() {
    const st = reactive({
      retired: [],
      loading: true, error: '', source: '', me: null, review: [], mine: [], updates: [], problems: [], topics: [], people: [], requested: [], allTopics: [], askTopic: '',
      live: false, busy: '', declining: '', note: '', diff: {}, failed: {},
    });
    async function load() {
      try {
        const r = await api.platformStart();
        Object.assign(st, { source: r.source || '', me: r.me || null, review: r.review || [], mine: r.mine || [], retired: r.retired || [], updates: r.updates || [], problems: r.problems || [], topics: r.topics || [], requested: r.requested || [], allTopics: r.allTopics || [], error: r.error || '' });
        // who can be named to look after a topic (Deine Themen); only once, and only when there is a topic
        if (st.topics.length && !st.people.length) { const p = await api.platformPeople().catch(() => ({})); st.people = p.people || []; }
        platform.review = st.review.length;
      } catch { st.error = 'server'; }
      st.loading = false;
    }
    let es = null, timer = null;
    const later = () => { clearTimeout(timer); timer = setTimeout(() => load(false), 600); };
    function listen() {
      if (st.source !== 'server' || es || typeof EventSource === 'undefined') return;
      es = new EventSource('/api/platform/news/stream');
      es.onopen = () => { st.live = true; };
      es.onerror = () => { st.live = false; };
      es.addEventListener('news', e => {
        let n; try { n = JSON.parse(e.data); } catch { return; }
        if (RELOAD.includes(n.type)) later();
      });
    }
    onMounted(async () => { await load(); listen(); });
    onBeforeUnmount(() => { if (es) es.close(); clearTimeout(timer); });

    async function decide(s, accept) {
      if (accept === false && !st.note.trim()) return;
      st.busy = s.id; st.failed = { ...st.failed, [s.id]: null };
      try {
        const r = await api.platformDecide(s.id, accept, accept ? '' : st.note);
        if (!r.ok) st.failed = { ...st.failed, [s.id]: { code: r.error || 'server', accept } };
        else { st.declining = ''; st.note = ''; await load(false); }
      } catch { st.failed = { ...st.failed, [s.id]: { code: 'server', accept } }; }
      st.busy = '';
    }
    async function toggleDiff(s) {
      if (st.diff[s.id]) { const d = { ...st.diff }; delete d[s.id]; st.diff = d; return; }
      st.diff = { ...st.diff, [s.id]: { loading: true } };
      const r = await api.platformDiff(s.id).catch(() => ({ error: 'server' }));
      st.diff = { ...st.diff, [s.id]: { text: r.text || '', error: r.error || '' } };
    }
    const lines = text => String(text || '').split('\n').map(l => ({ l, c: /^(\+\+\+|---|diff |index |new file|deleted file|@@)/.test(l) ? 'hd' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '' }));

    const initials = peopleInitials;
    function ago(iso) {
      const ms = Date.now() - Date.parse(iso);
      if (Number.isNaN(ms)) return '';
      const min = Math.round(ms / 60000), h = Math.round(ms / 3600000);
      if (min < 2) return t('pst.now');
      if (min < 60) return t('pst.min', { n: min });
      if (h < 24) return t('pst.h', { n: h });
      if (h < 48) return t('pst.yesterday');
      return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
    }
    const topicText = topic => String(topic || '').split('/').join(' › ');
    const preview = computed(() => st.source === 'mock');
    const changeShown = s => (s.changes || []).slice(0, 8);
    const isNew = s => s.version === 1;

    // what concerns this project
    const takeUpdate = u => { platform.from = null; platform.takeName = u.name; platform.take = u.id; platform.settings = ''; };
    const shareAgain = () => { platform.tab = 'projects'; platform.project = 'local'; platform.share = 'single'; platform.settings = ''; };
    const openItem = id => { platform.item = id; };
    // 1.57: the rule a submission waits under; the topics the person looks after
    const relText = r => t(r.mode === 'now' && r.topicReview ? 'pst.rel.topic' : 'pst.rel.' + r.mode, { project: r.project || '' });
    const addable = x => st.people.filter(p => !x.stewards.some(q => q.id === p.id));
    async function setStewards(x, ids, review) {
      st.busy = 't:' + x.id; st.failed = { ...st.failed, ['t:' + x.id]: null };
      try {
        const r = await api.platformStewards({ topic: x.id, stewards: ids, ...(typeof review === 'boolean' ? { review } : {}) });
        if (!r.ok) st.failed = { ...st.failed, ['t:' + x.id]: r.error || 'server' };
        else await load(false);
      } catch { st.failed = { ...st.failed, ['t:' + x.id]: 'server' }; }
      st.busy = '';
    }
    // 1.58: what one may still ask for (not looked after, not asked yet); ask; accept or decline who asked
    const askable = computed(() => st.allTopics.filter(x => !st.topics.some(m => x.id === m.id || x.id.startsWith(m.id + '/')) && !st.requested.some(r => r.id === x.id)));
    async function askTopic() {
      st.busy = 'ask'; st.failed = { ...st.failed, ask: null };
      try {
        const r = await api.platformStewards({ action: 'request', topic: st.askTopic });
        if (!r.ok) st.failed = { ...st.failed, ask: r.error || 'server' }; else { st.askTopic = ''; await load(false); }
      } catch { st.failed = { ...st.failed, ask: 'server' }; }
      st.busy = '';
    }
    async function decideAsk(x, r, accept) {
      st.busy = 't:' + x.id; st.failed = { ...st.failed, ['t:' + x.id]: null };
      try {
        const res = await api.platformStewards({ action: 'decide', topic: r.topic, person: r.id, accept });
        if (!res.ok) st.failed = { ...st.failed, ['t:' + x.id]: res.error || 'server' }; else await load(false);
      } catch { st.failed = { ...st.failed, ['t:' + x.id]: 'server' }; }
      st.busy = '';
    }
    return { askable, askTopic, decideAsk, relText, addable, setStewards, t, platform, st, decide, toggleDiff, lines, initials, ago, topicText, preview, changeShown, isNew, takeUpdate, shareAgain, openItem };
  },
  template: `
  <div class="pfp pst">
    <div class="pst-head">
      <p class="p">{{ t('pfn.work.sub') }}</p>
      <span v-if="st.source === 'server'" class="pst-live" :class="{ on: st.live }" :title="t(st.live ? 'pst.live.title' : 'pst.live.off')"><i></i>{{ t(st.live ? 'pst.live' : 'pst.live.off') }}</span>
    </div>
    <StateLine v-if="st.loading" loading />
    <PlatformError v-else-if="st.error" :what="t('dsp.load.start')" :code="st.error" />

    <!-- Zur Prüfung -->
    <section v-if="st.review.length" class="pst-blk">
      <div class="pst-blk-h"><h3>{{ t('pst.review') }} <span class="pst-count">{{ st.review.length }}</span></h3><small>{{ t('pst.review.who') }}</small></div>
      <p v-if="preview" class="pst-note">{{ t('pst.preview') }}</p>
      <article v-for="s in st.review" :key="s.id" class="pst-sub">
        <div class="pst-k"><span>{{ t('pfx.one.' + s.manifest.kind) }} · v{{ s.version }}<template v-if="isNew(s)"> · {{ t('pst.new') }}</template></span><span>{{ topicText(s.manifest.topic) }}</span></div>
        <div class="pst-t"><b>{{ s.manifest.name }}</b><small v-if="!isNew(s)">{{ t('pst.against', { v: s.version - 1 }) }}</small></div>
        <p v-if="s.manifest.description" class="pst-p">{{ s.manifest.description }}</p>
        <div class="pst-by"><Avatar :name="s.byName || s.by" :id="s.by" />{{ s.byName || s.by }}<template v-if="s.manifest.origin.project"> · {{ t('pf.item.from', { project: s.manifest.origin.project }) }}</template> · {{ ago(s.at) }}</div>
        <!-- 1.57: under which rule it waits and who may decide it (admins always, besides the list) -->
        <div v-if="s.release" class="pst-rel">
          <span>{{ relText(s.release) }}</span>
          <span v-for="p in s.release.deciders" :key="p.id" class="pst-chip"><Avatar :name="p.name" :id="p.id" :size="20" />{{ p.name }}<template v-if="st.me && p.id === st.me.id"> ({{ t('pp.you') }})</template></span>
          <span v-if="s.release.fourEyes">{{ t('pst.rel.notBy', { person: s.byName || s.by }) }}</span>
        </div>
        <p v-for="f in (s.findings || [])" :key="f.file + f.line + f.rule" class="pst-p">! {{ t('pfs.scan.r.' + f.rule) }} · <span class="mono">{{ f.file }}</span>, {{ t('pfs.scan.line', { n: f.line }) }}</p>
        <ul v-if="s.changes && s.changes.length" class="pst-chg mono">
          <li v-for="c in changeShown(s)" :key="c.file" :class="c.status"><span>{{ c.status === 'added' ? '+' : c.status === 'removed' ? '−' : '~' }} {{ c.file }}</span><span v-if="c.added !== undefined"><i class="a">+{{ c.added }}</i> <i class="d">−{{ c.removed }}</i></span></li>
          <li v-if="s.changes.length > 8" class="more">{{ t('pst.more', { n: s.changes.length - 8 }) }}</li>
        </ul>
        <div class="pst-acts">
          <button type="button" class="btn primary" :disabled="preview || st.busy === s.id" @click="decide(s, true)">{{ t('pst.accept') }}</button>
          <button type="button" class="btn" :disabled="preview || st.busy === s.id" :aria-expanded="String(st.declining === s.id)" @click="st.declining = st.declining === s.id ? '' : s.id; st.note = ''">{{ t('pst.decline') }} …</button>
          <button type="button" class="link" :aria-expanded="String(!!st.diff[s.id])" @click="toggleDiff(s)">{{ t(st.diff[s.id] ? 'pst.diff.hide' : 'pst.diff') }}</button>
        </div>
        <PlatformError v-if="st.failed[s.id]" :what="t(st.failed[s.id].accept ? 'dsp.fail.accept' : 'dsp.fail.decline')" :text="t('pst.err.' + st.failed[s.id].code)" />
        <div v-if="st.declining === s.id" class="pst-why">
          <label :for="'why-' + s.id">{{ t('pst.why') }} <small>{{ t('pst.why.who', { person: s.byName || s.by }) }}</small></label>
          <textarea :id="'why-' + s.id" v-model="st.note" class="inp" rows="3" maxlength="2000" :placeholder="t('pst.why.ph')"></textarea>
          <div class="pst-row"><button type="button" class="btn" @click="st.declining = ''">{{ t('pst.cancel') }}</button><button type="button" class="btn primary" :disabled="!st.note.trim() || st.busy === s.id" @click="decide(s, false)">{{ t('pst.decline') }}</button></div>
        </div>
        <div v-if="st.diff[s.id]" class="pst-diff">
          <StateLine v-if="st.diff[s.id].loading" loading />
          <PlatformError v-else-if="st.diff[s.id].error" :what="t('dsp.fail.diff')" :text="t('pst.err.' + st.diff[s.id].error)" />
          <pre v-else class="mono"><span v-for="(x, i) in lines(st.diff[s.id].text)" :key="i" :class="x.c">{{ x.l }}
</span></pre>
        </div>
      </article>
      <p class="pst-note">{{ t('pst.review.after') }}</p>
    </section>

    <!-- 1.57 Deine Themen: who looks after them (and all below), whether they ask for review (design freigabe.html F3) -->
    <section v-if="st.topics.length" class="pst-blk">
      <div class="pst-blk-h"><h3>{{ t('pst.topics') }}</h3><small>{{ t('pst.topics.who') }}</small></div>
      <article v-for="x in st.topics" :key="x.id" class="pst-sub pst-topic">
        <div class="pst-t"><b>{{ x.name }}</b><small v-if="x.below.length">{{ t('pst.topics.below', { list: x.below.join(', ') }) }}</small></div>
        <div class="pst-rel">
          <span>{{ t('pst.topics.stewards') }}</span>
          <span v-for="p in x.stewards" :key="p.id" class="pst-chip"><Avatar :name="p.name" :id="p.id" :size="20" />{{ p.name }}<template v-if="st.me && p.id === st.me.id"> ({{ t('pp.you') }})</template>
            <button type="button" class="pst-chip-x" :disabled="!!st.busy" :aria-label="t('pst.topics.out', { person: p.name })" :title="t('pst.topics.out', { person: p.name })" @click="setStewards(x, x.stewards.map(q => q.id).filter(id => id !== p.id))">✕</button></span>
          <select class="inp pst-add" :disabled="!!st.busy || !addable(x).length" :aria-label="t('pst.topics.add')" @change="setStewards(x, [...x.stewards.map(q => q.id), $event.target.value]); $event.target.value = ''">
            <option value="">+ {{ t('pst.topics.add') }}</option>
            <option v-for="p in addable(x)" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <label class="pac-opt" :class="{ on: x.review || x.reviewAbove }">
          <input type="checkbox" :checked="x.review || x.reviewAbove" :disabled="!!st.busy || x.reviewAbove" @change="setStewards(x, x.stewards.map(q => q.id), $event.target.checked)">
          <span><b>{{ t('pst.topics.review') }}</b><small>{{ t(x.reviewAbove ? 'pst.topics.review.above' : 'pst.topics.review.d', { name: x.name }) }}</small></span>
        </label>
        <div v-for="r in (x.requests || [])" :key="r.id + r.topic" class="pst-rel pst-ask">
          <span>{{ t('pst.topics.asks', { person: r.name, topic: r.topicName || topicText(r.topic) }) }}</span>
          <button type="button" class="btn sm primary" :disabled="!!st.busy" @click="decideAsk(x, r, true)">{{ t('pst.accept') }}</button>
          <button type="button" class="btn sm" :disabled="!!st.busy" @click="decideAsk(x, r, false)">{{ t('pst.decline') }}</button>
        </div>
        <PlatformError v-if="st.failed['t:' + x.id]" :what="t('dsp.fail.stewards')" :text="t('pst.err.' + st.failed['t:' + x.id])" />
      </article>
    </section>

    <!-- 1.58: anyone asks to look after a topic; who looks after it accepts -->
    <section v-if="st.me && st.allTopics.length" class="pst-blk">
      <div class="pst-blk-h"><h3>{{ t('pst.ask.h') }}</h3><small>{{ t('pst.ask.who') }}</small></div>
      <div class="pst-rel">
        <select v-model="st.askTopic" class="inp pst-add" :aria-label="t('pst.ask.pick')">
          <option value="">{{ t('pst.ask.pick') }}</option>
          <option v-for="x in askable" :key="x.id" :value="x.id">{{ x.name }}</option>
        </select>
        <button type="button" class="btn sm" :disabled="!st.askTopic || !!st.busy" @click="askTopic">{{ t('pst.ask.go') }}</button>
        <span v-for="x in st.requested" :key="x.id" class="pst-chip pst-wait">{{ x.name }} · {{ t('pst.ask.waits') }}</span>
      </div>
      <PlatformError v-if="st.failed.ask" :what="t('dsp.fail.ask')" :text="t('pst.err.' + st.failed.ask)" />
    </section>

    <!-- Für dein Projekt -->
    <section v-if="st.retired.length" class="pst-blk">
      <div class="pst-blk-h"><h3>{{ t('pfa.retired.h') }}</h3><small>{{ t('pfa.retired.who') }}</small></div>
      <div class="pst-list">
        <div v-for="r in st.retired" :key="r.id" class="pst-row-i"><span class="pst-ic" aria-hidden="true">!</span><p>{{ r.name }}<small>{{ t('pfa.retired.' + r.state) }}<template v-if="r.successor"> {{ t('pfa.retired.next', { name: r.successor }) }}</template></small></p></div>
      </div>
    </section>
    <section v-if="st.updates.length || st.mine.length || st.problems.length" class="pst-blk">
      <div class="pst-blk-h"><h3>{{ t('pst.mine') }}</h3></div>
      <div class="pst-list">
        <div v-for="u in st.updates" :key="'u' + u.id" class="pst-row-i"><span class="pst-ic up" aria-hidden="true">↑</span>
          <p><b>{{ u.name }}</b> {{ t('pst.update', { v: u.latest, have: u.have }) }}<small>{{ t('pfx.one.' + u.kind) }}<template v-if="u.project"> · {{ t('pf.item.from', { project: u.project }) }}</template><template v-if="u.at"> · {{ ago(u.at) }}</template></small></p>
          <button type="button" class="btn sm primary" @click="takeUpdate(u)">{{ t('pft.go.update') }}</button></div>
        <div v-for="x in st.problems" :key="'p' + x.item + x.person.id" class="pst-row-i"><span class="pst-ic" aria-hidden="true">⚑</span>
          <p>{{ t('rd.start.problem', { name: x.person.name, item: x.name }) }}<span class="pst-quote">„{{ x.text }}“</span><small>{{ t('pfx.one.' + x.kind) }} · {{ ago(x.at) }}</small></p>
          <button type="button" class="btn sm" @click="openItem(x.item)">{{ t('pst.look') }}</button></div>
        <div v-for="s in st.mine" :key="'m' + s.id" class="pst-row-i"><span class="pst-ic" :class="s.state" aria-hidden="true">{{ s.state === 'open' ? '…' : s.state === 'accepted' ? '✓' : '✕' }}</span>
          <p>{{ t('pst.own.' + s.state, { name: s.manifest.name, v: s.version }) }}<small>{{ topicText(s.manifest.topic) }} · {{ ago(s.decidedAt || s.at) }}</small>
            <span v-if="s.state === 'declined' && s.note" class="pst-quote">„{{ s.note }}“</span></p>
          <button v-if="s.state === 'declined'" type="button" class="btn sm" @click="shareAgain">{{ t('pst.again') }}</button>
          <button v-else-if="s.state === 'accepted' || s.version > 1" type="button" class="btn sm" @click="openItem(s.item)">{{ t('pst.look') }}</button>
          <span v-else></span></div>
      </div>
    </section>

  </div>`,
};
