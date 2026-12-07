import { t } from '../core/i18n.js';
import { usePick } from '../core/pick.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Picking modules at a skill or an agent: the chosen ones as chips, a search, then every
 * module with a tick — sub-modules indented below their parent, while searching with their way
 * in front ("Engine › Skills"). `options` is the flat list from the server (id, name, way, depth,
 * description, choices); `modelValue` the chosen ids.
 */
export default {
  components: { PuzzleIcon },
  props: { modelValue: { type: Array, default: () => [] }, options: { type: Array, default: () => [] }, inputId: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const { st, shown, toggle } = usePick(props, emit, m => [m.way, m.description, ...(m.choices || []).map(c => c.value)].join(' '));
    const wayOf = id => (props.options.find(m => m.id === id) || { way: id }).way;
    const known = id => props.options.some(m => m.id === id);
    const info = m => [...(m.choices || []).map(c => c.value), m.description].filter(Boolean).join(' · ');
    return { t, st, wayOf, known, info, shown, toggle };
  },
  template: `
    <div class="mpick">
      <div v-if="modelValue.length" class="ag-chips">
        <span v-for="id in modelValue" :key="'c' + id" class="ag-tag ssk-chip pi-chip" :class="{ warn: !known(id) }"><PuzzleIcon only kind="modules" :id="id" />{{ wayOf(id) }}<i v-if="!known(id)"> · {{ t('ag.cap.missing') }}</i><button type="button" class="link" :aria-label="t('rl.drop')" @click="toggle(id)">✕</button></span>
      </div>
      <input :id="inputId || null" v-model="st.q" class="inp" type="search" :placeholder="t('mp.search')" :aria-label="t('mp.search')" autocomplete="off">
      <div class="ag-checks scroll">
        <label v-for="m in shown" :key="m.id" class="ag-check" :style="st.q.trim() ? null : { paddingLeft: (8 + 22 * m.depth) + 'px' }">
          <button class="cb" type="button" role="checkbox" :aria-checked="String(modelValue.includes(m.id))" @click="toggle(m.id)"></button>
          <PuzzleIcon kind="modules" :id="m.id" /><span><b>{{ st.q.trim() ? m.way : m.name }}</b><small v-if="info(m)">{{ info(m) }}</small></span>
        </label>
        <p v-if="!shown.length" class="hintline">{{ options.length ? t('mp.none') : t('mp.empty') }}</p>
      </div>
    </div>`,
};
