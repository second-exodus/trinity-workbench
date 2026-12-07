import { computed, onMounted, reactive } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';

/**
 * Einstellungen › Aufgaben › Iterationen (engine/lib/hierarchy.js, trinity-memory/project/iterations.json): releases
 * with their sprints, start and end. „Aktuell“ follows from the date; a closed sprint keeps its ✓. Saving is one
 * commit. The AI writes the same through trinity_save { puzzle: 'tasks', input: { iterations } }.
 */
const DAY = 864e5;
const iso = d => new Date(d).toISOString().slice(0, 10);

export default {
  emits: ['changed'],
  setup(props, { emit }) {
    const st = reactive({ draft: null, base: '', current: '', busy: false, msg: '', bad: false, err: '' });
    const clone = x => JSON.parse(JSON.stringify(x));
    async function load() {
      try {
        const r = await api.taskIterations();
        st.draft = clone(r.iterations || { releases: [] });
        st.base = JSON.stringify(st.draft); st.current = r.current || ''; st.err = '';
      } catch (e) { st.err = e.message; }
    }
    onMounted(load);
    const dirty = computed(() => !!st.draft && JSON.stringify(st.draft) !== st.base);
    const count = computed(() => (st.draft ? st.draft.releases.reduce((n, r) => n + r.sprints.length, 0) : 0));
    // a new sprint follows the last one: the next day, as long as the last one was (two weeks without one)
    function addSprint(r) {
      const all = st.draft.releases.flatMap(x => x.sprints);
      const last = all[all.length - 1];
      const len = last && last.start && last.end ? Date.parse(last.end) - Date.parse(last.start) : 13 * DAY;
      const start = last && last.end ? Date.parse(last.end) + DAY : Date.now();
      r.sprints.push({ id: '', name: t('hier.set.sprint.n', { n: all.length + 1 }), start: iso(start), end: iso(start + len) });
    }
    function addRelease() { const r = { name: t('hier.set.release.n', { n: st.draft.releases.length + 1 }), sprints: [] }; st.draft.releases.push(r); addSprint(r); }
    const drop = (list, i) => list.splice(i, 1);
    async function save() {
      st.busy = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.taskIterationsSave(st.draft);
        if (!r.ok) { st.msg = (r.problems || []).map(p => t('hier.err.' + p.code, { id: p.id || '' })).join(' ') || r.error || ''; st.bad = true; return; }
        st.draft = clone(r.iterations); st.base = JSON.stringify(st.draft);
        st.msg = t('hier.set.saved'); emit('changed');
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = false; }
    }
    function reset() { st.draft = JSON.parse(st.base); st.msg = ''; }
    return { t, st, dirty, count, addSprint, addRelease, drop, save, reset };
  },
  template: `
  <div class="locks hi-set">
    <h4>{{ t('hier.set.title') }}<span class="ep-h4r">{{ t('hier.set.hint', { n: count }) }}</span></h4>
    <p v-if="st.err" class="err" role="alert">{{ st.err }}</p>
    <template v-else-if="st.draft">
      <p v-if="!st.draft.releases.length" class="tf-empty">{{ t('hier.set.none') }}</p>
      <div v-for="(r, ri) in st.draft.releases" :key="ri" class="hi-rel">
        <div class="hi-relh"><input class="inp" v-model="r.name" :aria-label="t('hier.set.release')"><button class="link" type="button" @click="drop(st.draft.releases, ri)">{{ t('hier.remove') }}</button></div>
        <div v-for="(s, si) in r.sprints" :key="si" class="hi-spr">
          <input class="inp" v-model="s.name" :aria-label="t('hier.set.name')">
          <label class="hi-d">{{ t('hier.set.start') }}<input class="inp" type="date" v-model="s.start"></label>
          <label class="hi-d">{{ t('hier.set.end') }}<input class="inp" type="date" v-model="s.end"></label>
          <span class="hi-st"><small v-if="s.id && s.id === st.current" class="hi-now">{{ t('hier.iter.today') }}</small><small v-else-if="s.closed" class="hintline">✓ {{ t('hier.sprint.closed') }}</small><code v-if="s.id" class="hintline">{{ s.id }}</code></span>
          <button class="link" type="button" :aria-label="t('hier.remove')" @click="drop(r.sprints, si)">×</button>
        </div>
        <button class="link" type="button" @click="addSprint(r)">+ {{ t('hier.set.addSprint') }}</button>
      </div>
      <div class="q-row q-inline">
        <button class="link" type="button" @click="addRelease">+ {{ t('hier.set.addRelease') }}</button>
        <span style="flex:1"></span>
        <button v-if="dirty" class="btn" type="button" :disabled="st.busy" @click="reset">{{ t('tf.remove.no') }}</button>
        <button class="btn primary" type="button" :disabled="st.busy || !dirty" @click="save">{{ t('hier.set.save') }}</button>
      </div>
      <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
      <small class="hintline">{{ t('hier.set.file') }} <code>trinity-memory/project/iterations.json</code></small>
    </template>
  </div>`,
};
