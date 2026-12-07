import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { t } from '../core/i18n.js';

/**
 * IterationPick — the filter „Iteration“ over a board (design entwicklung/design/aufgaben-hierarchie.html and
 * aufgaben-hierarchie-internal.html): Alle · Aktuelle · Ohne, then releases with their sprints and how many tasks each
 * has. The same in Aufgaben (TaskFilter) and on a project of trinity-internal (PlatformTasks).
 *
 *   releases   [{ name, sprints: [{ id, name, start?, end?, closed? }] }]
 *   current    the sprint of today ('' = none)
 *   value      '' (all) | 'aktuell' | '-' (none) | a sprint id
 *   count      value → how many tasks it would show
 *   @pick(value)
 */
export default {
  props: {
    releases: { type: Array, default: () => [] },
    current: { type: String, default: '' },
    value: { type: String, default: '' },
    count: { type: Function, default: () => 0 },
  },
  emits: ['pick'],
  setup(props, { emit }) {
    const open = ref(false);
    const sprints = computed(() => props.releases.flatMap(r => r.sprints));
    const label = computed(() => {
      if (props.value === 'aktuell') return t('hier.iter.now');
      if (props.value === '-') return t('hier.iter.none');
      return (sprints.value.find(s => s.id === props.value) || {}).name || props.value;
    });
    const short = d => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${+m[2]}.${+m[1]}.` : ''; };
    function pick(v) { open.value = false; emit('pick', v); }
    const root = ref(null);
    const outside = e => { if (open.value && root.value && !root.value.contains(e.target)) open.value = false; };
    const esc = e => { if (e.key === 'Escape') open.value = false; };
    onMounted(() => { document.addEventListener('click', outside); document.addEventListener('keydown', esc); });
    onBeforeUnmount(() => { document.removeEventListener('click', outside); document.removeEventListener('keydown', esc); });
    return { t, open, label, short, pick, root };
  },
  template: `
  <span ref="root" class="tflt-dd">
    <button class="tflt-btn dd" :class="{ on: value }" type="button" aria-haspopup="menu" :aria-expanded="String(open)" @click="open = !open">
      <span>{{ t('hier.iter') }}<template v-if="value">: <b>{{ label }}</b></template></span></button>
    <div v-if="open" class="tflt-pop hi-pop" role="menu">
      <button class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(!value)" @click="pick('')"><span class="cbx"></span>{{ t('hier.iter.all') }}<em>{{ count('') }}</em></button>
      <button v-if="current" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(value === 'aktuell')" @click="pick('aktuell')"><span class="cbx"></span>{{ t('hier.iter.now') }}<em>{{ count('aktuell') }}</em></button>
      <button class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(value === '-')" @click="pick('-')"><span class="cbx"></span>{{ t('hier.iter.none') }}<em>{{ count('-') }}</em></button>
      <template v-for="r in releases" :key="r.name">
        <div class="hi-popg">{{ r.name }}</div>
        <button v-for="s in r.sprints" :key="s.id" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(value === s.id)" @click="pick(s.id)">
          <span class="cbx"></span>{{ s.name }}<small v-if="s.id === current" class="hi-now">{{ t('hier.iter.today') }}</small><small v-else-if="s.closed" class="hi-closed">✓</small><small v-else-if="s.start" class="hi-when">{{ short(s.start) }}</small><em>{{ count(s.id) }}</em></button>
      </template>
    </div>
  </span>`,
};
