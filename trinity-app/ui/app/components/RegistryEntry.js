import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { app } from '../core/store.js';
import { registry, rebuildRegistry } from '../core/registry.js';
import RegistryReader from './RegistryReader.js';
import StateLine from './StateLine.js';

/**
 * „Für die KI“: one puzzle as the AI reads it in its list (REGISTRY.md) — the exact lines with their line numbers,
 * the way the AI gets there (instruction file → entry file → list → file), and what the AI knows from it.
 * A tab on the skill page; a block at the end of the read view on every other puzzle page.
 *
 *   <RegistryEntry area="skills" :name="skill.id" :file="skill.file" :point="'skill:' + skill.id" />
 *   area   skills · agents · workflows · rules · conventions · mcp · hooks · templates · modules
 *   point  the point in the graph (lib/brain-graph.js) for „Im Graph zeigen“; empty: no link
 *   block  one framed block with a heading (pages without tabs)
 *   group  templates only: taskTypes · moduleTemplates · docTemplates
 * Design: entwicklung/design/brain-listen-graph.html (3).
 */
export default {
  components: { RegistryReader, StateLine },
  props: {
    area: { type: String, required: true },
    name: { type: String, default: '' },
    file: { type: String, default: '' },
    point: { type: String, default: '' },
    group: { type: String, default: '' },
    block: { type: Boolean, default: false },
  },
  setup(props) {
    const st = reactive({ loading: true, error: '', e: null, open: '' });
    async function load() {
      try { st.e = await api.registryEntry(props.area, props.name, props.file, props.group); st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(load);
    watch(() => [props.area, props.name, props.file, props.group], () => { st.loading = true; load(); });
    const where = computed(() => (st.e && st.e.line ? t('rgy.e.lines', { file: st.e.file, from: st.e.line, to: st.e.to }) : st.e ? st.e.file : ''));
    const shown = computed(() => (!st.e ? [] : st.e.lines.length ? st.e.lines : st.e.want));
    async function rebuild() { await rebuildRegistry(); await load(); }
    function showInGraph() { app.showItem = { tab: 'overview', id: 'graph:' + props.point }; app.homeTab = 'overview'; }
    return { st, t, where, shown, registry, rebuild, showInGraph };
  },
  template: `
  <StateLine v-if="st.loading" loading :framed="block" />
  <p v-else-if="st.error" class="err" role="alert"><b>{{ st.error }}</b></p>
  <div v-else-if="st.e" class="rg-entry" :class="{ 'rg-block': block }">
    <div class="locks">
      <h4>{{ block ? t('rgy.forAi') + ' · ' + t('rgy.e.title') : t('rgy.e.title') }} <span>{{ where }}</span></h4>
      <p v-if="st.e.missing && st.e.want.length" class="rg-foot warn">{{ t('rgy.e.missing') }}</p>
      <p v-else-if="!st.e.current && st.e.want.length" class="rg-foot warn">{{ t('rgy.e.old') }}</p>
      <p v-if="!st.e.want.length && !st.e.lines.length" class="tf-empty">{{ t('rgy.e.none') }}</p>
      <pre v-else class="rg-raw">{{ shown.join('\\n') }}</pre>
      <div v-if="st.e.chain.length" class="rg-chain" :aria-label="t('rgy.e.chain')">
        <template v-for="(c, i) in st.e.chain" :key="i"><span v-if="i" aria-hidden="true">→</span><code :class="{ me: i === st.e.chain.length - 1 }">{{ c }}</code></template>
      </div>
      <div class="rg-acts rg-foot">
        <button v-if="!st.e.current && st.e.want.length" class="btn primary" type="button" :disabled="registry.busy" @click="rebuild">{{ t('rgy.rebuild') }}</button>
        <button class="link" type="button" @click="st.open = st.e.file">{{ t('rgy.view') }} ›</button>
        <button v-if="point" class="link" type="button" @click="showInGraph">{{ t('rgy.e.graph') }} ›</button>
      </div>
    </div>
    <div v-if="st.e.want.length || st.e.lines.length" class="locks">
      <h4>{{ t('rgy.e.knows') }} <span class="rg-st" :class="{ old: !st.e.current }"><i></i>{{ st.e.current ? t('rgy.current') : t('rgy.outdated') }}</span></h4>
      <div class="rg-chk"><span :class="st.e.noDescription ? 'x' : 'y'">{{ st.e.noDescription ? '–' : '✓' }}</span><span>{{ t('rgy.e.desc') }}</span>
        <small>{{ st.e.noDescription ? t('rgy.e.noDesc') : st.e.cut ? t('rgy.e.cut') : t('rgy.e.descLen', { n: st.e.description.length }) }}</small></div>
      <div v-for="f in st.e.facts" :key="f.label" class="rg-chk"><span class="y">✓</span><span>{{ f.label }}</span><small>{{ f.value.length > 90 ? f.value.slice(0, 89) + '…' : f.value }}</small></div>
      <p v-if="!st.e.facts.length" class="rg-foot hintline">{{ t('rgy.e.nofacts') }}</p>
    </div>
    <RegistryReader v-if="st.open" :file="st.open" @close="st.open = ''" />
  </div>`,
};
