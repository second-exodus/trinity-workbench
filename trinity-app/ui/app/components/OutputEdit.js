import { reactive } from 'vue';
import { t } from '../core/i18n.js';

/**
 * What a skill makes, to edit (Brain › Skills › Bearbeiten and „Neuer Skill“): per result its
 * name, kind, description, format, weight (Pflicht · sollte · kann), the parts it must have and
 * its place. Parts become a template next to SKILL.md (outputs/<name>.md, engine/lib/skills.js)
 * that the AI fills; at the end of a run Trinity checks the result (engine/lib/results.js).
 * `list` is the parent's reactive array; it is changed in place, `change` says so.
 */
const FORMATS = ['md', 'html', 'diagram', 'image', 'json'];
const WEIGHTS = ['must', 'should', 'may'];
const slug = text => String(text || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export default {
  props: { list: { type: Array, required: true }, skillId: { type: String, default: '' } },
  emits: ['change'],
  setup(props, { emit }) {
    const typed = reactive({});
    const changed = () => emit('change');
    function add() {
      props.list.push({ name: '', kind: 'hist', what: '', location: 'trinity-memory/skill-output/' + (props.skillId || 'skill') + '/YYYY-MM-DD_bericht.md', format: 'md', weight: 'should', template: '', parts: [] });
      changed();
    }
    function remove(i) { props.list.splice(i, 1); changed(); }
    function addPart(o, i) {
      const v = String(typed[i] || '').trim().replace(/^#+\s*/, '');
      if (v && !o.parts.includes(v)) { o.parts.push(v); changed(); }
      typed[i] = '';
    }
    function dropPart(o, j) { o.parts.splice(j, 1); changed(); }
    const tpl = o => o.template || 'outputs/' + (slug(o.name) || 'ergebnis') + '.md';
    return { t, FORMATS, WEIGHTS, typed, add, remove, addPart, dropPart, tpl, changed };
  },
  template: `
    <div class="er-edit">
      <div v-for="(o, i) in list" :key="i" class="q-row er-def">
        <div class="ssk-part-h"><input v-model="o.name" class="inp" :placeholder="t('ssk.new.out.name')" :aria-label="t('ssk.new.out.name')" @input="changed">
          <select v-model="o.kind" class="inp er-sel" :aria-label="t('ssk.new.out.kind')" @change="changed"><option value="hist">{{ t('sk.kind.hist') }}</option><option value="state">{{ t('sk.kind.state') }}</option><option value="file">{{ t('sk.kind.file') }}</option></select>
          <button class="link" type="button" @click="remove(i)">{{ t('tf.k.field.remove') }}</button></div>
        <input v-model="o.what" class="inp" :placeholder="t('sk.outs.what')" :aria-label="t('sk.outs.what')" @input="changed">
        <div class="er-row2">
          <label class="er-lab">{{ t('er.f.format') }}<select v-model="o.format" class="inp" @change="changed"><option v-for="f in FORMATS" :key="f" :value="f">{{ t('er.format.' + f) }}</option></select></label>
          <span class="er-lab">{{ t('er.f.weight') }}<span class="seg" role="group" :aria-label="t('er.f.weight')"><button v-for="w in WEIGHTS" :key="w" type="button" :aria-pressed="String(o.weight === w)" @click="o.weight = w; changed()">{{ t('er.weight.' + w) }}</button></span></span>
        </div>
        <div class="er-lab">{{ t('er.f.parts') }} <small>{{ t('er.f.parts.hint') }}</small>
          <div class="er-parts">
            <span v-for="(p, j) in o.parts" :key="p" class="er-part">{{ p }}<button type="button" :aria-label="t('tf.k.field.remove')" @click="dropPart(o, j)">×</button></span>
            <input v-model="typed[i]" class="inp er-pin" :placeholder="t('er.f.parts.add')" :aria-label="t('er.f.parts.add')" @keydown.enter.prevent="addPart(o, i)">
            <button class="link" type="button" @click="addPart(o, i)">+ {{ t('er.f.parts.go') }}</button>
          </div>
          <small v-if="o.parts.length" class="hintline">{{ t('er.f.template') }} <code class="mono">{{ tpl(o) }}</code></small>
        </div>
        <input v-model="o.location" class="inp mono" :aria-label="t('ssk.new.out.where')" @input="changed">
      </div>
      <button class="item add" type="button" @click="add">+ {{ t('ssk.new.out.add') }}</button>
    </div>`,
};
