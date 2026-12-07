import { Icon } from './Icon.js';
import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/markdown.js';
import { seiten, loadSeiten, tabOf } from '../core/pages.js';
import PageView from './PageView.js';
import { onLive } from '../core/live.js';

/**
 * Projekt › Seiten in trinity-internal (T-DX9D step 4c, design entwicklung/design/seiten-internal.html, scene 1).
 * Left the page tree in two groups — „Seiten des Projekts“ (from the repo) and „Im internal“ (live) — right the page.
 *   own project (local)  the workbench's own pages and PageView itself: the same page, the same editing as in the
 *                        workbench (pages „only on this machine“ are left out: they never show in the internal)
 *   another project      read from the repo copy and from the internal (engine/lib/platform-pages.js), reading only;
 *                        a database shows its entries as a table
 */

export default {
  name: 'PlatformPages',
  components: { Icon, PageView },
  props: { id: { type: String, required: true }, local: Boolean },
  setup(props) {
    const st = reactive({ loading: true, error: '', repo: null, repoError: '', internal: null, internalError: '', fromRepo: null, cur: '', page: null, busy: false });
    // the own project: the workbench's tree, by where a page lives
    const flatten = (list, depth = 0) => list.flatMap(s => [{ key: s.id, title: s.title, kind: s.kind || 'seite', depth }, ...flatten(s.children || [], depth + 1)]);
    const groups = computed(() => {
      if (props.local) {
        const of = w => flatten(seiten.tree.filter(s => s.where === w));
        return [{ id: 'repo', rows: of('git') }, { id: 'internal', rows: of('internal') }];
      }
      const rows = list => (list ? flatten(list.map(n => ({ id: n.key, title: n.title, kind: n.kind, children: renameKids(n.children) }))) : []);
      return [{ id: 'repo', rows: rows(st.repo), error: st.repoError }, { id: 'internal', rows: rows(st.internal), error: st.internalError }];
    });
    const renameKids = list => (list || []).map(n => ({ id: n.key, title: n.title, kind: n.kind, children: renameKids(n.children) }));
    async function load() {
      st.loading = true; st.error = '';
      try {
        if (props.local) { await loadSeiten(); }
        else {
          const r = await api.platformPages(props.id);
          if (r.ok === false) throw new Error(r.error || 'x');
          Object.assign(st, { repo: r.repo, repoError: r.repoError || '', internal: r.internal, internalError: r.internalError || '', fromRepo: r.fromRepo });
        }
        const first = groups.value.flatMap(g => g.rows)[0];
        if (!st.cur && first) open(first.key);
      } catch (e) { st.error = e.message || '?'; } finally { st.loading = false; }
    }
    async function open(key) {
      st.cur = key;
      if (props.local) return;
      st.busy = true; st.page = null;
      try { const r = await api.platformPage(props.id, key); st.page = r.ok === false ? { error: r.error || 'x' } : r; }
      catch (e) { st.page = { error: e.message }; } finally { st.busy = false; }
    }
    onMounted(load);
    watch(() => props.id, () => { st.cur = ''; load(); });
    // step 4d: a change on the internal — another project's tree and open page read again (the own page reloads itself)
    onLive(async () => { if (props.local || st.loading) return; await load(); if (st.cur) open(st.cur); });
    // a link inside the own page (seite:<id>) opens that page here
    const pick = tab => { if (String(tab).startsWith('seite:')) open(String(tab).slice(6)); };
    const html = computed(() => (st.page && st.page.body ? mdToHtml(st.page.body, { doc: true }) : ''));
    const shortDate = v => (/^\d{4}-\d{2}-\d{2}/.test(v || '') ? v.slice(8, 10) + '.' + v.slice(5, 7) + '.' + v.slice(0, 4) : v);
    const cell = (e, f) => { const v = (e.fields || {})[f.id] || ''; return f.type === 'date' ? shortDate(v) : f.type === 'check' ? (/^(true|ja|yes|1)$/i.test(v) ? '✓' : '') : v; };
    const ago = at => { if (!at) return ''; const m = Math.round((Date.now() - Date.parse(at)) / 60000); return m < 60 ? t('pg.ago.min', { n: Math.max(1, m) }) : m < 1440 ? t('pg.ago.h', { n: Math.round(m / 60) }) : shortDate(at); };
    return { st, t, groups, open, pick, html, cell, ago, tabOf };
  },
  template: `
  <div class="pgx">
    <p v-if="st.loading" class="tf-empty framed" role="status">{{ t('ds.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('pg.err', { e: st.error }) }}</p>
    <template v-else>
      <nav class="pgx-tree" :aria-label="t('pfx.tab.pages')">
        <template v-for="g in groups" :key="g.id">
          <span class="pgx-lbl">{{ t('pg.group.' + g.id) }}</span>
          <a v-for="r in g.rows" :key="r.key" href="#" :class="{ on: st.cur === r.key }" :style="{ paddingInlineStart: (10 + r.depth * 16) + 'px' }" @click.prevent="open(r.key)"><span class="pgx-ic"><Icon name="pages" /></span><span class="pgx-t">{{ r.title }}</span></a>
          <small v-if="!g.rows.length" class="pgx-none">{{ g.error ? t('pg.none.err') : t('pg.none.' + g.id) }}</small>
        </template>
      </nav>
      <div class="pgx-main">
        <p v-if="!st.cur" class="tf-empty framed">{{ t('pg.empty') }}</p>
        <!-- the own project: the workbench's page itself -->
        <PageView v-else-if="local" :key="st.cur" :id="st.cur" :crumb="t('pfx.tab.pages')" @pick="pick" />
        <template v-else>
          <p v-if="st.busy" class="tf-empty framed" role="status">{{ t('ds.loading') }}</p>
          <p v-else-if="st.page && st.page.error" class="err" role="alert">{{ t('pg.err', { e: st.page.error }) }}</p>
          <div v-else-if="st.page" class="sv-page">
            <p class="pgx-src"><i :class="st.page.source"></i>{{ st.page.source === 'repo' ? t('pg.src.repo', { branch: (st.page.fromRepo || {}).branch || 'main', commit: String((st.page.fromRepo || {}).commit || '').slice(0, 7), when: ago((st.page.fromRepo || {}).at) }) : t('pg.src.internal', { who: (st.page.by || {}).name || '—', when: ago(st.page.at) }) }} · {{ t('pg.readonly') }}</p>
            <h1 class="sv-title">{{ st.page.title }}</h1>
            <div v-if="html" class="sv-md" v-html="html"></div>
            <div v-if="st.page.kind === 'datenbank'" class="lw">
              <table class="tl db-tl">
                <thead><tr><th>{{ t('sv.title') }}</th><th v-for="f in (st.page.schema || {}).fields || []" :key="f.id">{{ f.name || f.id }}</th></tr></thead>
                <tbody><tr v-for="e in st.page.entries || []" :key="e.id"><td><b>{{ e.title }}</b></td><td v-for="f in (st.page.schema || {}).fields || []" :key="f.id"><span v-if="f.type === 'choice' && cell(e, f)" class="chip">{{ cell(e, f) }}</span><span v-else>{{ cell(e, f) }}</span></td></tr></tbody>
              </table>
              <p v-if="!(st.page.entries || []).length" class="tf-empty">{{ t('db.empty') }}</p>
            </div>
            <div v-if="(st.page.children || []).length" class="sv-subs-wrap">
              <div class="eyebrow">{{ t('sv.subs') }}</div>
              <div class="sv-subs"><a v-for="c in st.page.children" :key="c.key" href="#" class="sv-sub" @click.prevent="open(c.key)"><b><span><Icon name="pages" /></span>{{ c.title }}</b></a></div>
            </div>
          </div>
        </template>
      </div>
    </template>
  </div>`,
};
