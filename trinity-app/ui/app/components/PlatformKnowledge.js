import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/markdown.js';

/**
 * 1.50: Wissen je Projekt in trinity-internal (docs/wissen.md): what a project shares of its documentation — left the
 * documents by Doku-Typ with a search above (this project, or every project one sees), right the chosen one. The same
 * layout as the Doku tab (PlatformDocs, pdx-*), read only. Everything here the AI reads as well (trinity_internal
 * knowledge-list, knowledge-read, knowledge-search).
 */
export default {
  props: { id: { type: String, required: true } },
  emits: ['missing'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', k: null, cur: null, text: '', busy: false, q: '', all: false, hits: null, searching: false });
    async function load() {
      st.loading = true; st.error = ''; st.cur = null; st.text = ''; st.hits = null;
      const r = await api.platformKnowledge(props.id).catch(() => ({ ok: false, error: 'unreachable' }));
      st.loading = false;
      if (!r.ok) { st.error = r.error || 'x'; if (r.error === 'not-shared') emit('missing'); return; }
      st.k = r.knowledge;
      const first = st.k.list[0];
      if (first) open({ project: props.id, path: first.path });
    }
    async function open(x) {
      st.cur = x; st.busy = true;
      const r = await api.platformKnowledgeFile(x.project, x.path).catch(() => null);
      st.text = r && r.ok ? r.text : ''; st.busy = false;
    }
    let timer = 0;
    function search() {
      clearTimeout(timer);
      const q = st.q.trim();
      if (!q) { st.hits = null; return; }
      timer = setTimeout(async () => {
        st.searching = true;
        const r = await api.platformKnowledgeSearch(q, st.all ? '' : props.id).catch(() => null);
        st.searching = false;
        st.hits = r && r.ok ? r.hits : [];
      }, 250);
    }
    watch(() => st.all, search);
    onMounted(load);
    watch(() => props.id, load);
    const groups = computed(() => {
      const out = [];
      for (const d of (st.k && st.k.list) || []) { let g = out.find(x => x.type === d.type); if (!g) out.push(g = { type: d.type, docs: [] }); g.docs.push(d); }
      return out;
    });
    const when = iso => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return ''; } };
    const html = computed(() => (st.text ? mdToHtml(st.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''), { doc: true }) : ''));
    const on = d => !!st.cur && st.cur.project === props.id && st.cur.path === d.path;
    // counted like the Doku page: documents, without each type's own DOCS.md
    const docsN = computed(() => ((st.k && st.k.list) || []).filter(f => !/^[^/]+\/DOCS\.md$/.test(f.path)).length);
    return { t, st, groups, html, open, search, when, on, docsN };
  },
  template: `
  <div class="pdx kn">
    <p v-if="st.loading" class="hintline">{{ t('rpx.loading') }}</p>
    <p v-else-if="st.error === 'not-shared'" class="hintline">{{ t('kn.notShared') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('kn.err') }}</p>
    <template v-else>
      <p class="hintline kn-head">{{ t(docsN === 1 ? 'kn.head.one' : 'kn.head', { n: docsN, date: when(st.k.updated) }) }}</p>
      <div class="kn-search">
        <input v-model="st.q" class="inp" type="search" :placeholder="t('kn.search.ph')" :aria-label="t('kn.search.ph')" data-trinity="internal.knowledge.search" @input="search">
        <label class="kn-all"><input v-model="st.all" type="checkbox"> {{ t('kn.search.all') }}</label>
      </div>
      <div class="pdx-grid">
        <nav class="pdx-list" :aria-label="t('pdx.list')">
          <template v-if="st.hits">
            <p v-if="st.searching" class="hintline">{{ t('rpx.loading') }}</p>
            <p v-else-if="!st.hits.length" class="hintline">{{ t('kn.search.none') }}</p>
            <button v-for="h in st.hits" :key="h.project + h.path" type="button" class="pdx-d kn-hit" :class="{ on: st.cur && st.cur.project === h.project && st.cur.path === h.path }" @click="open(h)">
              <b>{{ h.title }}</b><small class="kn-proj">{{ h.name || h.project }}</small><span>{{ h.snippet }}</span>
            </button>
          </template>
          <template v-else>
            <div v-for="g in groups" :key="g.type" class="pdx-g">
              <h5>{{ g.type }}</h5>
              <button v-for="d in g.docs" :key="d.path" type="button" class="pdx-d" :class="{ on: on(d), idx: d.path === g.type + '/DOCS.md' }" :aria-current="on(d) ? 'page' : null" @click="open({ project: id, path: d.path })">{{ d.title }}</button>
            </div>
          </template>
        </nav>
        <article class="pdx-doc">
          <p v-if="st.cur" class="hintline mono pdx-path">{{ st.cur.project !== id ? st.cur.project + ' · ' : '' }}{{ st.cur.path }}</p>
          <div class="md pdx-md" v-html="html"></div>
        </article>
      </div>
    </template>
  </div>`,
};
