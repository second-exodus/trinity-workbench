import { reactive, computed, watch, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import PlatformCover from './PlatformCover.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';
import PlatformIcon from './PlatformIcon.js';
import PlatformTabs from './PlatformTabs.js';
import GithubAdd from './GithubAdd.js';

/**
 * trinity-internal › Entdecken (K3): everything shared in the company. The first tab of the platform and where it
 * opens (design verknuepfen-entdecken, part 2 „Im internal genauso“, 2026-11-24).
 * On top one tab per puzzle kind with its number (PlatformTabs: slides sideways when they do not fit): „Alle“, the seven
 * kinds every company has (Skills, Prompts, Regelwerke, Konventionen, Agents, Hooks, Seiten, also with 0) and every
 * other kind as soon as something of it is shared (Agent-Teams, MCP-Server, Modul-Vorlagen, Suiten …). A tab is a page
 * of its own: a sentence what the kind is, then only its cards. The numbers come from the list itself: it is loaded
 * once for search, topic, order and „Ausgemusterte“, the tabs filter it here, so changing the tab loads nothing.
 * „Seiten“ also holds the suites that carry a page (a page comes with its widgets as a suite).
 * Below the tabs the order (Meistgenutzt: taken most, Neu: the newest version first; Reden, design
 * trinity-internal-rest-v1.html A: Beliebt („Hilft mir“ of the last 90 days) and Umstritten (votes on both sides, at
 * least 3 „Hat Probleme“)), at its right end „Ausgemusterte zeigen“ and „+ Von GitHub“; then the topics as buttons
 * (a topic takes its sub-topics in and shows them as a row below; until 2026-11-24 a row of tabs of its own — one tab
 * bar on the page is enough). A chosen topic gets „Thema folgen“ (Reden C): the first to follow makes its channel,
 * which then stands in the Chat tab under Themen. The search in the platform's head searches here.
 * A card opens the item on its own page (PlatformItem: its pictures and videos, versions, Übernehmen) and shows its
 * cover, the first picture or video of its newest version (A1). From the server when one is connected, else the examples.
 * Von GitHub (design puzzles-beschreibung, S3; contract 1.41): references stand as cards after the items under „Alle“:
 * „extern · GitHub“, a click opens the source; waiting ones with Freigeben.
 */

// the kinds every company sees as tabs, also with nothing shared yet
const BASE = ['skills', 'prompts', 'rules', 'conventions', 'agents', 'hooks', 'pages'];
// the order of all tabs; a kind not listed here (a newer contract) comes last
const ORDER = ['skills', 'prompts', 'rules', 'rule-templates', 'conventions', 'agents', 'agent-roles', 'workflows', 'hooks', 'mcp',
  'areas', 'blueprints', 'docs', 'modules', 'task-types', 'checklists', 'assets', 'pages', 'widgets', 'themes', 'tools', 'windows', 'call-ext', 'suites'];
const SORTS = ['taken', 'new', 'popular', 'disputed'];

export default {
  components: { PlatformIcon, PlatformCover, PlatformError, StateLine, PlatformTabs, GithubAdd },
  props: { q: { type: String, default: '' }, projects: { type: Array, default: () => [] } },
  setup(props) {
    const st = reactive({ all: [], seen: [], topics: [], kind: platform.kind || '', topic: '', sort: 'taken', loading: true, error: '', chan: null, busy: false, retired: false, refs: [] });
    platform.kind = '';
    // "+ Seite hinzufügen › Aus trinity-internal" while Entdecken is open already
    watch(() => platform.kind, k => { if (k) { st.kind = k; platform.kind = ''; } });
    let seq = 0;
    async function load() {
      const n = ++seq;
      try {
        const r = await api.platformItems({ q: props.q, topic: st.topic, sort: st.sort, retired: st.retired ? '1' : '' });
        // 1.41: the references (cards that point to GitHub); they stand under „Alle“
        const refs = !st.retired ? ((await api.refs({ q: props.q, topic: st.topic }).catch(() => ({ refs: [] }))).refs || []) : [];
        if (n !== seq) return;   // an older answer that came late
        const all = r.items || [];
        // a kind once seen keeps its tab while searching or choosing a topic narrows the list
        const seen = [...new Set([...st.seen, ...all.map(i => i.kind)])];
        Object.assign(st, { all, seen, refs, error: r.error || '' });
      } catch { if (n === seq) st.error = 'server'; } finally { if (n === seq) st.loading = false; }
    }
    onMounted(async () => {
      load();
      try { st.topics = (await api.platformTopics()).topics || []; } catch { st.topics = []; }
    });
    watch(() => [props.q, st.topic, st.sort, st.retired], load);

    const inKind = (i, k) => !k || i.kind === k || (k === 'pages' && i.kind === 'suites' && (i.parts || []).some(p => p.kind === 'pages'));
    const count = k => st.all.filter(i => inKind(i, k)).length;
    const tabs = computed(() => {
      const want = k => BASE.includes(k) || st.seen.includes(k) || st.kind === k;
      const kinds = [...ORDER.filter(want), ...st.seen.filter(k => !ORDER.includes(k) && k !== 'topics')];
      if (st.kind && !kinds.includes(st.kind)) kinds.push(st.kind);
      return [{ k: '', n: st.all.length + st.refs.length }, ...kinds.map(k => ({ k, n: count(k) }))];
    });
    const items = computed(() => st.all.filter(i => inKind(i, st.kind)));
    const refs = computed(() => (st.kind ? [] : st.refs));
    // a kind's name and what it is; a kind without own words shows its id and no sentence
    const known = (key, fallback) => { const s = t(key); return s === key ? fallback : s; };
    const kindName = k => known('pf.kindh.' + k, known('pfx.one.' + k, k));
    const say = computed(() => (st.kind ? known('pf.disc.say.' + st.kind, '') : ''));

    // Reden C: the channel of the chosen topic (with a server)
    watch(() => st.topic, async tp => {
      st.chan = null;
      if (!tp || !platform.url) return;
      const r = await api.redenTopic(tp).catch(() => ({ ok: false }));
      if (r.ok && st.topic === tp) st.chan = r.channel;
    });
    async function follow() {
      if (!st.chan || st.busy) return;
      st.busy = true;
      const r = await api.redenFollow(st.topic, !st.chan.following).catch(() => ({ ok: false }));
      st.busy = false;
      if (r.ok) st.chan = r.channel;
    }
    const openChannel = () => { platform.conv = { topic: st.topic }; platform.tab = 'chat'; };

    const open = id => { platform.item = id; };

    // the tree as rows of buttons: the first row is the top level, a chosen topic with sub-topics adds a row below it;
    // the chosen one again goes one level up
    const inTopic = id => st.topic === id || st.topic.startsWith(id + '/');
    const pickTopic = id => { st.topic = st.topic === id ? id.split('/').slice(0, -1).join('/') : id; };
    const subRows = computed(() => {
      const out = [];
      let hit = st.topics.find(x => inTopic(x.id));
      while (hit && (hit.children || []).length) {
        out.push(hit.children);
        hit = hit.children.find(x => inTopic(x.id));
      }
      return out;
    });
    const topicText = topic => String(topic).split('/').join(' › ');
    const many = (key, n) => t(n === 1 ? key + '.one' : key, { n });
    async function refAct(r, what) {
      const x = what === 'remove' ? await api.refRemove(r.id).catch(() => ({ ok: false })) : await api.refDecide(r.id, what === 'accept').catch(() => ({ ok: false }));
      if (x.ok) load();
    }
    return { t, platform, st, tabs, items, refs, kindName, say, inTopic, pickTopic, subRows, open, topicText, many, SORTS, follow, openChannel, load, refAct };
  },
  template: `
  <div class="pfp pfd-page">
    <PlatformTabs class="pfd-kinds" data-anleitung="entdecken.kinds" :label="t('pf.disc.kinds')">
      <button v-for="x in tabs" :key="x.k || '*'" type="button" role="tab" :aria-selected="String(st.kind === x.k)" :class="{ on: st.kind === x.k }" @click="st.kind = x.k">{{ x.k ? kindName(x.k) : t('pf.filter.all') }}<small>{{ x.n }}</small></button>
    </PlatformTabs>
    <div class="pf-filter pfd-row">
      <span class="seg" data-anleitung="entdecken.sort" role="radiogroup" :aria-label="t('pf.disc.sort')">
        <button v-for="s in SORTS" :key="s" type="button" role="radio" :aria-checked="String(st.sort === s)" @click="st.sort = s">{{ s === 'popular' || s === 'disputed' ? t('rd.sort.' + s) : t('pf.disc.sort.' + s) }}</button>
      </span>
      <button type="button" class="chip pf-filter-end" data-anleitung="entdecken.retired" :aria-pressed="String(st.retired)" @click="st.retired = !st.retired">{{ t('pfa.item.show') }}</button>
      <GithubAdd link @done="load" />
    </div>
    <div v-if="st.topics.length" class="pfd-topics" data-anleitung="entdecken.topics">
      <div class="pf-filter" role="group" :aria-label="t('pf.disc.topics')">
        <button type="button" class="chip" :aria-pressed="String(!st.topic)" @click="st.topic = ''">{{ t('pf.disc.topics.all') }}</button>
        <button v-for="x in st.topics" :key="x.id" type="button" class="chip" :aria-pressed="String(inTopic(x.id))" @click="pickTopic(x.id)">{{ x.name }}</button>
      </div>
      <div v-for="(row, i) in subRows" :key="i" class="pf-filter pfd-sub" role="group" :aria-label="t('pf.disc.topics')">
        <button v-for="x in row" :key="x.id" type="button" class="chip" :aria-pressed="String(inTopic(x.id))" @click="pickTopic(x.id)">{{ x.name }}</button>
      </div>
    </div>
    <p v-if="say" class="hintline pfd-say">{{ say }}</p>
    <div class="pfd">
      <div class="pfd-list">
        <div v-if="st.topic && st.chan" class="rd-topic">
          <span><small>{{ t('rd.topic.eb') }}</small><b>{{ topicText(st.topic) }}</b></span>
          <span class="rd-topic-acts">
            <button type="button" class="btn sm" :class="{ primary: !st.chan.following }" :aria-pressed="String(st.chan.following)" :disabled="st.busy" @click="follow">{{ st.chan.following ? t('rd.topic.following', { n: st.chan.followers }) : t('rd.topic.follow') }}</button>
            <button v-if="st.chan.following" type="button" class="link" @click="openChannel">{{ t('rd.topic.open') }}</button>
          </span>
          <small class="rd-topic-sub">{{ st.chan.followers && !st.chan.following ? t('rd.topic.n', { n: st.chan.followers }) + ' · ' : '' }}{{ t('rd.topic.sub') }}</small>
        </div>
        <PlatformError v-if="st.error" :what="t('dsp.load.discover')" :code="st.error" :todo="t('dsp.load.todo')" />
        <StateLine v-else-if="st.loading" loading />
        <p v-else-if="!items.length && !refs.length" class="p">{{ st.sort === 'disputed' ? t('rd.sort.none') : q || st.topic ? t('pf.disc.none') : st.kind ? t('pf.disc.none.kind') : t('pf.disc.empty') }}</p>
        <p v-if="st.sort === 'popular' || st.sort === 'disputed'" class="hintline rd-sort-why">{{ t('rd.sort.' + st.sort + '.why') }}</p>
        <div class="pf-cards">
          <button v-for="i in items" :key="i.id" type="button" class="pf-card pic" :data-anleitung="i === items[0] ? 'entdecken.card' : null" :class="{ retired: i.state }" @click="open(i.id)">
            <PlatformCover :item="i" />
            <span class="pf-card-top pi-top"><PlatformIcon :item="i" /><b>{{ i.name }}</b><small class="pf-flag">{{ i.state ? t('pfa.flag.' + i.state) : t('pfx.one.' + i.kind) }}</small></span>
            <span class="pf-card-text">{{ i.description }}</span>
            <span class="pf-card-foot"><span>{{ topicText(i.topic) }}</span><span>{{ many('pf.disc.taken', i.counts.taken) }} · v{{ i.latest }}</span></span>
          </button>
          <!-- 1.41: a reference — a card that points to its source on GitHub -->
          <div v-for="r in refs" :key="r.id" class="pf-card ghr-card" :class="{ open: r.state === 'open' }">
            <a class="ghr-main" :href="r.url" target="_blank" rel="noopener noreferrer">
              <span class="pf-card-top"><b>{{ r.name }}</b><small class="pf-flag">{{ r.state === 'open' ? t('ghd.card.open') : t('ghd.card.ext') }}</small></span>
              <span class="pf-card-text">{{ r.description }}</span>
              <span class="pf-card-foot"><span>{{ topicText(r.topic) }}</span><span>{{ [r.what, r.owner, r.license || t('ghd.card.nolicense'), t('ghd.card.by', { name: r.by.name })].filter(Boolean).join(' · ') }}</span></span>
            </a>
            <span v-if="r.mayDecide || r.mayRemove" class="ghr-acts">
              <button v-if="r.mayDecide" type="button" class="btn sm primary" @click="refAct(r, 'accept')">{{ t('ghd.card.accept') }}</button>
              <button v-if="r.mayDecide" type="button" class="btn sm" @click="refAct(r, 'decline')">{{ t('ghd.card.decline') }}</button>
              <button v-else-if="r.mayRemove" type="button" class="btn sm" @click="refAct(r, 'remove')">{{ t('ghd.card.remove') }}</button>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>`,
};
