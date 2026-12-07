import { ref, reactive, computed, watch, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, visibleTools, isAgent, startConsole } from '../core/tools.js';
import DialogShell from './DialogShell.js';

/**
 * „Neue Konsole“ (Konsolen-Board, design entwicklung/design/konsolen-board.html): which console tool, in the project
 * folder or in its own Arbeitsstand (git worktree on a new branch — the default for agents), a task as its first
 * input, a group. Opened from the dock („+“ › Neue Konsole) and from a task (In Konsole starten): tools.adding = { tool?, task?, group? }.
 * The app's dialog shell (DialogShell.js): ✕ in the head, Esc and a click beside it close it.
 */
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()); };

export default {
  components: { DialogShell },
  setup() {
    const shells = computed(() => visibleTools().filter(x => x.kind === 'shell'));
    const f = reactive({ tool: '', own: true, branch: '', task: '', group: '', groupName: '' });
    const taskList = ref([]), busy = ref(false), err = ref('');
    const cur = computed(() => shells.value.find(x => x.id === f.tool) || null);
    let typed = false;
    const suggest = () => {
      if (typed) return;
      const tk = taskList.value.find(x => (x.id || x.key) === f.task);
      f.branch = (tools.worktrees.prefix || '') + (tk ? String(tk.id || tk.key).toLowerCase() : (f.tool || 'konsole') + '-' + stamp());
    };
    function reset() {
      const a = tools.adding || {};
      const first = shells.value.find(x => isAgent(x)) || shells.value[0];
      f.tool = a.tool && shells.value.some(x => x.id === a.tool) ? a.tool : first ? first.id : '';
      f.task = a.task || ''; f.group = a.group || ''; f.groupName = ''; typed = false; err.value = '';
      f.own = isAgent(cur.value);
      suggest();
    }
    watch(() => f.tool, () => { f.own = isAgent(cur.value); });
    watch(() => [f.task, f.tool], suggest);
    onMounted(async () => {
      reset();
      try { const r = await api.tasks(); taskList.value = (r.tasks || []).filter(x => x.id || x.key); } catch { /* without tasks */ }
      suggest();
    });

    async function go() {
      if (!f.tool || busy.value) return;
      busy.value = true; err.value = '';
      const r = await startConsole({ tool: f.tool, branch: f.own ? f.branch.trim() : '', task: f.task,
        group: f.group === '+' ? '' : f.group, groupName: f.group === '+' ? f.groupName.trim() : '' });
      busy.value = false;
      if (!r.ok) err.value = t('tb.err.' + (r.error || 'other'), { detail: r.detail || '' });
    }
    const cancel = () => { tools.adding = null; };
    return { t, tools, shells, f, taskList, busy, err, cur, go, cancel, typedNow: () => { typed = true; } };
  },
  template: `
  <DialogShell :title="t('tb.new')" size="md" @close="cancel">
    <p v-if="!shells.length" class="hintline">{{ t('tb.noshell') }}</p>
    <form v-else id="kb-new-form" class="kb-form ue-kbform" @submit.prevent="go">
        <label class="kb-f"><span>{{ t('tb.f.tool') }}</span>
          <select v-model="f.tool" class="inp"><option v-for="x in shells" :key="x.id" :value="x.id">{{ x.name }}</option></select></label>
        <div class="kb-f"><span>{{ t('tb.f.dir') }}</span>
          <span class="seg" role="radiogroup" :aria-label="t('tb.f.dir')">
            <button type="button" role="radio" :aria-checked="String(!f.own)" @click="f.own = false">{{ t('tb.f.dir.project') }}</button>
            <button type="button" role="radio" :aria-checked="String(f.own)" @click="f.own = true">{{ t('tb.f.dir.own') }}</button>
          </span>
          <small v-if="f.own">{{ t('tb.f.dir.own.hint', { dir: tools.worktrees.dir }) }}</small>
          <small v-else>{{ t('tb.f.dir.project.hint') }}</small></div>
        <label v-if="f.own" class="kb-f"><span>{{ t('tb.f.branch') }}</span>
          <input v-model="f.branch" class="inp mono" spellcheck="false" autocomplete="off" @input="typedNow"></label>
        <label class="kb-f"><span>{{ t('tb.f.task') }} <small>{{ t('tb.f.task.hint') }}</small></span>
          <select v-model="f.task" class="inp"><option value="">–</option><option v-for="x in taskList" :key="x.id || x.key" :value="x.id || x.key">{{ (x.id || x.key) + ' · ' + x.title }}</option></select></label>
        <label class="kb-f"><span>{{ t('tb.group') }}</span>
          <select v-model="f.group" class="inp"><option value="">{{ t('tb.group.none') }}</option><option v-for="g in tools.groups" :key="g.id" :value="g.id">{{ g.name }}</option><option value="+">{{ t('tb.group.new') }}</option></select></label>
        <input v-if="f.group === '+'" v-model="f.groupName" class="inp" :placeholder="t('tb.group.new.ph')" :aria-label="t('tb.group.new.ph')">
        <p v-if="err" class="err" role="alert"><b>{{ err }}</b> <span>{{ t('ue.kb.err.do') }}</span></p>
    </form>
    <template #foot>
      <button class="btn" type="button" @click="cancel">{{ t('tb.cancel') }}</button>
      <button v-if="shells.length" class="btn primary" type="submit" form="kb-new-form" :disabled="busy || !f.tool || (f.own && !f.branch.trim())">{{ busy ? t('tb.starting') : t('tb.start') }}</button>
    </template>
  </DialogShell>`,
};
