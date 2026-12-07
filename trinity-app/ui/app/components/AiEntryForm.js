import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import OwnAreas from './OwnAreas.js';

/**
 * A new AI as an entry (T-C3RC, T-JW39; engine/lib/ai-systems.js): its name, per puzzle type where it reads it and in
 * which form („kennt die KI nicht“ = into its instruction file), and own areas that are compared as well. „Speichern und
 * abgleichen“ writes trinity-brain/ai/<id>/KI.md, switches the AI on and places its skills and instruction file.
 */
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export default {
  components: { OwnAreas },
  props: { data: { type: Object, required: true }, template: { type: String, default: 'own' } },
  emits: ['saved', 'cancel'],
  setup(props, { emit }) {
    const tp = props.data.templates.find(x => x.id === props.template);
    const rowsOf = src => props.data.types.map(type => {
      const r = (src && src.rows.find(x => x.type === type && x.level === 'projekt')) || (src && src.rows.find(x => x.type === type)) || { where: type === 'anleitung' ? 'AGENTS.md' : '', form: type === 'anleitung' ? 'teil' : 'anleitung', level: 'projekt' };
      return { type, where: r.where || '', form: r.form, level: r.level || 'projekt', knows: !!r.where || r.form !== 'anleitung' };
    });
    const st = reactive({ name: tp ? tp.name : '', id: tp ? tp.id : '', rows: rowsOf(tp), areas: [], busy: false, err: '' });
    const id = computed(() => (props.template !== 'own' ? props.template : slug(st.name)));
    const taken = computed(() => props.data.entries.some(e => e.id === id.value));
    const formsOf = type => props.data.forms[type].filter(f => f !== 'anleitung');
    function setKnows(r, on) {
      r.knows = on;
      if (on) { r.form = formsOf(r.type)[0]; r.where = r.where || ''; }
      else { r.form = 'anleitung'; r.where = ''; }
    }
    const errors = computed(() => (!st.name.trim() ? [t('aie.err.name')] : !id.value ? [t('aie.err.id')] : taken.value ? [t('aie.err.taken')] : st.rows.some(r => r.knows && !r.where.trim()) ? [t('aie.err.where')] : []));
    async function save() {
      if (errors.value.length || st.busy) return;
      st.busy = true; st.err = '';
      const entry = { name: st.name.trim(), short: tp ? tp.short : st.name.trim().slice(0, 2).toUpperCase(), color: tp ? tp.color : '#6e7681',
        rows: st.rows.map(r => ({ type: r.type, where: r.knows ? r.where.trim() : '', form: r.knows ? r.form : 'anleitung', level: !r.knows ? '' : r.where.trim().startsWith('~') ? 'rechner' : 'projekt' })) };
      // a template may know a second place on this machine (skills): keep it
      if (tp) for (const x of tp.rows.filter(x => x.level === 'rechner' && x.type === 'skills')) if (entry.rows.some(r => r.type === 'skills' && r.where)) entry.rows.push({ ...x });
      entry.rows.push(...st.areas.map(a => ({ type: 'eigen', name: a.name, where: a.where })));
      try {
        const r = await api.aiSystemSave(id.value, entry);
        if (!r.ok) st.err = t('aie.err.' + (['frontmatter', 'name', 'type', 'form', 'level', 'where', 'outside', 'id', 'area.name', 'area.where', 'area.twice'].includes(r.error) ? r.error : 'other'), { value: r.value || '' });
        else emit('saved', { name: entry.name, id: id.value });
      } catch (e) { st.err = e.message; }
      st.busy = false;
    }
    const setForm = (r, f) => { if (f === 'anleitung') setKnows(r, false); else { if (!r.knows) setKnows(r, true); r.form = f; } };
    return { t, st, formsOf, setForm, errors, save };
  },
  template: `
  <div class="aie">
    <div class="q-row"><span class="q-l">{{ t('aie.name') }}</span><input v-model="st.name" class="inp" :readonly="template !== 'own'" maxlength="60" :aria-label="t('aie.name')" :placeholder="t('aie.name.ph')"></div>
    <div v-for="r in st.rows" :key="r.type" class="q-row aie-row"><span class="q-l">{{ t('aie.t.' + r.type) }}</span>
      <input v-if="r.knows" v-model="r.where" class="inp mono" spellcheck="false" :aria-label="t('aie.area.where') + ': ' + t('aie.t.' + r.type)" :placeholder="r.type === 'skills' ? '.ki/prompts' : '.ki/{name}.md'">
      <select class="inp" :value="r.knows ? r.form : 'anleitung'" :aria-label="t('aie.form') + ': ' + t('aie.t.' + r.type)" @change="setForm(r, $event.target.value)">
        <option v-for="f in formsOf(r.type)" :key="f" :value="f">{{ t('aie.f.' + f) }}</option>
        <option v-if="r.type !== 'anleitung'" value="anleitung">{{ t('aie.f.anleitung') }}</option></select></div>
    <OwnAreas :areas="st.areas" />
    <p v-if="st.err" class="err aie-msg" role="alert">{{ st.err }}</p>
    <div class="aie-foot"><small class="hintline">{{ errors[0] || '' }}</small><span class="sp"></span><button class="btn" type="button" @click="$emit('cancel')">{{ t('aie.cancel') }}</button>
      <button class="btn primary" type="button" :disabled="!!errors.length || st.busy" @click="save">{{ t('aie.save') }}</button></div>
  </div>`,
};
