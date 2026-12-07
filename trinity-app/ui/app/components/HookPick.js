import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { usePick } from '../core/pick.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Picking hooks (at an agent or a skill), like ConventionPick: the chosen ones as chips, a
 * search, every hook that works in Claude Code to tick. `hint` says how long they run there.
 */
export default {
  components: { PuzzleIcon },
  props: { modelValue: { type: Array, default: () => [] }, options: { type: Array, default: () => [] }, hint: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const usable = computed(() => props.options.filter(o => (o.sources || []).includes('claude')));
    const byId = id => props.options.find(o => o.id === id);
    const { st, shown, toggle } = usePick(props, emit, o => [o.name, o.description].join(' '), () => usable.value);
    return { t, st, byId, shown, usable, toggle };
  },
  template: `
    <div class="mpick">
      <div v-if="modelValue.length" class="ag-chips">
        <span v-for="id in modelValue" :key="'h' + id" class="ag-tag ssk-chip pi-chip" :class="{ warn: !byId(id) }"><PuzzleIcon only kind="hooks" :id="id" />{{ byId(id) ? byId(id).name : id }}<i v-if="!byId(id)"> · {{ t('ag.cap.missing') }}</i><button type="button" class="link" :aria-label="t('rl.drop')" @click="toggle(id)">✕</button></span>
      </div>
      <input v-model="st.q" class="inp" type="search" :placeholder="t('hk.search')" :aria-label="t('hk.search')" autocomplete="off">
      <div class="ag-checks scroll">
        <label v-for="o in shown" :key="o.id" class="ag-check">
          <button class="cb" type="button" role="checkbox" :aria-checked="String(modelValue.includes(o.id))" @click="toggle(o.id)"></button>
          <PuzzleIcon kind="hooks" :id="o.id" /><span><b>{{ o.name }}</b><small>{{ [o.description, o.scope === 'always' ? t('hk.pick.always') : ''].filter(Boolean).join(' · ') }}</small></span>
        </label>
        <p v-if="!shown.length" class="hintline">{{ usable.length ? t('cv.pick.none') : t('hk.pick.empty') }}</p>
      </div>
      <small class="hintline">{{ hint }}</small>
    </div>`,
};
