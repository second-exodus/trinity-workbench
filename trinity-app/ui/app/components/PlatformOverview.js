import { reactive, watch, computed } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { arUrl } from '../core/agent-runs.js';

/**
 * internal › Projekt › Übersicht, below „Worum es geht“ (design entwicklung/design/bereiche-v5-entwurf.html part 4,
 * 2026-11-24): what the project set up in its workbench — Bereiche with how far they are, Agents with the background
 * agents, their last runs and what the runs left, and how many puzzles of each kind „Im Projekt“ are. Each part opens
 * the tab Puzzles at its place (emit open: 'areas', 'agents:list', 'agents:runs', a kind, or '' for the tab as it opens).
 * One answer from the engine (engine/lib/platform-overview.js): this project from its own files, another one from the
 * read copy of its repo and its runs on the internal. A part without data is left out.
 */
const AREAS = 4;      // boxes; the rest as one line
const NAMES = 4;      // agent names when nothing runs alone
const STATUS = ['running', 'waiting', 'idle', 'off', 'done', 'loop', 'time', 'failed', 'stopped', 'incomplete', 'queued'];

export default {
  name: 'PlatformOverview',
  props: { id: { type: String, required: true }, tasks: { type: Number, default: 0 } },
  emits: ['open'],
  setup(props, { emit }) {
    const st = reactive({ data: null });
    watch(() => props.id, async id => {
      st.data = null;
      try { const r = await api.platformOverview(id); if (r && r.ok && props.id === id) st.data = r; } catch { /* the sections stay out */ }
    }, { immediate: true });
    const many = (key, n) => t(n === 1 ? key + '.one' : key, { n });
    const areaName = a => (a.virtual && a.id === 'basis' ? t('ar.basis') : a.name);
    const pct = a => (a.of ? Math.round(a.met / a.of * 100) : 0);
    const areas = computed(() => (st.data && st.data.areas) || []);
    const agents = computed(() => {
      const a = st.data && st.data.agents;
      return a && (a.count || a.background.length || a.runs.length) ? a : null;
    });
    const chips = computed(() => {
      const c = st.data && st.data.counts;
      if (!c) return [];
      return [['skills', 'pf.kind.skills'], ['rules', 'pf.kind.rules'], ['conventions', 'pf.kind.conventions'], ['agents:list', 'pf.kind.agents'], ['modules', 'pfx.ov.modules']]
        .filter(([k]) => c[k.split(':')[0]]).map(([k, key]) => ({ at: k, text: many(key, c[k.split(':')[0]]) }))
        .concat(props.tasks ? [{ at: 'tasks', text: many('pfx.ov.tasks', props.tasks) }] : []);
    });
    const ago = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return !iso || isNaN(m) ? '' : m < 1 ? t('rpx.now') : m < 60 ? t('rpx.min', { n: m }) : m < 1440 ? t('rpx.h', { n: Math.round(m / 60) }) : t('rpx.d', { n: Math.round(m / 1440) }); };
    const statusText = s => (STATUS.includes(s) ? t('arl.ui.status.' + s) : s);
    const trigger = b => [t('rn.trigger.' + (b.trigger || 'manual')), b.schedule].filter(Boolean).join(' · ');
    const minutes = ms => (ms ? t('arl.ui.minutes', { n: (Math.round(ms / 6000) / 10).toLocaleString(I18n.state.lang || undefined) }) : '');
    const runLine = r => [r.def, statusText(r.status), minutes(r.ms), r.count ? many('pfx.ov.arts', r.count) : '', ago(r.at)].filter(Boolean).join(' · ');
    const fileUrl = (r, a) => (r.where === 'here' ? arUrl('/file', { id: r.def, run: r.run, name: a.name }) : api.platformAgentRunFile(r.run, a.name));
    const open = where => emit('open', where);
    return { st, t, many, areaName, pct, areas, agents, chips, ago, statusText, trigger, runLine, fileUrl, open, AREAS, NAMES };
  },
  template: `
  <div v-if="areas.length || agents || chips.length" class="pfo">
    <section v-if="areas.length" class="pfx-sec" data-trinity="project.overview.areas">
      <h3>{{ t('home.nav.areas') }} · {{ areas.length }}<button type="button" class="link" @click="open('areas')">{{ t('pfx.ov.open') }} ›</button></h3>
      <div class="pfo-areas">
        <button v-for="a in areas.slice(0, AREAS)" :key="a.id" type="button" class="pfx-box pfo-area" @click="open('areas')">
          <b>{{ areaName(a) }}</b>
          <template v-if="'of' in a"><span class="bp-bar" aria-hidden="true"><i :style="{ width: pct(a) + '%' }"></i></span><small>{{ t('ar.met', { n: a.met, of: a.of }) }}</small></template>
          <small v-else>{{ t('pfx.ov.on', { n: a.on, of: a.puzzles }) }}</small>
        </button>
      </div>
      <p v-if="areas.length > AREAS" class="pfo-more">+ {{ areas.slice(AREAS).map(areaName).join(', ') }}</p>
    </section>

    <section v-if="agents" class="pfx-sec" data-trinity="project.overview.agents">
      <h3>{{ t('home.nav.agents') }}<template v-if="agents.count !== null"> · {{ agents.count }}</template><button type="button" class="link" @click="open('agents:runs')">{{ t('arl.ui.runs') }} ›</button></h3>
      <div class="pfx-box pfo-agents">
        <template v-if="agents.background.length">
          <div v-for="b in agents.background" :key="b.id" class="pfo-bg">
            <b>{{ b.id }}</b>
            <small>{{ trigger(b) }}</small>
            <span v-if="b.last" class="ar-status" :class="'ar-status-' + b.last.status"><i></i>{{ statusText(b.last.status) }} · {{ ago(b.last.at) }}</span>
            <small v-else>{{ t('pfx.ov.never') }}</small>
          </div>
          <div v-for="r in agents.runs" :key="r.where + r.def + r.run" class="pfo-run">
            <span class="ar-status" :class="'ar-status-' + r.status"><i></i>{{ runLine(r) }}</span>
            <small v-if="r.title" class="pfo-title">{{ r.title }}</small>
            <div v-if="r.artifacts.length" class="pfo-arts">
              <template v-for="a in r.artifacts" :key="a.name">
                <img v-if="a.kind === 'image'" :src="fileUrl(r, a)" :alt="a.path" :title="a.path" loading="lazy">
                <span v-else class="pfo-file" :title="a.path">{{ a.path.split('/').pop() }}</span>
              </template>
              <small v-if="r.count > r.artifacts.length">+ {{ r.count - r.artifacts.length }}</small>
            </div>
          </div>
        </template>
        <template v-else>
          <p>{{ many('pfx.ov.idle', agents.count || 0) }}</p>
          <div v-if="agents.names.length" class="pfo-chips">
            <button v-for="n in agents.names.slice(0, NAMES)" :key="n" type="button" class="chip" @click="open('agents:list')">{{ n }}</button>
            <button v-if="agents.names.length > NAMES" type="button" class="chip" @click="open('agents:list')">+ {{ agents.names.length - NAMES }}</button>
          </div>
        </template>
      </div>
    </section>

    <section v-if="chips.length" class="pfx-sec" data-trinity="project.overview.puzzles">
      <h3>{{ t('pfx.ov.inproject') }}<button type="button" class="link" @click="open('')">{{ t('pfx.tab.puzzles') }} ›</button></h3>
      <div class="pfo-chips"><button v-for="c in chips" :key="c.at" type="button" class="chip" @click="open(c.at)">{{ c.text }}</button></div>
    </section>
  </div>`,
};
