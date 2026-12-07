import { ref } from 'vue';
import { t } from '../core/i18n.js';
import { useLayer } from '../core/layers.js';
import { Icon } from './Icon.js';

/**
 * SearchBar — search and add of a list (design standard C): label.search with the magnifier, then the
 * „+“ (.ag-add, 34px) with the tooltip „Neues X anlegen“. One „+“ per list; it may open a small menu
 * (Assets: Datei · Link · Ablage), which closes with Esc and a click beside it (core/layers.js).
 *
 *   <SearchBar v-model="st.q" :placeholder="t('rl.search')" :add="t('rl.add')" @add="newOne" />
 *   <SearchBar v-model="st.q" :placeholder="…" :add="…" :menu="[{ id: 'file', label: t('x.file') }, …]" @pick="addFrom" />
 *
 *   add   the tooltip and accessible name of „+“ (no add → no „+“)
 *   menu  entries { id, label }: „+“ opens them, event pick(id) instead of add
 * Events: update:modelValue, add, pick. Slot: default (more controls between search and „+“, e.g. a filter).
 */
export default {
  components: { Icon },
  props: {
    modelValue: { type: String, default: '' },
    placeholder: { type: String, default: '' },
    add: { type: String, default: '' },
    menu: { type: Array, default: null },
    // a place for the guides and the recording of the docs (data-anleitung, docs/bildschirme.md)
    anleitung: { type: String, default: '' },
  },
  emits: ['update:modelValue', 'add', 'pick'],
  setup(props, { emit }) {
    const open = ref(false), pop = ref(null), plus = ref(null);
    useLayer(open, () => { open.value = false; }, { el: pop, keep: [plus], outside: true });
    function onAdd() {
      if (props.menu && props.menu.length) open.value = !open.value;
      else emit('add');
    }
    function pick(id) { open.value = false; emit('pick', id); }
    return { t, open, pop, plus, onAdd, pick };
  },
  template: `
  <div class="ag-bar search-bar">
    <label class="search"><Icon name="search" /><input type="search" :value="modelValue" :placeholder="placeholder" :aria-label="placeholder || t('ds.search')" autocomplete="off" @input="$emit('update:modelValue', $event.target.value)"></label>
    <slot />
    <span v-if="add" class="search-add">
      <button ref="plus" type="button" class="ag-add" :data-anleitung="anleitung || null" :title="add" :aria-label="add" :aria-haspopup="menu && menu.length ? 'menu' : null" :aria-expanded="menu && menu.length ? String(open) : null" @click="onAdd">+</button>
      <div v-if="open" ref="pop" class="search-menu" role="menu">
        <button v-for="m in menu" :key="m.id" type="button" role="menuitem" @click="pick(m.id)">{{ m.label }}</button>
      </div>
    </span>
  </div>`,
};
