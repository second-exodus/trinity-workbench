import { reactive, onMounted, watch } from 'vue';
import { tasks } from '../core/tasks.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import Checklist from './Checklist.js';

/**
 * Aufgaben › Checklists (design entwicklung/design/checklisten-aufgaben.html; engine lib/checklists.js): every Checklist
 * of the project as a card — what shall be done in the project itself, one Markdown file per list next to the tasks.
 * A card opens the list (components/Checklist.js), „+ Checklist“ makes a new one.
 */
export default {
  components: { Checklist },
  setup() {
    const st = reactive({ lists: [], loading: true, neu: null, busy: false, msg: '', open: '' });
    async function load() {
      try { st.lists = (await api.checklists()).lists || []; } catch (e) { st.msg = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    // opened from a task (its Verweis „Checklist › …“)
    watch(() => tasks.checklistOpen, id => { if (id) { st.open = id; tasks.checklistOpen = ''; } }, { immediate: true });
    onLive(() => { if (!st.open) load(); });
    const pct = l => (l.of ? Math.round(l.done / l.of * 100) : 0);
    const total = () => st.lists.reduce((a, l) => ({ done: a.done + l.done, of: a.of + l.of, tasks: a.tasks + l.tasks }), { done: 0, of: 0, tasks: 0 });
    // open points first, finished lists last
    const sorted = () => [...st.lists].sort((a, b) => ((a.of - a.done === 0) - (b.of - b.done === 0)) || a.title.localeCompare(b.title));
    async function create() {
      st.busy = true; st.msg = '';
      try {
        const r = await api.checklistAct('', { act: 'create', title: st.neu.title, description: st.neu.description, group: st.neu.group, first: st.neu.first });
        if (r.ok) { st.neu = null; await load(); st.open = r.id; }
        else st.msg = t('cl.err.' + (['title', 'exists'].includes(r.error) ? r.error : 'other'));
      } catch (e) { st.msg = e.message; }
      st.busy = false;
    }
    const back = () => { st.open = ''; load(); };
    return { t, st, pct, total, sorted, create, back };
  },
  template: `
  <Checklist v-if="st.open" :id="st.open" @back="back" />
  <div v-else class="cl-sec">
    <p class="cl-explain">{{ t('cl.explain') }}</p>
    <p v-if="st.msg" class="err" role="alert">{{ st.msg }}</p>
    <div v-if="st.lists.length" class="cl-sum">
      <span class="bp-bar" aria-hidden="true"><i :style="{ width: (total().of ? Math.round(total().done / total().of * 100) : 0) + '%' }"></i></span>
      <span class="hintline">{{ t('cl.total', { done: total().done, of: total().of }) }}<template v-if="total().tasks"> · {{ t('cl.asTask', { n: total().tasks }) }}</template></span>
    </div>
    <div class="ar-topics cl-cards">
      <button v-for="l in sorted()" :key="l.id" type="button" class="ar-card ar-topic" @click="st.open = l.id">
        <span class="ar-ring" :style="{ '--ar-score': pct(l) + '%' }"><span>{{ l.done }}/{{ l.of }}</span></span>
        <span class="ar-topic-body">
          <b>{{ l.title }}</b>
          <span class="ar-ctx">{{ l.description || t('cl.noDescription') }}</span>
          <span class="ar-chips"><span v-if="l.source" class="ar-chip">{{ l.source }}</span><span v-if="l.tasks" class="ar-chip">{{ t('cl.asTask', { n: l.tasks }) }}</span><span v-if="l.of > l.done" class="ar-chip gone">{{ t('cl.open', { n: l.of - l.done }) }}</span><span v-else-if="l.of" class="ar-chip">{{ t('cl.allDone') }}</span></span>
        </span>
      </button>
      <form v-if="st.neu" class="ar-card ar-newform" @submit.prevent="create">
        <b>{{ t('cl.new') }}</b>
        <label>{{ t('cl.f.title') }}<input v-model="st.neu.title" class="inp" maxlength="120" required :placeholder="t('cl.f.title.ph')" v-focus></label>
        <label>{{ t('cl.f.description') }}<input v-model="st.neu.description" class="inp" maxlength="300"></label>
        <label>{{ t('cl.f.group') }}<input v-model="st.neu.group" class="inp" maxlength="120" :placeholder="t('cl.f.group.ph')"></label>
        <label>{{ t('cl.f.first') }}<input v-model="st.neu.first" class="inp" maxlength="300" :placeholder="t('cl.f.first.ph')"></label>
        <span class="dsp-acts"><button class="btn" type="button" @click="st.neu = null">{{ t('ds.cancel') }}</button><button class="btn primary" type="submit" :disabled="st.busy || !st.neu.title.trim()">{{ t('cl.create') }}</button></span>
      </form>
      <button v-else type="button" class="ar-card ar-new" @click="st.neu = { title: '', description: '', group: '', first: '' }"><b>+ {{ t('cl.new') }}</b><span class="ar-ctx">{{ t('cl.new.text') }}</span></button>
    </div>
  </div>`,
};
