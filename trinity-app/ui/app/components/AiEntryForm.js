import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';

/**
 * A new AI as an entry (T-C3RC step 1; design entwicklung/design/ki-sync.html „Eine KI hinzufügen“; engine/lib/ai-systems.js):
 * ① name (from a template or one's own), ② per puzzle type where it lies in the brain (the source, the same for every
 * AI), ③ where this AI reads it (path with {name}, form, project or this machine; „kennt die KI nicht“ = into its
 * instruction file), ④ the files that would come of it. „Speichern und abgleichen“ writes trinity-brain/ai/<id>/KI.md,
 * switches the AI on and places its skills and instruction file.
 */
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export default {
  props: { data: { type: Object, required: true }, template: { type: String, default: 'own' } },
  emits: ['saved', 'cancel'],
  setup(props, { emit }) {
    const tp = props.data.templates.find(x => x.id === props.template);
    const rowsOf = src => props.data.types.map(type => {
      const r = (src && src.rows.find(x => x.type === type && x.level === 'projekt')) || (src && src.rows.find(x => x.type === type)) || { where: type === 'anleitung' ? 'AGENTS.md' : '', form: type === 'anleitung' ? 'teil' : 'anleitung', level: 'projekt' };
      return { type, where: r.where || '', form: r.form, level: r.level || 'projekt', knows: !!r.where || r.form !== 'anleitung' };
    });
    const st = reactive({ name: tp ? tp.name : '', id: tp ? tp.id : '', rows: rowsOf(tp), busy: false, err: '' });
    const id = computed(() => (props.template !== 'own' ? props.template : slug(st.name)));
    const taken = computed(() => props.data.entries.some(e => e.id === id.value));
    const formsOf = type => props.data.forms[type].filter(f => f !== 'anleitung');
    function setKnows(r, on) {
      r.knows = on;
      if (on) { r.form = formsOf(r.type)[0]; r.where = r.where || ''; }
      else { r.form = 'anleitung'; r.where = ''; }
    }
    // ④ what would come of it: the first names of each type, each with its source in the brain
    const preview = computed(() => {
      const out = [];
      for (const r of st.rows) {
        if (!r.knows || !r.where) continue;
        const names = (props.data.samples[r.type] || []).slice(0, 2);
        const src = props.data.brain[r.type] || '';
        if (r.type === 'anleitung') { out.push({ to: r.where, from: t('aie.guide.src') }); continue; }
        if (!names.length) continue;
        for (const n of names) out.push({ to: r.where.includes('{name}') ? r.where.replace('{name}', n) : r.where + '/' + n + (r.form === 'ordner' ? '/SKILL.md' : r.form === 'prompt' ? '.prompt.md' : '.md'), from: src.replace('{name}', n) });
      }
      return out;
    });
    const more = computed(() => st.rows.filter(r => r.knows && r.where).reduce((n, r) => n + Math.max(0, (props.data.samples[r.type] || []).length - 2), 0));
    const errors = computed(() => (!st.name.trim() ? [t('aie.err.name')] : !id.value ? [t('aie.err.id')] : taken.value ? [t('aie.err.taken')] : st.rows.some(r => r.knows && !r.where.trim()) ? [t('aie.err.where')] : []));
    async function save() {
      if (errors.value.length || st.busy) return;
      st.busy = true; st.err = '';
      const entry = { name: st.name.trim(), short: tp ? tp.short : st.name.trim().slice(0, 2).toUpperCase(), color: tp ? tp.color : '#6e7681',
        rows: st.rows.map(r => ({ type: r.type, where: r.knows ? r.where.trim() : '', form: r.knows ? r.form : 'anleitung', level: r.knows ? r.level : '' })) };
      // a template may know a second place on this machine (skills): keep it
      if (tp) for (const x of tp.rows.filter(x => x.level === 'rechner' && x.type === 'skills')) if (entry.rows.some(r => r.type === 'skills' && r.where)) entry.rows.push({ ...x });
      try {
        const r = await api.aiSystemSave(id.value, entry);
        if (!r.ok) st.err = t('aie.err.' + (['frontmatter', 'name', 'type', 'form', 'level', 'where', 'outside', 'id'].includes(r.error) ? r.error : 'other'), { value: r.value || '' });
        else emit('saved', { name: entry.name, id: id.value });
      } catch (e) { st.err = e.message; }
      st.busy = false;
    }
    return { t, st, id, taken, formsOf, setKnows, preview, more, errors, save, tp };
  },
  template: `
  <div class="aie">
    <div class="aie-top"><span class="aie-n">1</span>
      <label class="aie-name"><span>{{ t('aie.name') }}</span><input v-model="st.name" class="inp" :readonly="template !== 'own'" maxlength="60" :placeholder="t('aie.name.ph')"></label>
      <small class="hintline">{{ tp ? t('aie.from', { name: tp.name }) : t('aie.own.hint') }} · <code>trinity-brain/ai/{{ id || '…' }}/KI.md</code></small>
    </div>
    <div class="aie-map"><table>
      <thead><tr><th>{{ t('aie.type') }}</th><th><span class="aie-n">2</span>{{ t('aie.brain') }}</th><th></th><th><span class="aie-n">3</span>{{ t('aie.at', { name: st.name || '…' }) }}</th><th>{{ t('aie.form') }}</th><th>{{ t('aie.level') }}</th></tr></thead>
      <tbody><tr v-for="r in st.rows" :key="r.type" :class="{ no: !r.knows }">
        <td><b>{{ t('aie.t.' + r.type) }}</b></td>
        <td><code>{{ data.brain[r.type] || t('aie.guide.src') }}</code></td>
        <td class="aie-arr" aria-hidden="true">→</td>
        <td><input v-if="r.knows" v-model="r.where" class="inp mono" spellcheck="false" :aria-label="t('aie.at', { name: st.name }) + ': ' + t('aie.t.' + r.type)" :placeholder="r.type === 'skills' ? '.ki/prompts' : '.ki/{name}.md'">
          <span v-else class="hintline">{{ t('aie.knowsnot') }}</span></td>
        <td><select class="inp" :value="r.knows ? r.form : 'anleitung'" :aria-label="t('aie.form')" @change="$event.target.value === 'anleitung' ? setKnows(r, false) : (r.knows ? (r.form = $event.target.value) : (setKnows(r, true), r.form = $event.target.value))">
          <option v-for="f in formsOf(r.type)" :key="f" :value="f">{{ t('aie.f.' + f) }}</option>
          <option v-if="r.type !== 'anleitung'" value="anleitung">{{ t('aie.f.anleitung') }}</option></select></td>
        <td><select v-if="r.knows" v-model="r.level" class="inp" :aria-label="t('aie.level')"><option value="projekt">{{ t('aie.l.projekt') }}</option><option value="rechner">{{ t('aie.l.rechner') }}</option></select><span v-else class="hintline">–</span></td>
      </tr></tbody>
    </table></div>
    <div class="aie-pv"><b><span class="aie-n">4</span>{{ t('aie.preview') }}</b>
      <span v-for="p in preview" :key="p.to"><code>{{ p.to }}</code> <small>← {{ p.from }}</small></span>
      <small v-if="more">{{ t('aie.more', { n: more }) }}</small>
      <small v-if="!preview.length">{{ t('aie.preview.none') }}</small>
    </div>
    <p v-if="errors.length" class="hintline">{{ errors[0] }}</p>
    <p v-if="st.err" class="err" role="alert">{{ st.err }}</p>
    <div class="row aie-acts"><span class="sp"></span><button class="btn" type="button" @click="$emit('cancel')">{{ t('aie.cancel') }}</button>
      <button class="btn primary" type="button" :disabled="!!errors.length || st.busy" @click="save">{{ t('aie.save') }}</button></div>
  </div>`,
};
