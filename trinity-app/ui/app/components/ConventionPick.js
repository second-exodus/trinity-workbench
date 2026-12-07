import { t } from '../core/i18n.js';
import { usePick } from '../core/pick.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * Picking conventions that are to be kept (at a module, an agent, a skill, a rule set): the
 * chosen ones as chips, a search, then every convention to tick. `options` is the list from
 * the server (id, name, description, tags); `modelValue` the chosen ids.
 */
export default {
  components: { PuzzleIcon },
  props: { modelValue: { type: Array, default: () => [] }, options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const { st, shown, toggle } = usePick(props, emit, o => [o.name, o.description, (o.tags || []).join(' ')].join(' '));
    const byId = id => props.options.find(o => o.id === id);
    return { t, st, byId, shown, toggle };
  },
  template: `
    <div class="mpick">
      <div v-if="modelValue.length" class="ag-chips">
        <span v-for="id in modelValue" :key="'c' + id" class="ag-tag ssk-chip pi-chip" :class="{ warn: !byId(id) }"><PuzzleIcon only kind="conventions" :id="id" />{{ byId(id) ? byId(id).name : id }}<i v-if="!byId(id)"> · {{ t('ag.cap.missing') }}</i><button type="button" class="link" :aria-label="t('rl.drop')" @click="toggle(id)">✕</button></span>
      </div>
      <input v-model="st.q" class="inp" type="search" :placeholder="t('cv.pick.search')" :aria-label="t('cv.pick.search')" autocomplete="off">
      <div class="ag-checks scroll">
        <label v-for="o in shown" :key="o.id" class="ag-check">
          <button class="cb" type="button" role="checkbox" :aria-checked="String(modelValue.includes(o.id))" @click="toggle(o.id)"></button>
          <PuzzleIcon kind="conventions" :id="o.id" /><span><b>{{ o.name }}</b><small>{{ [o.description, (o.tags || []).join(', ')].filter(Boolean).join(' · ') }}</small></span>
        </label>
        <p v-if="!shown.length" class="hintline">{{ options.length ? t('cv.pick.none') : t('cv.pick.empty') }}</p>
      </div>
      <small class="hintline">{{ t('cv.pick.hint') }}</small>
    </div>`,
};
