import { reactive } from 'vue';
import { t } from '../core/i18n.js';

/**
 * The fields of a document made of fields (a module's MODULE.md, the project description), in
 * the groups of its template — each group a box that folds. Reading: name and value per row,
 * empty fields as one line "Noch leer: …". Editing: an input per field, and below "+ eigenes
 * Feld" for a field only this document has.
 *
 *   groups   [{ key, name, fields, local }] — the template's groups, then the own fields
 *   data     { values, local, notes } — changed in place; notes: the text around a list field's table (field-doc.js)
 *   open     { [key]: bool } — which boxes are open (the page can open or close all)
 *   modules  the modules to pick for a "modules" field ({ id, label }); selfId is left out
 * Events: start-edit (key), add-choice (field, local), open-module (id).
 */

const KINDS = ['text', 'section', 'choice', 'list', 'paths', 'modules', 'file'];
const has = v => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '');
const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';

export default {
  props: {
    groups: { type: Array, required: true },
    data: { type: Object, required: true },
    editing: Boolean,
    open: { type: Object, required: true },
    tplName: { type: String, default: '' },
    modules: { type: Array, default: () => [] },
    selfId: { type: String, default: '' },
    doc: Boolean,   // a project document: a few texts say "Dokument" instead of "Modul"
    code: { type: Object, default: () => ({}) },   // a module's path fields: { field id: { found: [{ rel, sentence, missing }], more } } (modules.one)
    req: { type: Object, default: () => ({}) },    // requirements: { field id: { n, done, part } } (modules.one, lib/req-state.js)
  },
  // all-files: „Alle zeigen“ under a path field whose files were cut off (the page asks for every one)
  emits: ['start-edit', 'add-choice', 'open-module', 'all-files'],
  setup(props, { emit }) {
    const st = reactive({ addv: {}, mq: {}, local: null });
    const tk = k => (props.doc ? k.replace(/^md./, 'pd.') : k);
    const v = () => props.data.values;
    const filled = f => has(v()[f.id]);
    const openDefault = (g, gi) => gi < 2 || !!g.local;
    const isOpen = (g, gi) => (g.key in props.open ? props.open[g.key] : openDefault(g, gi));
    function fold(g, gi) { props.open[g.key] = !isOpen(g, gi); }

    const modName = id => (props.modules.find(m => m.id === id) || { label: id }).label;
    const pathsText = f => (Array.isArray(v()[f.id]) ? v()[f.id].join('\n') : String(v()[f.id] || ''));
    function setPaths(f, text) { v()[f.id] = text.split('\n').map(s => s.trim()).filter(Boolean); }
    const rows = f => (Array.isArray(v()[f.id]) ? v()[f.id] : []);
    function addRow(f) { v()[f.id] = [...rows(f), f.columns.map(() => '')]; }
    const readList = f => rows(f).filter(r => Array.isArray(r) && r.some(c => String(c || '').trim()));
    // the text above and below a list field's table ("Quelle: …" under it): shown, the part below can be written here
    const noteOf = f => ((props.data.notes || {})[f.id]) || {};
    const noteText = f => [noteOf(f).above, noteOf(f).below].filter(Boolean).join('\n\n');
    function setNote(f, text) {
      if (!props.data.notes) props.data.notes = {};
      const n = { ...noteOf(f) };
      if (text.trim()) n.below = text; else delete n.below;
      if (Object.keys(n).length) props.data.notes[f.id] = n; else delete props.data.notes[f.id];
    }
    function pickMod(f, id) { const l = rows(f); v()[f.id] = l.includes(id) ? l.filter(x => x !== id) : [...l, id]; st.mq[f.id] = ''; }
    const modsFor = f => { const q = String(st.mq[f.id] || '').trim().toLowerCase(); return q ? props.modules.filter(m => m.id !== props.selfId && m.label.toLowerCase().includes(q)).slice(0, 8) : []; };
    function addChoice(f, local) {
      const val = String(st.addv[f.id] || '').trim();
      if (!val) return;
      st.addv[f.id] = '';
      emit('add-choice', f, local, val);
    }
    // where an own field stands in the text: after which field (field-doc.js › ordered), else at the end
    const afterOptions = f => props.groups.flatMap(g => g.fields).filter(x => x.id !== f.id);
    function setAfter(f, id) { if (id) f.after = id; else delete f.after; }
    // a field only this document has
    function newLocal() { st.local = { name: '', kind: 'section' }; props.open.local = true; }
    function addLocal() {
      const name = st.local.name.trim(); if (!name) return;
      const taken = new Set(props.groups.flatMap(g => g.fields.map(f => f.id)));
      let id = slug(name), n = 2; while (taken.has(id) || ['name', 'description', 'template', 'local', 'rules', 'docs', 'conventions'].includes(id)) id = slug(name) + '-' + n++;
      const f = { id, name, kind: st.local.kind };
      if (f.kind === 'choice') f.values = []; if (f.kind === 'list') f.columns = [t('mdt.col.first')]; if (f.kind === 'file') f.file = 'note.md';
      props.data.local.push(f); st.local = null;
    }
    return { t, tk, st, KINDS, filled, isOpen, fold, modName, pathsText, setPaths, rows, addRow, readList, noteOf, noteText, setNote, afterOptions, setAfter, pickMod, modsFor, addChoice, newLocal, addLocal };
  },
  template: `
  <div v-for="(g, gi) in groups" :key="g.key" class="locks">
    <h4><button class="foldh" type="button" :aria-expanded="String(isOpen(g, gi))" @click="fold(g, gi)">{{ g.name }}</button><span>{{ t('md.filled', { n: g.fields.filter(filled).length, of: g.fields.length }) }}</span></h4>
    <template v-if="isOpen(g, gi)">
      <!-- read -->
      <template v-if="!editing">
        <div v-if="g.fields.some(filled)" class="sk-kv sk-kv-top">
          <template v-for="f in g.fields.filter(filled)" :key="f.id">
            <span>{{ f.name }}</span>
            <div v-if="f.kind === 'list'" class="md-rl"><div v-for="(r, ri) in readList(f)" :key="ri"><b>{{ r[0] }}</b><span v-for="(c, ci) in r.slice(1)" :key="ci" v-show="c">{{ c }}</span></div><small v-if="req[f.id]" class="hintline">{{ t(req[f.id].part ? 'md.req.part' : 'md.req.n', req[f.id]) }}</small><small v-if="noteText(f)" class="hintline md-pre">{{ noteText(f) }}</small></div>
            <div v-else-if="f.kind === 'paths' && code[f.id]" class="md-rl"><div v-for="c in code[f.id].found" :key="c.rel"><code>{{ c.rel }}</code><span v-if="c.sentence">{{ c.sentence }}</span><span v-else class="ag-tag warn" :title="t(c.missing ? 'reg.notFound.why' : 'reg.noHeader.why')">{{ t(c.missing ? 'reg.notFound' : 'reg.noHeader') }}</span></div><span v-if="code[f.id].more">{{ t('cv.where.n', { n: code[f.id].found.filter(c => !c.missing).length + code[f.id].more }) }} · {{ t('reg.andMore', { n: code[f.id].more }) }} · <button class="link" type="button" @click="$emit('all-files')">{{ t('reg.showAll') }}</button></span></div>
            <code v-else-if="f.kind === 'paths'" class="sk-path md-pre">{{ pathsText(f) }}</code>
            <span v-else-if="f.kind === 'modules'"><template v-for="(id, i) in data.values[f.id]" :key="id"><template v-if="i">, </template><button class="link md-inl" type="button" @click="$emit('open-module', id)">{{ modName(id) }}</button></template></span>
            <span v-else-if="f.kind === 'choice'"><span class="srcb md-srcb">{{ data.values[f.id] }}</span></span>
            <span v-else class="md-pre">{{ data.values[f.id] }}</span>
          </template>
        </div>
        <p v-if="g.fields.some(f => !filled(f))" class="hintline md-empty">{{ t('md.empty.fields') }}
          <template v-for="(f, i) in g.fields.filter(x => !filled(x))" :key="f.id"><template v-if="i">, </template><button class="link md-inl" type="button" @click="$emit('start-edit', g.key)">{{ f.name }}</button></template></p>
      </template>
      <!-- edit -->
      <template v-else>
        <div v-for="f in g.fields" :key="f.id" class="q-row">
          <span class="q-l">{{ f.name }}<small v-if="f.hint" class="hintline fg-hint">{{ f.hint }}</small><span v-if="g.local" class="ag-tag acc">{{ t('md.local.tag') }}</span></span>
          <input v-if="f.kind === 'text' || f.kind === 'file'" v-model="data.values[f.id]" class="inp" :class="{ mono: f.kind === 'file' }" :placeholder="f.kind === 'file' ? f.file : ''">
          <textarea v-else-if="f.kind === 'section'" v-model="data.values[f.id]" class="inp" rows="3"></textarea>
          <template v-else-if="f.kind === 'paths'"><textarea class="inp mono" rows="2" :value="pathsText(f)" @input="setPaths(f, $event.target.value)" :placeholder="t('md.paths.ph')"></textarea><small class="hintline">{{ t('md.paths.hint') }}</small></template>
          <template v-else-if="f.kind === 'choice'">
            <div class="ag-chips"><button v-for="x in f.values" :key="x" type="button" class="md-chip" :aria-pressed="String(data.values[f.id] === x)" @click="data.values[f.id] = data.values[f.id] === x ? '' : x">{{ x }}</button>
              <input v-model="st.addv[f.id]" class="inp md-add" :placeholder="t('mdt.value.add')" @keydown.enter.prevent="addChoice(f, g.local)"></div>
            <small v-if="!g.local && tplName" class="hintline">{{ t(tk('md.value.hint'), { tpl: tplName }) }}</small>
          </template>
          <template v-else-if="f.kind === 'list'">
            <div class="md-table"><table>
              <tr><th v-for="c in f.columns" :key="c">{{ c }}</th><th></th></tr>
              <tr v-for="(r, ri) in rows(f)" :key="ri"><td v-for="(c, ci) in f.columns" :key="ci"><input v-model="r[ci]" class="inp" :aria-label="c"></td><td><button class="link" type="button" :aria-label="t('rl.drop')" @click="rows(f).splice(ri, 1)">✕</button></td></tr>
            </table></div>
            <button class="link" type="button" style="justify-self:start" @click="addRow(f)">+ {{ t('md.row.add') }}</button>
            <textarea class="inp" rows="1" :value="noteOf(f).below || ''" :placeholder="t('md.note.ph')" :aria-label="t('md.note')" @input="setNote(f, $event.target.value)"></textarea>
          </template>
          <template v-else-if="f.kind === 'modules'">
            <div class="ag-chips"><span v-for="id in (data.values[f.id] || [])" :key="id" class="ag-tag ssk-chip">{{ modName(id) }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="pickMod(f, id)">✕</button></span></div>
            <input v-model="st.mq[f.id]" class="inp" type="search" :placeholder="t('md.search')" :aria-label="t('md.search')">
            <div v-if="modsFor(f).length" class="ag-checks scroll"><button v-for="m in modsFor(f)" :key="m.id" class="item" type="button" @click="pickMod(f, m.id)">{{ m.label }}</button></div>
          </template>
          <label v-if="g.local" class="md-tpl">{{ t('md.after') }} <select class="inp" :value="f.after || ''" @change="setAfter(f, $event.target.value)"><option value="">{{ t('md.after.end') }}</option><option v-for="o in afterOptions(f)" :key="o.id" :value="o.id">{{ o.name }}</option></select></label>
        </div>
      </template>
    </template>
  </div>
  <template v-if="editing">
    <div v-if="st.local" class="locks">
      <h4>{{ t(tk('md.local.new')) }}</h4>
      <div class="q-row"><div class="ssk-part-h"><input id="md-lname" v-model="st.local.name" class="inp" :placeholder="t('md.local.ph')" @keydown.enter.prevent="addLocal">
        <select v-model="st.local.kind" class="inp mdt-kind" :aria-label="t('mdt.field.kind')"><option v-for="k in KINDS" :key="k" :value="k">{{ t('mdt.kind.' + k) }}</option></select>
        <button class="btn primary" type="button" :disabled="!st.local.name.trim()" @click="addLocal">{{ t('md.local.add') }}</button></div>
        <small class="hintline">{{ t(tk('md.local.hint')) }}</small></div>
    </div>
    <button v-else class="item add mdt-boxed" type="button" @click="newLocal">+ {{ t(tk('md.local.new')) }}</button>
  </template>`,
};
