import { reactive, computed, watch, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, thumbUrl, markFrom } from '../core/platform.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';

/**
 * trinity-internal › Suiten (design entwicklung/design/suites-v1.html): packages of several parts, taken over in one
 * piece. Like albums: the most taken one large (Meistgenutzt), then all as cards. A suite's picture is a collage of
 * its parts' pictures from its newest version — one tile per part, a part without a picture a quiet tile with its
 * kind, "+N" when there are more parts. A card opens the suite's page (all its pictures and videos, versions,
 * Übernehmen); "Suite übernehmen" opens the take-over screen. The search in the head searches along.
 */
const SORTS = ['taken', 'new'];

export default {
  components: { PlatformError, StateLine },
  props: { q: { type: String, default: '' }, projects: { type: Array, default: () => [] } },
  setup(props) {
    const st = reactive({ loading: true, error: '', items: [], sort: 'taken', full: {} });
    let seq = 0;
    async function load() {
      const n = ++seq;
      try {
        const r = await api.platformItems({ kind: 'suites', q: props.q, sort: st.sort });
        if (n !== seq) return;
        st.items = r.items || []; st.error = r.error || '';
        // the newest version of each, for its collage (the list leaves the versions out)
        for (const i of st.items) {
          if (st.full[i.id] && st.full[i.id].latest === i.latest) continue;
          api.platformItem(i.id).then(x => { if (x.item) st.full = { ...st.full, [i.id]: x.item }; }).catch(() => {});
        }
      } catch { if (n === seq) st.error = 'server'; } finally { if (n === seq) st.loading = false; }
    }
    onMounted(load);
    watch(() => [props.q, st.sort], load);

    // up to three tiles: per part its first picture or video, else its kind; the last says how many more parts there are
    function tiles(i) {
      const full = st.full[i.id];
      const v = full ? (full.versions || []).find(x => x.version === full.latest) : null;
      const media = (v && v.media) || [];
      const parts = i.parts || [];
      const out = parts.map(p => {
        const key = `${p.kind}/${p.name}`;
        const m = media.find(x => x.part === key);
        return m ? { key, url: thumbUrl(i.id, full.latest, m), video: m.type === 'video' && !m.thumb } : { key, kind: p.kind };
      });
      if (out.length > 3) return [...out.slice(0, 2), { key: 'more', more: out.length - 2 }];
      return out.length ? out : [{ key: 'none', kind: 'suites' }];
    }
    const featured = computed(() => (st.sort === 'taken' && st.items.length > 1 && st.items[0].counts.taken > 0 ? st.items[0] : null));
    const rest = computed(() => (featured.value ? st.items.slice(1) : st.items));
    function kinds(i) {
      const n = {};
      for (const p of i.parts || []) n[p.kind] = (n[p.kind] || 0) + 1;
      return Object.entries(n).map(([k, c]) => `${c} ${t(c === 1 ? 'pfx.one.' + k : 'pfs.kind.' + k)}`);
    }
    const topicText = topic => String(topic || '').split('/').join(' › ');
    const projectName = id => { const x = props.projects.find(p => p.id === id); return x ? x.name : id; };
    const open = id => { platform.item = id; };
    const take = id => { const x = st.items.find(i => i.id === id); markFrom(t('pf.tab.suites')); platform.item = ''; platform.takeName = x ? x.name : ''; platform.take = id; };
    return { t, st, SORTS, tiles, featured, rest, kinds, topicText, open, take, projectName };
  },
  template: `
  <div class="psu">
    <div class="psu-h">
      <span class="seg" data-anleitung="suiten.sort" role="radiogroup" :aria-label="t('pf.disc.sort')">
        <button v-for="s in SORTS" :key="s" type="button" role="radio" :aria-checked="String(st.sort === s)" @click="st.sort = s">{{ t('pf.disc.sort.' + s) }}</button>
      </span>
    </div>
    <StateLine v-if="st.loading" loading />
    <PlatformError v-else-if="st.error" :what="t('dsp.load.suites')" :code="st.error" :todo="t('dsp.load.todo')" />
    <p v-else-if="!st.items.length" class="p">{{ t(q ? 'pf.disc.none' : 'psu.empty') }}</p>

    <article v-if="featured" class="psu-feat" data-anleitung="suiten.featured">
      <button type="button" class="psu-col" data-anleitung="suiten.collage" :aria-label="featured.name" @click="open(featured.id)">
        <span v-for="x in tiles(featured)" :key="x.key" class="psu-tile" :class="{ kind: !x.url }">
          <img v-if="x.url && !x.video" :src="x.url" alt="" loading="lazy">
          <video v-else-if="x.url" :src="x.url + '#t=0.1'" muted preload="metadata" tabindex="-1"></video>
          <template v-else>{{ x.more ? '+' + x.more : t('pfx.one.' + x.kind) }}</template>
        </span>
      </button>
      <div class="psu-info">
        <span class="psu-badge">{{ t('psu.top') }}</span>
        <h3>{{ featured.name }}</h3>
        <p v-if="featured.description">{{ featured.description }}</p>
        <ul class="psu-parts"><li v-for="p in featured.parts" :key="p.kind + p.name"><em>{{ t('pfx.one.' + p.kind) }}</em>{{ p.title || p.name }}</li></ul>
        <div class="psu-meta"><span v-if="featured.project">{{ t('pf.item.from', { project: projectName(featured.project) }) }}</span><span>{{ topicText(featured.topic) }}</span><span><b>{{ featured.counts.taken }}×</b> {{ t('ppl.taken') }}</span></div>
        <div class="psu-acts"><button type="button" class="btn primary" @click="take(featured.id)">{{ t('pft.cta.suite') }}</button><button type="button" class="btn" @click="open(featured.id)">{{ t('psu.look') }}</button></div>
      </div>
    </article>

    <div class="psu-grid">
      <button v-for="i in rest" :key="i.id" type="button" class="psu-card" :data-anleitung="i === rest[0] ? 'suiten.card' : null" @click="open(i.id)">
        <span class="psu-col" :data-anleitung="!featured && i === rest[0] ? 'suiten.collage' : null">
          <span v-for="x in tiles(i)" :key="x.key" class="psu-tile" :class="{ kind: !x.url }">
            <img v-if="x.url && !x.video" :src="x.url" alt="" loading="lazy">
            <video v-else-if="x.url" :src="x.url + '#t=0.1'" muted preload="metadata" tabindex="-1"></video>
            <template v-else>{{ x.more ? '+' + x.more : t('pfx.one.' + x.kind) }}</template>
          </span>
        </span>
        <span class="psu-b">
          <b>{{ i.name }}</b>
          <small v-if="i.description">{{ i.description }}</small>
          <span class="psu-kinds"><span v-for="k in kinds(i)" :key="k">{{ k }}</span></span>
          <span class="psu-foot"><span>{{ i.project ? projectName(i.project) : topicText(i.topic) }}</span><span><b>{{ i.counts.taken }}×</b> {{ t('ppl.taken') }}</span></span>
        </span>
      </button>
    </div>
  </div>`,
};
