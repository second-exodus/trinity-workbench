import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { onLive } from '../core/live.js';
import { registry, loadRegistry, rebuildRegistry, listOf } from '../core/registry.js';
import RegistryReader from './RegistryReader.js';
import { app } from '../core/store.js';

/**
 * The line above a list in Brain (Skills, Agents, Hooks …): which list the AI reads for this area, how many
 * entries, aktuell / veraltet, „Ansehen ›“ (RegistryReader) and „Neu schreiben“ when it is outdated.
 * Nothing when the area has no list yet (nothing in it).
 * „Registry ›“ and „Graph ›“ open a screen of its own for this area (components/AreaRegistry.js, design
 * registry-bereich.html): the list as cards, or the graph on this list. Areas the graph has no point for (Prompts) keep
 * „Ansehen ›“ (the file as text); the others have it inside the Registry screen.
 *   <RegistryHint area="skills" />
 */
export default {
  components: { RegistryReader },
  props: { area: { type: String, required: true } },
  setup(props) {
    const st = reactive({ open: '' });
    const GRAPH = ['areas', 'skills', 'agents', 'workflows', 'rules', 'conventions', 'mcp', 'hooks', 'templates', 'modules'];
    onMounted(() => loadRegistry());
    onLive(() => loadRegistry(true));
    const l = computed(() => listOf(props.area));
    const count = computed(() => (l.value ? t(l.value.count === 1 ? 'rgy.entries.one' : 'rgy.entries', { n: l.value.count }) : ''));
    const screen = mode => { app.areaScreen = { tab: app.homeTab, area: props.area, mode, focus: '' }; };
    return { st, t, l, count, registry, rebuild: rebuildRegistry, GRAPH, screen };
  },
  template: `
  <div v-if="l" class="rg-hint" role="status">
    <span class="rg-st" :class="{ old: !l.current }"><i></i>{{ l.current ? t('rgy.current') : t('rgy.outdated') }}</span>
    <span class="rg-tx">{{ t('rgy.list') }}: <code>{{ l.file }}</code> · {{ count }}</span>
    <span class="rg-acts">
      <button v-if="!l.current" class="btn primary" type="button" :disabled="registry.busy" @click="rebuild">{{ t('rgy.rebuild') }}</button>
      <template v-if="GRAPH.includes(area)"><button class="link" type="button" @click="screen('registry')">{{ t('arg.registry') }} ›</button> <button class="link" type="button" @click="screen('graph')">{{ t('arg.graph') }} ›</button></template>
      <button v-else class="link" type="button" @click="st.open = l.file">{{ t('rgy.view') }} ›</button>
    </span>
    <RegistryReader v-if="st.open" :file="st.open" @close="st.open = ''" />
  </div>`,
};
