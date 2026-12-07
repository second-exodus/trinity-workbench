import { Icon } from './Icon.js';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { t } from '../core/i18n.js';
import { tasks, saveFilter, clearFilter, setSort } from '../core/tasks.js';
import { people, fieldValues, match, active, SORT_TYPES } from '../core/task-filter.js';
import IterationPick from './IterationPick.js';

/**
 * TaskFilter — the row over every board and the list (design entwicklung/design/aufgaben-filter.html):
 * search, Person, Typ, „+ Filter“ for the fields of the types (choice, multi, tick, date). Values in one filter mean
 * „or“, different filters „and“. Kept per person in the browser (core/tasks.js), never committed.
 * The same rules as trinity_list { puzzle: 'tasks', filter } (engine/lib/task-filter.js).
 *
 * Sortieren (2026-11-26, a wish of Thomas: priorities P1, P2 …): the order inside every column and in the list — as the
 * folders have them, newest first, title, or any choice, multi, date or number field of the types (core/task-filter.js
 * sortTasks; a choice by the order of its values). The same choice again turns it round. Kept per person beside the
 * filter (core/tasks.js setSort); „Filter entfernen“ leaves it.
 *
 *   shown / total   how many tasks pass, of how many (for „n von m“)
 *   slot            more at the end of the row (the list puts „Alle / Nicht erledigt“ there)
 */
const FIELD_TYPES = ['choice', 'multi', 'check', 'date'];
const DATE_VALUES = ['over', 'soon', 'later', 'none'];

export default {
  components: { Icon, IterationPick },
  props: { shown: { type: Number, default: 0 }, total: { type: Number, default: 0 } },
  setup() {
    const open = ref('');
    const f = computed(() => tasks.filter);
    const kinds = computed(() => tasks.data?.kinds || []);
    const all = computed(() => tasks.data?.tasks || []);
    const me = computed(() => tasks.data?.me || '');
    const low = s => String(s || '').toLowerCase();

    // how many tasks one value alone would show
    const count = one => all.value.filter(x => match(x, one, { kinds: kinds.value, me: me.value })).length;

    const persons = computed(() => {
      const names = new Map();
      for (const x of all.value) for (const p of people(x, kinds.value)) if (!names.has(low(p))) names.set(low(p), p);
      if (me.value) names.delete(low(me.value));
      return [...names.values()].sort((a, b) => a.localeCompare(b)).map(p => ({ v: p, label: p, n: count({ person: [p] }) }));
    });
    const personMe = computed(() => (me.value ? { v: 'ich', label: t('tflt.me'), n: count({ person: ['ich'] }) } : null));
    const personNone = computed(() => ({ v: '-', label: t('tflt.noone'), n: count({ person: ['-'] }) }));
    const kindOpts = computed(() => kinds.value.map(k => ({ v: k.id, label: k.name, n: count({ kind: [k.id] }) })).filter(o => o.n));

    // the fields that can be filtered: one entry per field id across the types
    const fieldDefs = computed(() => {
      const out = new Map();
      for (const k of kinds.value) for (const d of k.fields || []) {
        if (!FIELD_TYPES.includes(d.type)) continue;
        const have = out.get(d.id);
        if (have) { have.values = [...new Set([...have.values, ...(d.values || [])])]; continue; }
        out.set(d.id, { id: d.id, type: d.type, values: [...(d.values || [])] });
      }
      return [...out.values()];
    });
    const fieldDef = id => fieldDefs.value.find(d => d.id === id) || { id, type: 'text', values: [] };
    const valueLabel = (d, v) => {
      if (d.type === 'check') return t(v === 'ja' ? 'tflt.yes' : 'tflt.no');
      if (d.type === 'date') return t({ over: 'tflt.over', soon: 'tflt.soon', later: 'tflt.later', none: 'tflt.nodate' }[v]);
      return v === '-' ? t('tflt.noval') : v;
    };
    const fieldOpts = id => {
      const d = fieldDef(id);
      let vs = d.type === 'check' ? ['ja', 'nein'] : d.type === 'date' ? DATE_VALUES : [...d.values];
      if (d.type === 'choice' || d.type === 'multi') {
        // values written in tasks that the type does not list (older ones) are offered too
        for (const x of all.value) for (const v of fieldValues(x, id, d.type)) if (v !== '-' && !vs.includes(v)) vs.push(v);
        vs.push('-');
      }
      return vs.map(v => ({ v, label: valueLabel(d, v), n: count({ fields: { [id]: [v] } }) }));
    };
    // Sortieren: the fixed orders and every field of the types that has one
    const sortFields = computed(() => {
      const out = new Map();
      for (const k of kinds.value) for (const d of k.fields || []) {
        if (!SORT_TYPES.includes(d.type)) continue;
        const have = out.get(d.id);
        if (have) { have.values = [...new Set([...have.values, ...(d.values || [])])]; continue; }
        out.set(d.id, { id: d.id, type: d.type, values: [...(d.values || [])] });
      }
      return [...out.values()];
    });
    const sortHint = d => {
      const turn = tasks.sort.by === 'f:' + d.id && tasks.sort.desc;
      const ends = d.type === 'date' ? [t('tflt.sort.early'), t('tflt.sort.late')] : d.type === 'number' ? [t('tflt.sort.small'), t('tflt.sort.big')]
        : d.values.length ? [d.values[0], d.values[d.values.length - 1]] : ['', ''];
      return ends[0] ? (turn ? ends[1] + ' → ' + ends[0] : ends[0] + ' → ' + ends[1]) : '';
    };
    const sortLabel = computed(() => {
      const by = tasks.sort.by;
      if (!by) return '';
      const name = by === 'new' ? t('tflt.sort.new') : by === 'title' ? t('tflt.sort.title') : by.slice(2);
      return name + (tasks.sort.desc ? ' ↓' : '');
    });
    function sortBy(by) { setSort(by); if (!by) open.value = ''; }
    const usedFields = computed(() => Object.keys(f.value.fields || {}));
    const freeFields = computed(() => fieldDefs.value.filter(d => !usedFields.value.includes(d.id)));

    const isOn = (key, v, id) => (key === 'fields' ? (f.value.fields[id] || []) : f.value[key]).includes(v);
    function toggle(key, v, id) {
      const list = key === 'fields' ? (f.value.fields[id] = f.value.fields[id] || []) : f.value[key];
      const i = list.indexOf(v);
      if (i >= 0) list.splice(i, 1); else list.push(v);
      saveFilter();
    }
    function addField(id) { f.value.fields[id] = []; open.value = 'f:' + id; saveFilter(); }
    function removeField(id) { delete f.value.fields[id]; open.value = ''; saveFilter(); }
    const chosen = (key, opts, id) => {
      const vals = key === 'fields' ? (f.value.fields[id] || []) : f.value[key];
      return vals.map(v => (opts.find(o => o.v === v) || { label: v }).label).join(', ');
    };
    const personAll = computed(() => [personMe.value, ...persons.value, personNone.value].filter(Boolean));
    const on = computed(() => active(f.value));
    // Iteration (lib/hierarchy.js): releases › sprints of the project; „aktuell“ is the sprint of today
    const releases = computed(() => (tasks.data?.iterations?.releases || []));
    const current = computed(() => tasks.data?.current || '');
    const iterCount = v => (v ? count({ iteration: v === 'aktuell' ? (current.value || '#keiner') : v }) : all.value.length);
    function pickIteration(v) { f.value.iteration = v; saveFilter(); }
    function flip(name) { open.value = open.value === name ? '' : name; }

    function outside(e) { if (open.value && !e.target.closest?.('.tflt-dd')) open.value = ''; }
    function esc(e) { if (e.key === 'Escape' && open.value) open.value = ''; }
    onMounted(() => { document.addEventListener('click', outside); document.addEventListener('keydown', esc); });
    onBeforeUnmount(() => { document.removeEventListener('click', outside); document.removeEventListener('keydown', esc); });

    return { releases, current, iterCount, pickIteration, t, f, open, flip, persons, personMe, personNone, personAll, kindOpts, fieldDefs, fieldDef, fieldOpts, usedFields, freeFields, isOn, toggle, tasks, sortFields, sortHint, sortLabel, sortBy, addField, removeField, chosen, on, saveFilter, clearFilter };
  },
  template: `
  <div class="tv-filters">
    <label class="search"><Icon name="search" /><input id="tflt-q" v-model="f.q" type="search" :placeholder="t('tflt.search')" :aria-label="t('tflt.search')" autocomplete="off" @input="saveFilter"></label>

    <span class="tflt-dd">
      <button class="tflt-btn dd" :class="{ on: f.person.length }" type="button" aria-haspopup="menu" :aria-expanded="String(open === 'person')" @click="flip('person')">
        <span>{{ t('tflt.person') }}<template v-if="f.person.length">: <b>{{ chosen('person', personAll) }}</b></template></span></button>
      <div v-if="open === 'person'" class="tflt-pop" role="menu">
        <button v-if="personMe" class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(isOn('person', 'ich'))" @click="toggle('person', 'ich')"><span class="cbx"></span>{{ personMe.label }}<em>{{ personMe.n }}</em></button>
        <div v-if="personMe && persons.length" class="tflt-sep"></div>
        <button v-for="o in persons" :key="o.v" class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(isOn('person', o.v))" @click="toggle('person', o.v)"><span class="cbx"></span>{{ o.label }}<em>{{ o.n }}</em></button>
        <div class="tflt-sep"></div>
        <button class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(isOn('person', '-'))" @click="toggle('person', '-')"><span class="cbx"></span>{{ personNone.label }}<em>{{ personNone.n }}</em></button>
        <small class="h">{{ t('tflt.from') }}</small>
      </div>
    </span>

    <span v-if="kindOpts.length > 1 || f.kind.length" class="tflt-dd">
      <button class="tflt-btn dd" :class="{ on: f.kind.length }" type="button" aria-haspopup="menu" :aria-expanded="String(open === 'kind')" @click="flip('kind')">
        <span>{{ t('tflt.kind') }}<template v-if="f.kind.length">: <b>{{ chosen('kind', kindOpts) }}</b></template></span></button>
      <div v-if="open === 'kind'" class="tflt-pop" role="menu">
        <button v-for="o in kindOpts" :key="o.v" class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(isOn('kind', o.v))" @click="toggle('kind', o.v)"><span class="cbx"></span>{{ o.label }}<em>{{ o.n }}</em></button>
      </div>
    </span>

    <IterationPick v-if="releases.length || f.iteration" :releases="releases" :current="current" :value="f.iteration || ''" :count="iterCount" @pick="pickIteration" />

    <span v-for="id in usedFields" :key="id" class="tflt-dd">
      <button class="tflt-btn dd" :class="{ on: (f.fields[id] || []).length }" type="button" aria-haspopup="menu" :aria-expanded="String(open === 'f:' + id)" @click="flip('f:' + id)">
        <span>{{ id }}<template v-if="(f.fields[id] || []).length">: <b>{{ chosen('fields', fieldOpts(id), id) }}</b></template></span></button>
      <div v-if="open === 'f:' + id" class="tflt-pop" role="menu">
        <button v-for="o in fieldOpts(id)" :key="o.v" class="tflt-opt" type="button" role="menuitemcheckbox" :aria-checked="String(isOn('fields', o.v, id))" @click="toggle('fields', o.v, id)"><span class="cbx"></span>{{ o.label }}<em>{{ o.n }}</em></button>
        <div class="tflt-sep"></div>
        <button class="tflt-opt" type="button" role="menuitem" @click="removeField(id)">{{ t('tflt.remove') }}</button>
      </div>
    </span>

    <span v-if="freeFields.length" class="tflt-dd">
      <button class="tflt-btn" type="button" aria-haspopup="menu" :aria-expanded="String(open === 'add')" @click="flip('add')">{{ t('tflt.add') }}</button>
      <div v-if="open === 'add'" class="tflt-pop" role="menu">
        <small class="h">{{ t('tflt.fields') }}</small>
        <button v-for="d in freeFields" :key="d.id" class="tflt-opt" type="button" role="menuitem" @click="addField(d.id)">{{ d.id }}<em>{{ t('ftype.' + d.type) }}</em></button>
      </div>
    </span>

    <span class="tflt-dd tflt-sort">
      <button class="tflt-btn dd" :class="{ on: tasks.sort.by }" type="button" aria-haspopup="menu" :aria-expanded="String(open === 'sort')" @click="flip('sort')">
        <span>{{ t('tflt.sort') }}<template v-if="sortLabel">: <b>{{ sortLabel }}</b></template></span></button>
      <div v-if="open === 'sort'" class="tflt-pop" role="menu">
        <button class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(!tasks.sort.by)" @click="sortBy('')"><span class="cbx"></span>{{ t('tflt.sort.folder') }}</button>
        <button class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(tasks.sort.by === 'new')" @click="sortBy('new')"><span class="cbx"></span>{{ t('tflt.sort.new') }}</button>
        <button class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(tasks.sort.by === 'title')" @click="sortBy('title')"><span class="cbx"></span>{{ t('tflt.sort.title') }}</button>
        <template v-if="sortFields.length">
          <div class="tflt-sep"></div>
          <small class="h">{{ t('tflt.fields') }}</small>
          <button v-for="d in sortFields" :key="d.id" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(tasks.sort.by === 'f:' + d.id)" @click="sortBy('f:' + d.id)"><span class="cbx"></span>{{ d.id }}<em>{{ sortHint(d) }}</em></button>
        </template>
        <small class="h">{{ t('tflt.sort.again') }}</small>
      </div>
    </span>

    <span v-if="on" class="tflt-count" role="status">{{ t('tflt.of', { n: shown, m: total }) }}</span>
    <button v-if="on" class="link" type="button" @click="clearFilter">{{ t('tflt.clear') }}</button>
    <slot></slot>
  </div>`,
};
