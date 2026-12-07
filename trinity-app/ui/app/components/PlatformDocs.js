import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/markdown.js';
import PlatformKnowledge from './PlatformKnowledge.js';

/**
 * Projekt › Doku in trinity-internal (F step 2, T-CGPW, docs/repo-lesen.md): the project's documentation, read from its
 * repo (trinity-memory/docs at the read commit, engine/lib/platform-repo.js docs/doc). Left the documents by Doku-Typ
 * (the first folder; its DOCS.md first), right the chosen one. Read only: the repo is where documentation is written.
 * 1.50: when the project shares its documentation as Wissen, that is shown instead, with search (PlatformKnowledge).
 */
export default {
  components: { PlatformKnowledge },
  props: { id: { type: String, required: true } },
  setup(props) {
    const st = reactive({ loading: true, error: '', docs: [], from: null, cur: '', text: '', busy: false, kn: false });
    async function load() {
      st.loading = true; st.error = ''; st.cur = ''; st.text = '';
      const k = await api.platformKnowledge(props.id).catch(() => null);
      st.kn = !!(k && k.ok);
      if (st.kn) { st.loading = false; return; }
      try {
        const r = await api.platformRepoDocs(props.id);
        if (r.ok) { st.docs = r.docs; st.from = r.fromRepo; if (r.docs.length) open(r.docs.find(d => d.kind === 'doc') || r.docs[0]); }
        else st.error = r.error || 'x';
      } catch (e) { st.error = e.message; }
      st.loading = false;
    }
    async function open(d) {
      st.cur = d.path; st.busy = true;
      try { const r = await api.platformRepoDoc(props.id, d.path); st.text = r.ok ? r.text : ''; } catch { st.text = ''; }
      st.busy = false;
    }
    onMounted(load);
    watch(() => props.id, load);
    const groups = computed(() => {
      const out = [];
      for (const d of st.docs) { let g = out.find(x => x.name === d.group); if (!g) out.push(g = { name: d.group, docs: [] }); g.docs.push(d); }
      return out;
    });
    const html = computed(() => (st.text ? mdToHtml(st.text.replace(/^---\n[\s\S]*?\n---\n/, ''), { doc: true }) : ''));
    return { t, st, groups, html, open };
  },
  template: `
  <PlatformKnowledge v-if="st.kn" :id="id" />
  <div v-else class="pdx">
    <p v-if="st.loading" class="hintline">{{ t('rpx.loading') }}</p>
    <p v-else-if="st.error === 'not-connected'" class="hintline">{{ t('pdx.noRepo') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('pdx.err') }}</p>
    <p v-else-if="!st.docs.length" class="hintline">{{ t('pdx.none') }}</p>
    <div v-else class="pdx-grid">
      <nav class="pdx-list" :aria-label="t('pdx.list')">
        <div v-for="g in groups" :key="g.name" class="pdx-g">
          <h5 v-if="g.name">{{ g.name }}</h5>
          <button v-for="d in g.docs" :key="d.path" type="button" class="pdx-d" :class="{ on: st.cur === d.path, idx: d.kind === 'index' }" :aria-current="st.cur === d.path ? 'page' : null" @click="open(d)">{{ d.title }}</button>
        </div>
      </nav>
      <article class="pdx-doc">
        <p class="hintline mono pdx-path">trinity-memory/docs/{{ st.cur }}</p>
        <div class="md pdx-md" v-html="html"></div>
      </article>
    </div>
  </div>`,
};
