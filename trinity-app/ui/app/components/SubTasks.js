import { Icon } from './Icon.js';
import { computed, ref } from 'vue';
import { t } from '../core/i18n.js';

/**
 * SubTasks — the tasks below a task (lib/hierarchy.js): progress, a search, one row each; a sub-task is a normal task,
 * a click opens it. Two sizes: on a card (mini: closed until opened, „+ Unteraufgabe“ asks the page) and in the open
 * task or the box of a card in trinity-internal (big: with the form to make one right here).
 *
 *   kids       [{ id, title, kind, step (name), done }]
 *   kinds      the types that may go below ([{ id, name }]); empty = any
 *   kindName   task → the name of its type
 *   mini       on a card
 *   canAdd     may make one (a project in trinity-internal: who may change the board)
 *   hint       a line under the form (what happens: one commit, or it waits for a workbench of the team)
 *   busy       making one
 *   @open(id) · @add({ title, kind }) · @ask-add (mini: the page opens its form)
 */
export default {
  components: { Icon },
  props: {
    kids: { type: Array, default: () => [] },
    kinds: { type: Array, default: () => [] },
    kindName: { type: Function, default: x => x.kind || '' },
    mini: { type: Boolean, default: false },
    canAdd: { type: Boolean, default: true },
    hint: { type: String, default: '' },
    busy: { type: Boolean, default: false },
  },
  emits: ['open', 'add', 'ask-add'],
  setup(props, { emit }) {
    const shown = ref(!props.mini);
    const q = ref('');
    const form = ref({ open: false, title: '', kind: '' });
    const done = computed(() => props.kids.filter(k => k.done).length);
    const pct = computed(() => (props.kids.length ? Math.round(100 * done.value / props.kids.length) : 0));
    const low = s => String(s || '').toLowerCase();
    const rows = computed(() => { const s = low(q.value).trim(); return s ? props.kids.filter(k => low(k.id + ' ' + k.title + ' ' + props.kindName(k)).includes(s)) : props.kids; });
    function openForm() { form.value = { open: true, title: '', kind: (props.kinds[0] || {}).id || '' }; }
    function send() { const f = form.value; if (!f.title.trim()) return; emit('add', { title: f.title.trim(), kind: f.kind }); form.value = { open: false, title: '', kind: '' }; }
    return { t, shown, q, form, done, pct, rows, openForm, send };
  },
  template: `
  <div class="hi-kids" :class="{ mini, big: !mini }" @click.stop @keydown.stop>
    <div class="hi-kh">
      <button v-if="mini" type="button" class="hi-tg" :aria-expanded="String(shown)" @click="shown = !shown">{{ shown ? '▾' : '▸' }} {{ t('hier.kids') }}</button>
      <b v-else>{{ t('hier.kids') }}</b>
      <span class="hi-bar" aria-hidden="true"><i :style="{ width: pct + '%' }"></i></span><span class="hi-of">{{ done }}/{{ kids.length }}</span>
      <template v-if="!mini">
        <label v-if="kids.length > 3" class="search hi-ks"><Icon name="add" /><input v-model="q" type="search" :placeholder="t('hier.kids.search')" :aria-label="t('hier.kids.search')" autocomplete="off"></label>
        <button v-if="canAdd" class="btn sm" type="button" :aria-expanded="String(form.open)" @click="form.open ? (form.open = false) : openForm()">+ {{ t('hier.kids.add') }}</button>
      </template>
    </div>
    <template v-if="shown">
      <label v-if="mini && kids.length > 4" class="search hi-ks"><Icon name="close" /><input v-model="q" type="search" :placeholder="t('hier.kids.search')" :aria-label="t('hier.kids.search')" autocomplete="off"></label>
      <form v-if="form.open && !mini" class="hi-form" @submit.prevent="send">
        <label class="hi-fl">{{ t('tasks.col.title') }}<input v-model="form.title" class="inp" :placeholder="t('tasks.new.ph')" autocomplete="off" v-focus></label>
        <label class="hi-fl">{{ t('tasks.col.kind') }}<select v-model="form.kind" class="inp"><option v-if="!kinds.length" value="">{{ t('tasks.new.noKind') }}</option><option v-for="k in kinds" :key="k.id" :value="k.id">{{ k.name }}</option></select></label>
        <span class="hi-fb"><button class="btn" type="button" @click="form.open = false">{{ t('tf.remove.no') }}</button><button class="btn primary" type="submit" :disabled="busy || !form.title.trim()">{{ t('tasks.new.go') }}</button></span>
        <small v-if="hint" class="hintline hi-fh">{{ hint }}</small>
      </form>
      <div class="hi-rows">
        <button v-for="k in rows" :key="k.id" type="button" class="hi-row" @click="$emit('open', k.id)">
          <span class="uid">{{ k.id }}</span><span class="hi-kt">{{ k.title }}</span><span class="hi-kk">{{ kindName(k) }}</span><span class="stt" :class="{ done: k.done }">{{ k.step || '–' }}</span>
        </button>
        <small v-if="!rows.length" class="hintline">{{ kids.length ? t('hier.pick.none') : t('hier.kids.none') }}</small>
      </div>
      <button v-if="mini && canAdd" type="button" class="link hi-add" @click="$emit('ask-add')">+ {{ t('hier.kids.add') }}</button>
    </template>
  </div>`,
  directives: { focus: { mounted: el => el.focus() } },
};
