import { reactive, computed, watch, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { onLive } from '../core/live.js';
import PageHead from './PageHead.js';
import StateLine from './StateLine.js';
import GraphMap from './GraphMap.js';
import RegistryReader from './RegistryReader.js';

/**
 * Registry je Bereich (design entwicklung/design/registry-bereich.html): a screen of its own inside a puzzle area,
 * opened from the line above its list (RegistryHint: „Registry ›“, „Graph ›“) — one component for every area.
 *
 *   Registry   what the area's REGISTRY.md lists, as a table of contents in one card (engine lib/area-registry.js):
 *              name, dotted leader, first sentence; a line opens to its file, what it uses and who uses it, „Öffnen“ and „Im Graph zeigen“
 *   Graph      the graph of Übersicht (GraphMap) on this area's list, two steps around it
 *
 * app.areaScreen = { tab, area, mode, focus } shows it (screens/Home.js); Zurück (or another tab) sets it back to null.
 */
const TAB = { area: 'areas', agent: 'agents', skill: 'skills', rule: 'rules', conv: 'conventions', hook: 'hooks', mcp: 'mcp', workflow: 'agents', module: 'modules', doc: 'docs' };

export default {
  components: { PageHead, StateLine, GraphMap, RegistryReader },
  props: { area: { type: String, required: true }, mode: { type: String, default: 'registry' }, focus: { type: String, default: '' }, back: { type: String, default: '' } },
  setup(props) {
    const st = reactive({ loading: true, error: '', data: null, open: {}, file: '' });
    async function load() {
      try { const r = await api.registryArea(props.area); if (!r.ok) throw new Error(r.error || 'area'); st.data = r; st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(load);
    watch(() => props.area, () => { st.loading = true; st.open = {}; load(); });
    const allOpen = computed(() => !!st.data && st.data.entries.length > 0 && st.data.entries.every(e => st.open[e.id]));
    const flip = id => { st.open = { ...st.open, [id]: !st.open[id] }; };
    const flipAll = () => { const on = !allOpen.value; st.open = on ? Object.fromEntries(st.data.entries.map(e => [e.id, true])) : {}; };
    const kindName = k => t('gr.k.' + k);
    // the line under a name in the table of contents: the first sentence of its description, kept short
    const short = e => { const x = (e.text || '').split(/(?<=[.!?])\s|\s[—–]\s/)[0].trim(); return x.length > 120 ? x.slice(0, 117).trimEnd() + '…' : x; };
    // a point anywhere in Brain: its own tab opens it (like „Öffnen“ in the graph)
    function openItem(n) {
      if (!n || n.gap || !TAB[n.kind]) return;
      const id = n.id.slice(n.kind.length + 1), tab = TAB[n.kind];
      app.areaScreen = null;
      app.showItem = { tab, id: n.kind === 'workflow' ? 'workflow:' + id : id };
      app.homeTab = tab;
    }
    const toGraph = id => { app.areaScreen = { ...app.areaScreen, mode: 'graph', focus: id }; };
    const close = () => { app.areaScreen = null; };
    // a workflow and an agent share the tab Agents; Zurück names the list the screen came from
    const backName = computed(() => props.back || t('home.nav.' + (app.areaScreen && app.areaScreen.tab) || ''));
    return { t, st, props, allOpen, flip, flipAll, kindName, short, openItem, toGraph, close, backName, short };
  },
  template: `
  <section class="ag ar-screen">
    <PageHead :title="mode === 'graph' ? t('arg.graph') : (backName ? t('arg.registryOf', { name: backName }) : t('arg.registry'))" :text="mode === 'graph' ? t('arg.graph.sub') : t('arg.registry.sub')" :hint="st.data && st.data.file ? st.data.file : ''" :back="backName" @back="close">
      <template v-if="mode === 'registry' && st.data && st.data.file" #actions><button class="link" type="button" @click="st.file = st.data.file">{{ t('arg.file') }} ›</button></template>
    </PageHead>
    <StateLine v-if="st.loading" loading framed />
    <p v-else-if="st.error" class="err" role="alert"><b>{{ st.error }}</b></p>

    <template v-else-if="mode === 'registry'">
      <div class="arg-head"><p class="hintline">{{ st.data.intro }}</p><button v-if="st.data.entries.length" class="link" type="button" @click="flipAll">{{ allOpen ? t('arg.closeAll') : t('arg.openAll') }}</button></div>
      <StateLine v-if="!st.data.entries.length" :text="t('arg.empty')" />
      <div v-if="st.data.entries.length" class="locks arg-toc">
        <div v-for="e in st.data.entries" :key="e.id" class="arg-row" :class="{ on: st.open[e.id] }">
          <button class="arg-line" type="button" :aria-expanded="String(!!st.open[e.id])" @click="flip(e.id)">
            <span class="arg-name"><span class="arg-nm">{{ e.name }}</span><span class="arg-dots" aria-hidden="true"></span></span>
            <span v-if="short(e)" class="arg-sub">{{ short(e) }}</span>
          </button>
          <div v-if="st.open[e.id]" class="arg-more">
            <p v-if="e.text && e.text !== short(e)" class="pd-ex">{{ e.text }}</p>
            <div class="gm-path">{{ e.file }}</div>
            <div v-if="e.uses.length" class="gm-grp"><b>{{ e.kind === 'area' ? t('gr.rel.holds') : t('arg.usesH') }}</b>
              <button v-for="n in e.uses" :key="n.id" type="button" class="gm-it" :class="{ gap: n.gap }" @click="openItem(n)"><i :class="n.gap ? 'gap' : 'k-' + n.kind"></i><span class="gm-nm">{{ n.name }}</span><small>{{ kindName(n.kind) }}</small></button></div>
            <div v-if="e.by.length" class="gm-grp"><b>{{ t('arg.byH') }}</b>
              <button v-for="n in e.by" :key="n.id" type="button" class="gm-it" @click="openItem(n)"><i :class="'k-' + n.kind"></i><span class="gm-nm">{{ n.name }}</span><small>{{ kindName(n.kind) }}</small></button></div>
            <p v-if="!e.uses.length && !e.by.length" class="hintline">{{ t('arg.alone') }}</p>
            <div class="gm-acts"><button class="btn primary sm" type="button" @click="openItem(e)">{{ t('arg.openIt') }}</button><button class="btn sm" type="button" @click="toGraph(e.id)">{{ t('arg.inGraph') }}</button></div>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="arg-graph"><GraphMap full :only="'list:' + area" :start="focus || ('list:' + area)" :depth="focus ? 1 : 0" /></div>
    <RegistryReader v-if="st.file" :file="st.file" @close="st.file = ''" />
  </section>`,
};
