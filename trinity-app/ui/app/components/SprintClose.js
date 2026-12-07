import { computed, ref } from 'vue';
import { t } from '../core/i18n.js';

/**
 * SprintClose — „Sprint abschließen“ (decided 2026-11-10: a button with a preview, nothing moves by itself): a line
 * over the board when a sprint is chosen, the button opens the preview — the open tasks and where they go — and only
 * „übernehmen“ moves them. The same in Aufgaben and on a project of trinity-internal (there it waits for a workbench).
 *
 *   sprint     { id, name, start?, end?, closed? }
 *   tasks      the tasks of the sprint: [{ id, title, kind, step, done }]
 *   targets    the sprints they may go to: [{ id, name, start?, end? }]
 *   kindName   task → the name of its type
 *   canClose   may close it
 *   busy · msg (after it ran)
 *   @close(to)
 */
export default {
  props: {
    sprint: { type: Object, required: true },
    tasks: { type: Array, default: () => [] },
    targets: { type: Array, default: () => [] },
    kindName: { type: Function, default: x => x.kind || '' },
    canClose: { type: Boolean, default: true },
    busy: { type: Boolean, default: false },
  },
  emits: ['close'],
  setup(props, { emit }) {
    const open = ref(false);
    const to = ref('');
    const SHOW = 8;
    const done = computed(() => props.tasks.filter(x => x.done).length);
    const rest = computed(() => props.tasks.filter(x => !x.done));
    const day = d => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${+m[2]}.${+m[1]}.` : ''; };
    const span = s => (s.start || s.end ? `${day(s.start) || '?'} – ${day(s.end) || '?'}` : '');
    function start() { open.value = true; to.value = (props.targets.find(s => !s.closed) || {}).id || ''; }
    function go() { emit('close', to.value); open.value = false; }
    return { t, open, to, SHOW, done, rest, span, start, go };
  },
  template: `
  <div class="hi-sprint">
    <div class="hi-sline">
      <span><b>{{ sprint.name }}</b><template v-if="span(sprint)"> · {{ span(sprint) }}</template> · {{ t('hier.sprint.done', { n: done, m: tasks.length }) }}<template v-if="sprint.closed"> · {{ t('hier.sprint.closed') }}</template></span>
      <button v-if="canClose && !sprint.closed && !open" type="button" class="btn sm" :disabled="busy" @click="start">{{ t('hier.sprint.close') }}</button>
    </div>
    <div v-if="open" class="hi-dlg" role="dialog" :aria-label="t('hier.sprint.title', { name: sprint.name })">
      <h4>{{ t('hier.sprint.title', { name: sprint.name }) }}</h4>
      <p class="hintline">{{ t('hier.sprint.how', { done, open: rest.length }) }}</p>
      <label class="hi-fl">{{ t('hier.sprint.to') }}<select v-model="to" class="inp">
        <option v-for="s in targets" :key="s.id" :value="s.id">{{ s.name }}<template v-if="span(s)"> ({{ span(s) }})</template></option>
        <option value="">{{ t('hier.iter.none') }}</option></select></label>
      <div v-if="rest.length" class="hi-rows">
        <span v-for="x in rest.slice(0, SHOW)" :key="x.id" class="hi-row"><span class="uid">{{ x.id }}</span><span class="hi-kt">{{ x.title }}</span><span class="hi-kk">{{ kindName(x) }}</span><span class="stt">{{ x.step || '–' }}</span></span>
        <small v-if="rest.length > SHOW" class="hintline">{{ t('hier.sprint.more', { n: rest.length - SHOW }) }}</small>
      </div>
      <span class="dsp-acts"><button class="btn" type="button" @click="open = false">{{ t('tf.remove.no') }}</button><button class="btn primary" type="button" :disabled="busy" @click="go">{{ rest.length ? t('hier.sprint.go', { n: rest.length }) : t('hier.sprint.go0') }}</button></span>
    </div>
  </div>`,
};
