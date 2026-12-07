import { t } from '../core/i18n.js';
import { usePick } from '../core/pick.js';

/**
 * Picking documentation as a reference (at a skill, an agent, a rule set, a module): the chosen
 * ones as chips, a search, then every Doku-Typ with its folders and documents to tick — indented,
 * while searching with their way ("Entwickler-Doku › Style"). A tick on a Doku-Typ or folder takes
 * everything in it, also what comes later. `options` is the flat list from the server (path, kind,
 * name, way, depth, count); `modelValue` the chosen paths.
 */
export default {
  props: { modelValue: { type: Array, default: () => [] }, options: { type: Array, default: () => [] } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const { st, shown, toggle } = usePick(props, emit, o => o.way);
    const byPath = p => props.options.find(o => o.path === p);
    const label = p => (byPath(p) || { way: p }).way;
    const known = p => !!byPath(p);
    // covered by a Doku-Typ or folder above that is ticked
    const covered = o => props.modelValue.some(p => p !== o.path && o.path.startsWith(p + '/'));
    const info = o => (o.kind === 'type' ? (o.ref ? t('dp.ref') : t('dp.type', { n: o.count })) : o.kind === 'folder' ? t('dp.folder', { n: o.count }) : t('dp.doc'));
    return { t, st, label, known, covered, shown, toggle, info };
  },
  template: `
    <div class="mpick">
      <div v-if="modelValue.length" class="ag-chips">
        <span v-for="p in modelValue" :key="'c' + p" class="ag-tag ssk-chip" :class="{ warn: !known(p) }">{{ label(p) }}<i v-if="!known(p)"> · {{ t('ag.cap.missing') }}</i><button type="button" class="link" :aria-label="t('rl.drop')" @click="toggle(p)">✕</button></span>
      </div>
      <input v-model="st.q" class="inp" type="search" :placeholder="t('dp.search')" :aria-label="t('dp.search')" autocomplete="off">
      <div class="ag-checks scroll">
        <label v-for="o in shown" :key="o.path" class="ag-check" :style="st.q.trim() ? null : { paddingLeft: (8 + 18 * o.depth) + 'px' }">
          <button class="cb" type="button" role="checkbox" :aria-checked="String(modelValue.includes(o.path) || covered(o))" :aria-disabled="covered(o) ? 'true' : null" :disabled="covered(o)" @click="toggle(o.path)"></button>
          <span><b :style="o.kind === 'type' ? null : { fontWeight: o.kind === 'folder' ? 600 : 400 }">{{ st.q.trim() ? o.way : o.name }}</b><small>{{ info(o) }}</small></span>
        </label>
        <p v-if="!shown.length" class="hintline">{{ options.length ? t('dp.none') : t('dp.empty') }}</p>
      </div>
      <small class="hintline">{{ t('dp.hint') }}</small>
    </div>`,
};
