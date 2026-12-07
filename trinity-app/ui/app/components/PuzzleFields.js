import { reactive } from 'vue';
import { t } from '../core/i18n.js';

/**
 * The rows of a form, built from the same description the AI gets (trinity_explain, engine/lib/puzzles.js):
 * description.form says which boxes there are and which fields go in each, description.fields per field
 * its kind, the UI's own label key (ui) and an example shown in the empty field (ph).
 * Only the pieces app.css already has — a box (locks), a row (q-row), an input, chips, parts — so a form looks as it did before.
 *
 *   puzzle       the puzzle's id (for the ids of the inputs)
 *   description  what /api/puzzles/explain returned
 *   model        the values, changed in place
 *   title        the heading of the first box when the description gives it none (a box with a heading folds)
 * Event: change — something was typed or picked.
 *
 * Kinds: text (one line), section (several lines), choice (up to three values a toggle, more a list),
 * tags (chips), parts (a heading and a text each, "+ Teil"), switch (on or off, a checkbox; ph is the line next to it),
 * lines (a list, one value per line). A field's note (a UI key) is a line of help below it.
 */
export default {
  props: {
    puzzle: { type: String, required: true },
    description: { type: Object, required: true },
    model: { type: Object, required: true },
    title: { type: String, default: '' },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const st = reactive({ tag: {} });
    const field = id => (props.description.fields || {})[id] || {};
    const label = id => (field(id).ui ? t(field(id).ui) : id);
    const hint = id => (field(id).ph ? t(field(id).ph) : '');   // grey example text in an empty field
    const changed = () => emit('change');
    const id = f => 'pf-' + props.puzzle + '-' + f;
    function addTag(f) {
      const v = String(st.tag[f] || '').trim();
      if (!v) return;
      props.model[f] = [...new Set([...(props.model[f] || []), v])];
      st.tag[f] = '';
      changed();
    }
    function dropTag(f, i) { props.model[f].splice(i, 1); changed(); }
    function addPart(f) { props.model[f] = [...(props.model[f] || []), { title: '', text: '' }]; changed(); }
    function dropPart(f, i) { props.model[f].splice(i, 1); changed(); }
    function pick(f, v) { props.model[f] = v; changed(); }
    function flip(f) { props.model[f] = !props.model[f]; changed(); }
    const linesOf = f => (Array.isArray(props.model[f]) ? props.model[f] : []).join('\n');
    function setLines(f, text) { props.model[f] = String(text).split('\n').map(x => x.trim()).filter(Boolean); changed(); }
    const note = f => (field(f).note ? t(field(f).note) : '');
    return { t, st, field, label, hint, note, id, changed, addTag, dropTag, addPart, dropPart, pick, flip, linesOf, setLines };
  },
  template: `
  <div v-for="(box, b) in (description.form || [])" :key="b" class="locks" @input="changed">
    <h4 v-if="box.box || (b === 0 && title)">{{ box.box ? t(box.box) : title }}</h4>
    <template v-for="f in box.fields" :key="f">
      <div v-if="field(f).kind === 'text'" class="q-row"><span class="q-l">{{ label(f) }}</span><input :id="id(f)" v-model="model[f]" class="inp" autocomplete="off" :placeholder="hint(f)"></div>
      <div v-else-if="field(f).kind === 'section'" class="q-row"><span class="q-l">{{ label(f) }}</span><textarea :id="id(f)" v-model="model[f]" class="ag-body" rows="4" spellcheck="false" :placeholder="hint(f)"></textarea></div>
      <div v-else-if="field(f).kind === 'choice'" class="q-row"><span class="q-l">{{ label(f) }}</span>
        <span v-if="(field(f).values || []).length <= 3" class="seg" role="radiogroup" :aria-label="label(f)"><button v-for="v in field(f).values" :key="v" type="button" role="radio" :aria-checked="String(model[f] === v)" @click="pick(f, v)">{{ v }}</button></span>
        <select v-else :id="id(f)" class="inp" :value="model[f]" @change="pick(f, $event.target.value)"><option v-for="v in field(f).values" :key="v" :value="v">{{ v }}</option></select></div>
      <div v-else-if="field(f).kind === 'tags'" class="q-row"><span class="q-l">{{ label(f) }}</span>
        <span class="ag-chips"><span v-for="(g, i) in (model[f] || [])" :key="g" class="ag-tag ssk-chip">{{ g }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="dropTag(f, i)">✕</button></span><input :id="id(f)" v-model="st.tag[f]" class="rl-tagin" autocomplete="off" :placeholder="t('cv.f.tags.add')" @keydown.enter.prevent="addTag(f)"></span></div>
      <div v-else-if="field(f).kind === 'switch'" class="q-row"><span class="q-l">{{ label(f) }}</span>
        <label class="ag-check"><button :id="id(f)" class="cb" type="button" role="checkbox" :aria-checked="String(!!model[f])" :aria-label="label(f)" @click="flip(f)"></button><span><small>{{ hint(f) }}</small></span></label>
        <small v-if="note(f)" class="hintline">{{ note(f) }}</small></div>
      <div v-else-if="field(f).kind === 'lines'" class="q-row"><span class="q-l">{{ label(f) }}</span>
        <textarea :id="id(f)" :value="linesOf(f)" class="ag-body" rows="3" spellcheck="false" :placeholder="hint(f)" @change="setLines(f, $event.target.value)"></textarea>
        <small v-if="note(f)" class="hintline">{{ note(f) }}</small></div>
      <div v-else-if="field(f).kind === 'parts'" class="q-row cv-parts">
        <div v-for="(p, i) in (model[f] || [])" :key="i" class="cv-part">
          <div class="cv-part-h">
            <input :id="id(f) + '-t' + i" v-model="p.title" class="ag-search" :placeholder="t('cv.part.title')" :aria-label="t('cv.part.title')" autocomplete="off">
            <button type="button" class="link" :aria-label="t('cv.part.drop')" :title="t('cv.part.drop')" @click="dropPart(f, i)">✕</button>
          </div>
          <textarea :id="id(f) + '-x' + i" v-model="p.text" class="ag-body" rows="4" spellcheck="false" :placeholder="t('cv.part.text')" :aria-label="t('cv.part.text')"></textarea>
        </div>
        <button type="button" class="link rl-addrule" @click="addPart(f)">{{ t('cv.part.add') }}</button>
      </div>
    </template>
  </div>`,
};
