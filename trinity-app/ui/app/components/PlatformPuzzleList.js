import { Icon } from './Icon.js';
import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/markdown.js';
import { onLive } from '../core/live.js';
import AgentCard from './AgentCard.js';

/**
 * One kind of puzzle (Skills, Regelwerke, Module …) of ANOTHER project in internal › Projekt › Puzzles (T-DX9D):
 * read from the read copy of its repo (engine/lib/platform-puzzles.js). The list in the workbench look (a box of rows
 * with name, description and file), a click opens one: its fields as chips and its file as text. Reading only.
 * T-AT7D: an agent opens as the same card as in the workbench (AgentCard, readonly), a background agent as a card of
 * its settings; secrets show kind, vault and whether the team vault holds a value — never a value.
 */
const SKIP = new Set(['id', 'name', 'title', 'description', 'file', 'text', 'ok', 'origin', 'deletable', 'virtual', 'mtime', 'live', 'body']);
export default {
  components: { Icon, AgentCard },
  name: 'PlatformPuzzleList',
  props: { id: { type: String, required: true }, nav: { type: String, required: true }, title: { type: String, default: '' } },
  setup(props) {
    const st = reactive({ loading: true, error: '', items: [], fromRepo: null, q: '', open: null, busy: false });
    async function load() {
      st.loading = true; st.error = ''; st.open = null;
      try { const r = await api.platformPuzzles(props.id, props.nav); if (r.ok === false) throw new Error(r.error || 'x'); st.items = r.items || []; st.fromRepo = r.fromRepo; }
      catch (e) { st.error = e.message || '?'; } finally { st.loading = false; }
    }
    async function open(x) {
      st.busy = true;
      try { const r = await api.platformPuzzle(props.id, props.nav, x.id); st.open = r.ok === false ? { error: r.error || 'x' } : r; }
      catch (e) { st.open = { error: e.message }; } finally { st.busy = false; }
    }
    onMounted(load);
    watch(() => [props.id, props.nav].join('|'), load);
    onLive(() => { if (!st.busy) load(); });
    const shown = computed(() => st.items.filter(x => !st.q || (x.name + ' ' + x.description + ' ' + x.id).toLowerCase().includes(st.q.toLowerCase())));
    // the other fields of one: short values as chips, lists as their names
    const facts = computed(() => {
      const it = st.open && st.open.item; if (!it) return [];
      const out = [];
      for (const [k, v] of Object.entries(it)) {
        if (SKIP.has(k) || v == null || v === '' || (Array.isArray(v) && !v.length) || typeof v === 'object' && !Array.isArray(v)) continue;
        const val = Array.isArray(v) ? v.map(x => (typeof x === 'object' ? x.name || x.id || '' : String(x))).filter(Boolean).join(', ') : String(v);
        if (val && val.length <= 160) out.push({ k, v: val });
      }
      return out.slice(0, 12);
    });
    const html = computed(() => (st.open && st.open.text ? mdToHtml(st.open.text.replace(/^---\n[\s\S]*?\n---\n/, ''), { doc: true }) : ''));
    // a background agent: its settings as lines (names of secrets only)
    const bgLines = computed(() => {
      const d = st.open && st.open.item; if (!d || props.nav !== 'bgAgents') return [];
      const on = d.runsOn || { where: 'here' };
      const where = t('arl.ui.where.' + (on.where || 'here')) + (on.runner ? ' · ' + on.runner : on.group ? ' · ' + on.group : '');
      const ki = on.pool ? t('arl.ui.where.kiPool', { name: on.pool }) : on.where === 'here' ? t('arl.ui.where.hereKi') : t('arl.ui.where.kiOwn');
      const may = Object.entries(d.may || {}).map(([k, v]) => t('arl.ui.cap.' + k) + ': ' + t('arl.ui.perm.' + v)).join(' · ');
      const lim = [d.minutes ? t('arl.ui.minutes', { n: d.minutes }) : '', d.usd ? d.usd + ' ' + t('arl.ui.perRun') : ''].filter(Boolean).join(' · ');
      const trig = (d.triggers || []).map(x => t('arl.ui.trigger.' + x.kind) + (x.spec ? ' ' + x.spec : '')).join(' · ');
      return [['arl.ui.role', d.agent], ['arl.ui.trigger', trig], ['arl.ui.where.title', where], ['arl.ui.where.ki', ki], ['arl.ui.keys', (d.keys || []).join(', ')],
        ['arl.ui.sp.tab', (d.store && d.store.length ? d.store : ['projekt']).map(x => (['projekt', 'team'].includes(x) ? t('arl.ui.sp.builtIn.' + x) : x)).join(', ')], ['arl.ui.deliver', (d.deliver || []).map(x => t('arl.ui.deliver.' + x.split(':')[0])).join(', ')], ['arl.ui.may', may], ['arl.ui.limits', lim]]
        .map(([k, v]) => ({ k: t(k), v: v || '–' }));
    });
    const agentsOf = computed(() => st.items.map(x => ({ name: x.id, description: x.description })));
    // a row's small facts: kind and vault of a secret, its value in the team vault (yes/no), the trigger of a background agent
    // built-in Tresore by their names (Dieser Rechner, internal · Team-Tresor)
    const vaultName = id => (['rechner', 'team'].includes(id) ? t('sec.vault.builtIn.' + id) : id);
    const rowName = x => (props.nav === 'vaults' && ['rechner', 'team'].includes(x.id) ? vaultName(x.id) : x.name);
    const rowLine = x => [x.description, ...rowFacts(x)].filter(Boolean).join(' · ');
    const rowFacts = x => {
      const i = x.info || {};
      if (props.nav === 'secrets') return [i.kind ? t('sec.kind.' + i.kind) : '', i.vault ? t('sec.vault') + ': ' + vaultName(i.vault) : '', i.inTeam === true ? t('ppl.inTeam') : ''].filter(Boolean);
      if (props.nav === 'bgAgents') return [i.agent || '', i.schedule || i.trigger || '', i.on === false ? t('ppl.bgOff') : ''].filter(Boolean);
      if (props.nav === 'vaults' || props.nav === 'storages') return [i.kind || ''].filter(Boolean);
      return [];
    };
    return { st, t, shown, open, facts, html, bgLines, agentsOf, rowFacts, rowName, rowLine };
  },
  template: `
  <div class="ppx">
    <div class="ag-head"><h3 class="h">{{ title || t('home.nav.' + nav) }}</h3><p class="p ppx-src"><i></i>{{ t('ppl.src', { branch: (st.fromRepo || {}).branch || 'main', commit: String((st.fromRepo || {}).commit || '').slice(0, 7) }) }} · {{ t('pg.readonly') }}</p></div>
    <p v-if="st.loading" class="tf-empty framed" role="status">{{ t('ds.loading') }}</p>
    <p v-else-if="st.error === 'not-connected' || st.error === 'not-read'" class="tf-empty framed">{{ t('pdx.noRepo') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('pg.err', { e: st.error }) }}</p>
    <template v-else-if="!st.open">
      <label v-if="st.items.length > 6" class="search ppx-q"><Icon name="search" /><input v-model="st.q" type="search" :placeholder="t('db.search')" :aria-label="t('db.search')"></label>
      <div v-if="shown.length" class="locks">
        <button v-for="x in shown" :key="x.id" type="button" class="srow ppx-row" @click="open(x)"><b>{{ rowName(x) }}</b><small>{{ rowLine(x) }}</small><span class="ep-ctl mono ppx-file">{{ x.file }}</span></button>
      </div>
      <p v-else class="tf-empty framed">{{ st.q ? t('db.nohit') : t('ppl.none') }}</p>
    </template>
    <div v-else class="ppx-one">
      <button type="button" class="link" @click="st.open = null">‹ {{ title || t('home.nav.' + nav) }}</button>
      <p v-if="st.open.error" class="err" role="alert">{{ t('pg.err', { e: st.open.error }) }}</p>
      <AgentCard v-else-if="nav === 'agents'" readonly :agent="{ ...st.open.item, name: st.open.item.name || st.open.item.id }" :agents="agentsOf" />
      <div v-else-if="nav === 'bgAgents'" class="locks ac-card ac-ro">
        <h4>{{ t('ppl.bg') }}<span>{{ t('agc.ro') }}</span></h4>
        <div class="ac-who"><div><b>{{ st.open.item.id }}</b><p v-if="st.open.item.task">{{ st.open.item.task }}</p></div></div>
        <div v-for="l in bgLines" :key="l.k" class="ac-line" style="cursor:default"><span>{{ l.k }}</span><span :title="l.v">{{ l.v }}</span><i></i></div>
      </div>
      <template v-else>
        <h2 class="sv-title">{{ st.open.item.name || st.open.item.title || st.open.item.id }}</h2>
        <p v-if="st.open.item.description" class="p">{{ st.open.item.description }}</p>
        <div v-if="facts.length" class="ppx-facts"><span v-for="f in facts" :key="f.k" class="chip"><b>{{ f.k }}</b> {{ f.v }}</span></div>
        <code v-if="st.open.file" class="sv-path">{{ st.open.file }}</code>
        <div v-if="html" class="sv-md" v-html="html"></div>
      </template>
    </div>
  </div>`,
};
