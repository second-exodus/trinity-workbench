import { reactive, computed, ref, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, mediaUrl, thumbUrl, markFrom, inBrowser } from '../core/platform.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import PlatformFirstSteps from './PlatformFirstSteps.js';
import PlatformCompany from './PlatformCompany.js';
import PlatformFirstPost from './PlatformFirstPost.js';
import StateLine from './StateLine.js';
import { tone } from '../core/people.js';

/**
 * trinity-internal › Neuigkeiten, the first tab and the page the platform opens on (design
 * entwicklung/design/neuigkeiten-feed-v1.html). What happens in the company, newest first and live:
 *   a shared item     a post: who, from which project, its picture or video, what it does, „Hilft mir“, Ansehen, Übernehmen
 *   a new project     a card in the project's colour; several on one day share one card, a line each
 *   taken, updated …  short lines, run together, so they do not push the posts away
 * On the right what concerns this person: updates for what this project took, and who is there. Review and the own
 * submissions stay in the platform's settings (PlatformStart). Older posts load while scrolling.
 * The events come from engine/lib/platform-start.js; pictures, numbers and descriptions from the catalogue.
 */
const POSTS = ['published', 'accepted'];

export default {
  components: { Avatar, PlatformError, PlatformFirstSteps, PlatformCompany, PlatformFirstPost, StateLine },
  props: { projects: { type: Array, default: () => [] } },
  setup(props) {
    const st = reactive({ loading: true, error: '', source: '', news: [], more: true, busy: false, items: {}, updates: [], here: [], taken: {}, mine: '', votes: {}, fresh: {}, voteFailed: '' });
    const end = ref(null);
    let es = null, watcher = null;

    async function loadItems() {
      const r = await api.platformItems({}).catch(() => ({ items: [] }));
      const m = {}; for (const i of r.items || []) m[i.id] = i;
      st.items = m;
    }
    // „Hilft mir“ per post: what I said only comes with the single item (with a server)
    async function votesOf(list) {
      if (!platform.url) return;
      const ids = [...new Set(list.filter(n => POSTS.includes(n.type) && n.item && !st.votes[n.item]).map(n => n.item))];
      await Promise.all(ids.map(async id => { const r = await api.redenVotes(id).catch(() => ({ ok: false })); if (r.ok) st.votes[id] = r; }));
    }
    async function load() {
      try {
        const [r] = await Promise.all([api.platformStart(), loadItems()]);
        Object.assign(st, { source: r.source || '', news: r.news || [], updates: r.updates || [], error: r.error || '', more: (r.news || []).length >= 30 });
        platform.review = (r.review || []).length;
        votesOf(st.news);
      } catch { st.error = 'server'; }
      st.loading = false;
      if (platform.url) api.presence().then(r => { st.here = r.ok ? r.people || [] : []; }).catch(() => {});
      api.platformTaken().then(r => { st.taken = r.taken || {}; }).catch(() => {});
      api.platformProject('local').then(r => {
        const last = String((r.project && r.project.repo) || '').replace(/\/+$/, '').split('/').pop() || '';
        st.mine = last.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      }).catch(() => {});
      await nextTick();
      observe();
    }
    function listen() {
      if (st.source !== 'server' || es || typeof EventSource === 'undefined') return;
      es = new EventSource('/api/platform/news/stream');
      es.addEventListener('news', async e => {
        let n; try { n = JSON.parse(e.data); } catch { return; }
        if (st.news.some(x => x.id === n.id)) return;
        if (n.item && !st.items[n.item]) await loadItems();
        st.news = [n, ...st.news];
        votesOf([n]);
        st.fresh = { ...st.fresh, [n.id]: true };
        setTimeout(() => { const f = { ...st.fresh }; delete f[n.id]; st.fresh = f; }, 6000);
      });
    }
    async function older() {
      const last = st.news[st.news.length - 1];
      if (!last || st.busy || !st.more) return;
      st.busy = true;
      const r = await api.platformNews(last.at).catch(() => ({ news: [] }));
      const add = (r.news || []).filter(n => !st.news.some(x => x.id === n.id));
      st.news = [...st.news, ...add];
      st.more = (r.news || []).length >= 30;
      votesOf(add);
      st.busy = false;
    }
    function observe() {
      if (watcher || !end.value || typeof IntersectionObserver === 'undefined') return;
      watcher = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) older(); }, { rootMargin: '400px' });
      watcher.observe(end.value);
    }
    onMounted(async () => { await load(); listen(); });
    onBeforeUnmount(() => { if (es) es.close(); if (watcher) watcher.disconnect(); });

    // posts stand alone, the small lines run together, new projects of one day share one card
    const dayKey = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toDateString(); };
    const blocks = computed(() => {
      const out = [];
      for (const n of st.news) {
        const big = POSTS.includes(n.type) || n.type === 'project-added';
        const last = out[out.length - 1];
        if (n.type === 'project-added' && last && (last.kind === 'project' || last.kind === 'projects') && dayKey(last.n.at) === dayKey(n.at)) {
          if (last.kind === 'project') Object.assign(last, { kind: 'projects', list: [last.n] });
          last.list.push(n);
        } else if (big) out.push({ key: n.id, kind: n.type === 'project-added' ? 'project' : 'post', n });
        else if (last && last.kind === 'rows') last.rows.push(n);
        else out.push({ key: 'r' + n.id, kind: 'rows', rows: [n] });
      }
      return out;
    });
    const itemOf = n => st.items[n.item] || {};
    const projectOf = id => props.projects.find(p => p.id === id) || {};
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short' }); };
    const topicText = topic => String(topic || '').split('/').join(' › ');
    const many = (key, n) => t(n === 1 ? key + '.one' : key, { n });
    const coverOf = n => {
      const c = itemOf(n).cover;
      if (!c) return null;
      const video = c.type === 'video';
      return { video, src: video && c.thumb ? thumbUrl(n.item, c.version, c) : video ? mediaUrl(n.item, c.version, c) + '#t=0.1' : mediaUrl(n.item, c.version, c), still: video && !c.thumb };
    };
    // a small line in the words of its language; the name in it is a link
    const MARK = '\u0001';
    function line(n) {
      const key = { taken: 'pfn.taken', updated: 'pfn.updated', submitted: 'pfn.submitted', viewed: 'pfn.viewed' }[n.type];
      if (!key) return { before: '', after: '' };
      const [before, after = ''] = t(key, { project: n.projectName || n.project || '', person: n.personName || '', item: MARK }).split(MARK);
      return { before, after };
    }
    const lineName = n => (n.type === 'viewed' ? n.projectName || n.project : n.name || n.item);
    function openLine(n) { if (n.type === 'viewed') openProject(n.project); else if (n.item && n.type !== 'submitted') platform.item = n.item; }
    const open = n => { platform.item = n.item; };
    const openProject = id => { platform.from = null; platform.tab = 'projects'; platform.project = id; };
    const isOwn = n => !!st.mine && (itemOf(n).project || n.project) === st.mine;
    const have = n => (st.taken[n.item] ? st.taken[n.item].version : 0);
    const latest = n => itemOf(n).latest || n.version || 1;
    function take(id, name) { markFrom(t('pf.tab.news')); platform.takeName = name; platform.take = id; }
    function share() { platform.tab = 'projects'; platform.project = 'local'; platform.share = 'single'; }
    const helps = n => (st.votes[n.item] ? st.votes[n.item].helps : ((itemOf(n).votes || {}).helps || 0));
    const iHelp = n => !!(st.votes[n.item] && st.votes[n.item].mine && st.votes[n.item].mine.vote === 'helps');
    async function vote(n) {
      st.voteFailed = '';
      const r = await api.redenVote(n.item, iHelp(n) ? '' : 'helps').catch(() => ({ ok: false }));
      if (r.ok) st.votes[n.item] = r; else st.voteFailed = n.id;
    }
    const canVote = computed(() => !!platform.url);
    const rail = computed(() => st.updates.length || st.here.length);
    return { inBrowser, t, tone, platform, st, end, blocks, itemOf, projectOf, day, topicText, many, coverOf, line, lineName, openLine, open, openProject, isOwn, have, latest, take, share, helps, iHelp, vote, canVote, rail, older };
  },
  template: `
  <!-- the company on top: cover, logo, name, numbers (internal v2, PlatformCompany.js) -->
  <PlatformCompany data-anleitung="neuigkeiten.company" />
  <div class="nfd" :class="{ solo: !rail }">
    <div class="nfd-col">
      <PlatformFirstSteps :projects="projects" />
      <StateLine v-if="st.loading" loading />
      <PlatformError v-else-if="st.error" :what="t('dsp.load.start')" :code="st.error" />
      <!-- nothing shared yet: „Teile den ersten Inhalt“ and example posts, gone with the first real one (PlatformFirstPost.js) -->
      <PlatformFirstPost v-else-if="!st.news.length" @share="share" />
      <template v-for="b in blocks" :key="b.key">
        <article v-if="b.kind === 'post'" class="nfd-post" :data-anleitung="b === blocks.find(x => x.kind === 'post') ? 'neuigkeiten.post' : null" :class="{ fresh: st.fresh[b.n.id] }">
          <header class="nfd-who">
            <Avatar v-if="b.n.personName" :name="b.n.personName" :id="b.n.person || b.n.personName" /><Avatar v-else :name="b.n.projectName || b.n.project" :id="b.n.project" project />
            <p><b>{{ b.n.personName || b.n.projectName || b.n.project }}</b> {{ t((b.n.version || 1) > 1 ? 'pfn.version' : 'pfn.shared') }}<small><template v-if="b.n.projectName">{{ t('pf.item.from', { project: b.n.projectName }) }} · </template>{{ day(b.n.at) }}</small></p>
          </header>
          <button v-if="coverOf(b.n)" type="button" class="nfd-pic" :aria-label="b.n.name" @click="open(b.n)">
            <video v-if="coverOf(b.n).still" :src="coverOf(b.n).src" muted preload="metadata" tabindex="-1"></video>
            <img v-else :src="coverOf(b.n).src" alt="" loading="lazy">
            <i v-if="coverOf(b.n).video" aria-hidden="true">▶</i>
          </button>
          <div class="nfd-body">
            <div class="eyebrow">{{ t('pfx.one.' + b.n.kind) }} · v{{ b.n.version || 1 }}</div>
            <h3><button type="button" class="link" @click="open(b.n)">{{ b.n.name || b.n.item }}</button></h3>
            <p v-if="itemOf(b.n).description">{{ itemOf(b.n).description }}</p>
            <div class="nfd-tags"><span v-if="b.n.topic" class="pf-tags"><span>{{ topicText(b.n.topic) }}</span></span><small v-if="itemOf(b.n).counts">{{ many('pf.disc.taken', itemOf(b.n).counts.taken) }}</small></div>
            <div class="nfd-acts">
              <button v-if="canVote" type="button" class="btn sm" :aria-pressed="String(iHelp(b.n))" @click="vote(b.n)"><span aria-hidden="true">♥</span> {{ t('rd.vote.helps') }} · {{ helps(b.n) }}</button>
              <span class="nfd-sp"></span>
              <button type="button" class="btn sm" @click="open(b.n)">{{ t('pst.look') }}</button>
              <span v-if="isOwn(b.n)" class="nfd-state">{{ t('pfi.own') }}</span>
              <template v-else-if="inBrowser()"></template>
              <button v-else-if="!have(b.n)" type="button" class="btn sm" @click="take(b.n.item, b.n.name)">{{ t('pfn.take') }}</button>
              <button v-else-if="have(b.n) < latest(b.n)" type="button" class="btn sm" @click="take(b.n.item, b.n.name)">{{ t('pft.go.update') }}</button>
              <span v-else class="nfd-state">{{ t('pfn.have') }}</span>
            </div>
            <PlatformError v-if="st.voteFailed === b.n.id" :what="t('dsp.vote.fail')" todo="-" />
          </div>
        </article>

        <article v-else-if="b.kind === 'project'" class="nfd-post nfd-project" :data-anleitung="b === blocks.find(x => x.kind === 'project' || x.kind === 'projects') ? 'neuigkeiten.project' : null" :class="['pfx-k' + tone(b.n.project), { fresh: st.fresh[b.n.id] }]">
          <div class="pfx-cover nfd-band"></div>
          <div class="nfd-body nfd-pbody">
            <Avatar :name="b.n.projectName || b.n.project" :id="b.n.project" project />
            <div><div class="eyebrow">{{ t('pfn.project') }} · {{ day(b.n.at) }}</div><h3>{{ b.n.projectName || b.n.project }}</h3><p v-if="projectOf(b.n.project).sentence">{{ projectOf(b.n.project).sentence }}</p></div>
            <button type="button" class="btn sm" @click="openProject(b.n.project)">{{ t('pst.look') }}</button>
          </div>
        </article>

        <article v-else-if="b.kind === 'projects'" class="nfd-post nfd-projects" :data-anleitung="b === blocks.find(x => x.kind === 'project' || x.kind === 'projects') ? 'neuigkeiten.project' : null" :class="{ fresh: b.list.some(n => st.fresh[n.id]) }">
          <div class="nfd-body"><div class="eyebrow">{{ day(b.n.at) }}</div><h3>{{ many('pfn.projects', b.list.length) }}</h3></div>
          <ul class="nfd-plist">
            <li v-for="n in b.list" :key="n.id">
              <Avatar :name="n.projectName || n.project" :id="n.project" project />
              <div><b>{{ n.projectName || n.project }}</b><small v-if="projectOf(n.project).sentence">{{ projectOf(n.project).sentence }}</small></div>
              <button type="button" class="btn sm" @click="openProject(n.project)">{{ t('pst.look') }}</button>
            </li>
          </ul>
        </article>

        <ol v-else class="nfd-rows" :data-anleitung="b === blocks.find(x => x.kind === 'rows') ? 'neuigkeiten.rows' : null">
          <li v-for="n in b.rows" :key="n.id" :class="{ fresh: st.fresh[n.id] }">
            <Avatar v-if="n.personName" :name="n.personName" :id="n.person || n.personName" /><Avatar v-else :name="n.projectName || n.project" :id="n.project" project />
            <p>{{ line(n).before }}<button v-if="n.type !== 'submitted'" type="button" class="link" @click="openLine(n)">{{ lineName(n) }}</button><b v-else>{{ lineName(n) }}</b>{{ line(n).after }}<small v-if="n.version">v{{ n.version }}</small></p>
            <small>{{ day(n.at) }}</small>
          </li>
        </ol>
      </template>
      <div ref="end" class="nfd-end"><button v-if="st.more && st.news.length" type="button" class="btn sm" :disabled="st.busy" @click="older">{{ t('pst.older') }}</button></div>
    </div>

    <aside v-if="rail" class="nfd-rail">
      <section v-if="st.updates.length" data-anleitung="neuigkeiten.updates"><h4>{{ t('pst.mine') }}</h4>
        <div v-for="u in st.updates" :key="u.id" class="nfd-up"><div><b>{{ u.name }}</b><small>{{ t('pfn.up', { v: u.latest, have: u.have }) }}</small></div><button type="button" class="btn sm primary" @click="take(u.id, u.name)">{{ t('pft.go.update') }}</button></div>
      </section>
      <section v-if="st.here.length" data-anleitung="neuigkeiten.here"><h4>{{ t('pfn.here') }}</h4>
        <div class="nfd-faces"><button v-for="p in st.here" :key="p.id" type="button" :title="p.name" @click="platform.tab = 'people'; platform.person = p.id"><Avatar :name="p.name" :id="p.id" /><small>{{ String(p.name).split(' ')[0] }}</small></button></div>
      </section>
    </aside>
  </div>`,
};
