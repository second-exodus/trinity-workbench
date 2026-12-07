import { reactive, computed } from 'vue';

/**
 * What the pickers (ModulePick, HookPick, DocPick, ConventionPick) have in common: a search over the
 * options and a tick that adds or takes away one value of `modelValue`.
 *
 *   const { st, shown, toggle } = usePick(props, emit, o => o.name + ' ' + o.description);
 *   const { st, shown, toggle } = usePick(props, emit, o => o.name, () => usable.value);   // only some options
 *
 *   text    what a search looks in, for one option
 *   from    the options to search (default: props.options)
 */
export function usePick(props, emit, text, from = () => props.options) {
  const st = reactive({ q: '' });
  const shown = computed(() => {
    const q = st.q.trim().toLowerCase();
    return q ? from().filter(o => text(o).toLowerCase().includes(q)) : from();
  });
  function toggle(v) {
    const l = props.modelValue;
    emit('update:modelValue', l.includes(v) ? l.filter(x => x !== v) : [...l, v]);
  }
  return { st, shown, toggle };
}
