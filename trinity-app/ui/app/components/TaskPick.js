import { Icon } from './Icon.js';
import { computed, ref } from 'vue';
import { t } from '../core/i18n.js';

/**
 * TaskPick — a task chosen by searching, not from a long dropdown (a project may have hundreds): id, title or type.
 * For „Übergeordnet“ and „Verweise“ (lib/hierarchy.js). Tasks that cannot be chosen (itself, below itself, a type
 * the parent does not take) come as `exclude`.
 *
 *   tasks       [{ id, title, kind? }]
 *   exclude     ids that cannot be chosen
 *   kindName    task → the name of its type
 *   placeholder the text in the empty field
 *   @pick(task)
 */
export default {
  components: { Icon },
  props: {
    tasks: { type: Array, default: () => [] },
    exclude: { type: Array, default: () => [] },
    kindName: { type: Function, default: x => x.kind || '' },
    placeholder: { type: String, default: '' },
  },
  emits: ['pick'],
  setup(props, { emit }) {
    const q = ref('');
    const low = s => String(s || '').toLowerCase();
    const hits = computed(() => {
      const s = low(q.value).trim();
      if (!s) return [];
      return props.tasks.filter(x => x.id && !props.exclude.includes(x.id) && (low(x.id).includes(s) || low(x.title).includes(s) || low(props.kindName(x)).includes(s))).slice(0, 8);
    });
    function pick(x) { q.value = ''; emit('pick', x); }
    return { t, q, hits, pick };
  },
  template: `
  <span class="hi-pick">
    <label class="search"><Icon name="search" />
      <input v-model="q" type="search" :placeholder="placeholder || t('hier.pick.ph')" :aria-label="placeholder || t('hier.pick.ph')" autocomplete="off" @keydown.enter.prevent="hits[0] && pick(hits[0])"></label>
    <span v-if="q.trim()" class="hi-hits" role="listbox">
      <button v-for="x in hits" :key="x.id" type="button" role="option" class="hi-hit" @click="pick(x)"><span class="uid">{{ x.id }}</span><span class="hi-kt">{{ x.title }}</span><span class="hi-kk">{{ kindName(x) }}</span></button>
      <small v-if="!hits.length" class="hintline">{{ t('hier.pick.none') }}</small>
    </span>
  </span>`,
};
