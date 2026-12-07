import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { onLive } from '../core/live.js';
import { registry, loadRegistry, rebuildRegistry } from '../core/registry.js';
import RegistryReader from './RegistryReader.js';
import StateLine from './StateLine.js';

/**
 * PFC › Listen für die KI: every REGISTRY.md — the entry file first, then one per area — with its path, how many
 * entries, aktuell / veraltet and „Ansehen ›“; „Alle neu schreiben“ writes what changed and sets up the Git hooks.
 * Below: whether Git keeps them current while the workbench is closed. Design: entwicklung/design/brain-listen-graph.html.
 */
export default {
  components: { RegistryReader, StateLine },
  setup() {
    const st = reactive({ open: '' });
    onMounted(() => loadRegistry());
    onLive(() => loadRegistry(true));
    const d = computed(() => registry.data);
    const count = n => t(n === 1 ? 'rgy.entries.one' : 'rgy.entries', { n });
    const gitLine = computed(() => {
      const g = d.value && d.value.git;
      if (!g || !g.where) return t('rgy.git.none');
      if (g.own) return t('rgy.git.own');
      if (g.missing.length) return t('rgy.git.missing', { list: g.missing.join(', ') });
      return t('rgy.git.ok', { where: g.where });
    });
    async function rebuild() {
      const r = await rebuildRegistry();
      if (r) registry.msg = r.length ? t('rgy.written', { n: r.length }) : t('rgy.nothing');
    }
    return { st, t, d, registry, count, gitLine, rebuild };
  },
  template: `
  <div class="locks rg-panel">
    <h4>{{ t('rgy.lists') }} <button class="link rg-h4btn" type="button" :disabled="registry.busy" @click="rebuild">{{ registry.busy ? t('rgy.busy') : t('rgy.rebuildAll') }}</button></h4>
    <StateLine v-if="!d && !registry.error" loading />
    <p v-else-if="registry.error" class="err" role="alert" style="margin:12px 16px"><b>{{ registry.error }}</b></p>
    <template v-else>
      <div class="rg-row entry"><span class="dot on"></span><span><b>{{ t('rgy.entry') }}</b><code>{{ d.entry.file }}</code></span>
        <span class="rg-st" :class="{ old: !d.entry.current }"><i></i>{{ d.entry.current ? t('rgy.current') : t('rgy.outdated') }}</span>
        <button class="link" type="button" @click="st.open = d.entry.file">{{ t('rgy.view') }} ›</button></div>
      <template v-for="l in d.lists" :key="l.key">
        <div v-for="(f, i) in l.files" :key="f" class="rg-row" :class="{ sub: i > 0 }"><span class="dot on"></span>
          <span><b v-if="i === 0">{{ l.name }}</b><code>{{ f }}</code></span>
          <span v-if="i === 0" class="rg-n">{{ count(l.count) }}<template v-if="!l.current"> · <span class="rg-st old"><i></i>{{ t('rgy.outdated') }}</span></template></span><span v-else></span>
          <button class="link" type="button" @click="st.open = f">{{ t('rgy.view') }} ›</button></div>
      </template>
      <p class="rg-foot hintline">{{ t('rgy.why') }} {{ t('rgy.none') }}</p>
      <p class="rg-foot hintline" :class="{ warn: d.git.missing.length }">{{ gitLine }}</p>
      <p v-if="registry.msg" class="rg-foot note" role="status">{{ registry.msg }}</p>
    </template>
    <RegistryReader v-if="st.open" :file="st.open" @close="st.open = ''" />
  </div>`,
};
