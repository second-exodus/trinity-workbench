import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, inBrowser } from '../core/platform.js';

/**
 * Top of Entdecken: what a new person should do first, each point ✓ or – with a button. Nobody sets it up, the points
 * follow from what the person has already done, and the list goes away once everything is done. It shows nothing with
 * the examples, without a server.
 */
export default {
  props: { projects: { type: Array, default: () => [] } },
  setup(props) {
    const st = reactive({ data: null });
    onMounted(async () => { if (platform.url) st.data = await api.platformFirstSteps().catch(() => null); });
    const open = patch => { Object.assign(platform, { item: '', take: '', person: '', project: '', from: null }, patch); };
    const steps = computed(() => {
      const d = st.data;
      if (!d || !d.ok || !d.me) return [];
      const mine = props.projects.find(p => p.here) || props.projects.find(p => p.local);
      if (inBrowser()) return [{ id: 'signed', done: true }, { id: 'profile', done: !!d.profile, to: { settings: 'profile' }, btn: 'pfa.first.profile.btn' }];
      return [
        { id: 'signed', done: true },
        { id: 'bench', done: true },
        { id: 'project', done: !!(mine && mine.shown), to: { tab: 'projects', project: 'local' }, btn: 'pfa.first.project.btn' },
        { id: 'profile', done: !!d.profile, to: { settings: 'profile' }, btn: 'pfa.first.profile.btn' },   // 1.33: everything about oneself is in Mein Profil
        { id: 'take', done: !!d.taken },
        ...(d.me.role === 'admin' ? [{ id: 'share', done: d.items >= 3, to: { tab: 'projects', project: 'local' }, btn: 'pfa.first.share.btn' }] : []),
      ];
    });
    const doneN = computed(() => steps.value.filter(s => s.done).length);
    const show = computed(() => steps.value.length > 0 && doneN.value < steps.value.length);
    return { t, steps, doneN, show, open };
  },
  template: `
  <section v-if="show" class="pst-blk">
    <div class="pst-blk-h"><h3>{{ t('pfa.first.h') }}</h3><small>{{ t('pfa.first.n', { n: doneN, all: steps.length }) }}</small></div>
    <div class="pst-list">
      <div v-for="s in steps" :key="s.id" class="pst-row-i">
        <span class="pst-ic" :class="{ accepted: s.done }" aria-hidden="true">{{ s.done ? '✓' : '–' }}</span>
        <p>{{ t('pfa.first.' + s.id) }}<small>{{ t('pfa.first.' + s.id + '.d') }}</small></p>
        <button v-if="!s.done && s.to" type="button" class="btn sm" @click="open(s.to)">{{ t(s.btn) }}</button>
      </div>
    </div>
  </section>`,
};
