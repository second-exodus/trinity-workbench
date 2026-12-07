import { computed } from 'vue';
import { t } from '../core/i18n.js';

/**
 * One field of a task in its type (Einstellungen › Aufgaben › Typ › Felder): a tick, chips for a choice, boxes
 * for several, a calendar, a number, lines of text, a link, a person with names from git. Emits "set" with the
 * value as it is written into the task's front matter (true/false, 2026-10-30, "UI, Doku").
 */
export default {
  props: { field: { type: Object, required: true }, value: { type: String, default: '' }, people: { type: Array, default: () => [] }, busy: { type: Boolean, default: false } },
  emits: ['set'],
  setup(props, { emit }) {
    const type = computed(() => props.field.type || 'text');
    const on = computed(() => /^(true|1|yes|ja)$/i.test(props.value));
    const picked = computed(() => props.value.split(',').map(s => s.trim()).filter(Boolean));
    const listId = computed(() => 'tf-people-' + props.field.id);
    function toggle(v) { const p = picked.value; emit('set', (p.includes(v) ? p.filter(x => x !== v) : [...p, v]).join(', ')); }
    // a value the list does not have (written by hand or by an older type) stays visible
    const choices = computed(() => [...(props.field.values || []), ...(props.value && type.value === 'choice' && !(props.field.values || []).includes(props.value) ? [props.value] : [])]);
    const set = v => { if (v !== props.value) emit('set', v); };
    return { t, type, on, picked, listId, toggle, choices, set };
  },
  template: `
  <button v-if="type === 'check'" class="cb" type="button" role="checkbox" :aria-checked="String(on)" :aria-label="field.id" :disabled="busy" @click="set(on ? 'false' : 'true')"></button>
  <span v-else-if="type === 'choice'" class="tfc" role="radiogroup" :aria-label="field.id">
    <button v-for="v in choices" :key="v" class="chip" type="button" role="radio" :aria-checked="String(value === v)" :disabled="busy" @click="set(value === v ? '' : v)">{{ v }}</button>
    <small v-if="!choices.length" class="hintline">{{ t('tf.k.values.none') }}</small>
  </span>
  <span v-else-if="type === 'multi'" class="tfm" role="group" :aria-label="field.id">
    <label v-for="v in field.values || []" :key="v"><button class="cb" type="button" role="checkbox" :aria-checked="String(picked.includes(v))" :disabled="busy" @click="toggle(v)"></button>{{ v }}</label>
    <small v-if="!(field.values || []).length" class="hintline">{{ t('tf.k.values.none') }}</small>
  </span>
  <input v-else-if="type === 'date'" class="inp" type="date" :value="value" :aria-label="field.id" :disabled="busy" @change="set($event.target.value)">
  <input v-else-if="type === 'number'" class="inp" type="number" step="any" :value="value" :aria-label="field.id" :disabled="busy" @change="set($event.target.value)">
  <textarea v-else-if="type === 'longtext'" class="inp" rows="3" :value="value" :aria-label="field.id" :disabled="busy" @change="set($event.target.value.replace(/\\s*\\n\\s*/g, ' '))"></textarea>
  <span v-else-if="type === 'link'" class="tfl"><input class="inp" type="url" :value="value" placeholder="https://…" :aria-label="field.id" :disabled="busy" @change="set($event.target.value)"><a v-if="/^https?:\\/\\//.test(value)" :href="value" target="_blank" rel="noopener">{{ t('tf.k.open') }}</a></span>
  <template v-else-if="type === 'person'"><input class="inp" :value="value" :list="listId" :aria-label="field.id" :disabled="busy" @change="set($event.target.value)"><datalist :id="listId"><option v-for="p in people" :key="p" :value="p"></option></datalist></template>
  <input v-else class="inp" :value="value" :aria-label="field.id" :disabled="busy" @change="set($event.target.value)">`,
};
