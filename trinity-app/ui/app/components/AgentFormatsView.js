import { reactive, ref } from 'vue';
import { arText as tr, arRequest, arUrl, artifactKinds, formatId, kindLabel } from '../core/agent-runs.js';

const extOf = name => (String(name).split('.').pop() || '').toUpperCase();
const asBase64 = file => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = reject; r.readAsDataURL(file); });

export const formatFields = {
  // noFiles: the short form inside an agent's settings (save a text as a format); template files go in Formate
  props: { draft: Object, noFiles: Boolean },
  setup(props) {
    const over = ref(false), input = ref(null);
    const hasFiles = () => !!((props.draft.files && props.draft.files.length) || (props.draft.add && props.draft.add.length));
    function add(list) { props.draft.add = [...(props.draft.add || []), ...list].slice(0, 10); }
    function picked(event) { add([...(event.target.files || [])]); event.target.value = ''; }
    function dropped(event) { over.value = false; add([...((event.dataTransfer && event.dataTransfer.files) || [])]); }
    function dropSaved(f) { props.draft.files = (props.draft.files || []).filter(x => x !== f); props.draft.removeFiles = [...(props.draft.removeFiles || []), f.name]; }
    function changeName(event) {
      const draft = props.draft;
      const name = event.target.value;
      if (!draft.fixed && (!draft.id || draft.id === formatId(draft.name))) draft.id = formatId(name);
      draft.name = name;
    }
    return { tr, artifactKinds, changeName, over, input, hasFiles, picked, dropped, dropSaved, extOf, arUrl, kindLabel };
  },
  template: `
    <label class="ar-field"><b>{{ tr('name') }}</b><input class="ar-input" :value="draft.name" @input="changeName" maxlength="80" required></label>
    <label class="ar-field"><b>{{ tr('format.id') }}</b><input class="ar-input" v-model.trim="draft.id" pattern="[a-z0-9][a-z0-9\\-]{0,63}" :readonly="draft.fixed" required></label>
    <label v-if="!hasFiles()" class="ar-field"><b>{{ tr('format.kind') }}</b><select class="ar-input" v-model="draft.kind" :disabled="draft.id === 'laufbericht'">
      <option v-for="kind in artifactKinds" :key="kind" :value="kind">{{ tr('kind.' + kind) }}</option>
    </select></label>
    <label class="ar-field"><b>{{ tr('format.description') }}</b><input class="ar-input" v-model.trim="draft.description" maxlength="300"></label>
    <div v-if="!noFiles && draft.id !== 'laufbericht'" class="ar-field"><b>{{ tr('format.files') }}</b>
      <div class="ar-tplbox">
        <span class="hintline">{{ tr('format.filesHint') }}</span>
        <div v-if="hasFiles()" class="ar-tplfiles">
          <span v-for="f in (draft.files || [])" :key="'s' + f.name" class="ar-tplfile"><b>{{ f.ext.toUpperCase() }}</b><span>{{ f.name }}</span>
            <a v-if="draft.fixed" class="link" :href="arUrl('/format/file', { id: draft.id, name: f.name })">{{ tr('format.download') }}</a>
            <button type="button" class="link" :aria-label="tr('format.removeFile', { name: f.name })" @click="dropSaved(f)">✕</button></span>
          <span v-for="(f, i) in (draft.add || [])" :key="'n' + i" class="ar-tplfile"><b>{{ extOf(f.name) }}</b><span>{{ f.name }}</span><small class="hintline">{{ tr('format.waiting') }}</small>
            <button type="button" class="link" :aria-label="tr('format.removeFile', { name: f.name })" @click="draft.add.splice(i, 1)">✕</button></span>
        </div>
        <span v-if="hasFiles()" class="hintline">{{ tr('format.kindFromFile') }}</span>
        <div class="asv-drop" :class="{ over }" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="dropped">{{ tr('format.drop') }} <button type="button" class="link" @click="input && input.click()">{{ tr('format.choose') }}</button><input ref="input" type="file" multiple hidden @change="picked"></div>
      </div>
    </div>
    <label class="ar-field"><b>{{ tr('format.text') }}</b><textarea class="ar-input ar-area" v-model="draft.text" rows="10"></textarea></label>`,
};

export default {
  components: { FormatFields: formatFields },
  props: { overview: { type: Object, required: true } },
  setup(props) {
    const state = reactive({ draft: null, removing: '', busy: false, error: '' });
    function edit(format) {
      state.error = '';
      state.removing = '';
      state.draft = format ? { ...format, fixed: true, files: [...(format.files || [])], add: [], removeFiles: [] } : { id: '', name: '', kind: 'markdown', description: '', text: '', files: [], add: [], removeFiles: [] };
    }
    async function change(remove = false) {
      if (state.busy) return;
      state.error = '';
      state.busy = true;
      try {
        if (remove) await arRequest('/format/remove', { body: { id: state.removing } });
        else {
          const { id, name, kind, description, text, fixed, add = [], removeFiles = [] } = state.draft;
          await arRequest('/format', { body: { was: fixed ? id : null, format: { id, name, kind, description, text } } });
          // the template files after the format itself (it must exist first)
          for (const n of removeFiles) await arRequest('/format/file/remove', { body: { id, name: n } });
          for (const f of add) await arRequest('/format/file', { body: { id, name: f.name, data: await asBase64(f) } });
        }
        await props.overview.refresh();
        state.draft = null;
        state.removing = '';
      } catch (e) { state.error = e.message; }
      finally { state.busy = false; }
    }
    return { state, edit, change, tr, kindLabel, arUrl };
  },
  template: `
    <section class="ar-view">
      <header class="ar-heading"><h4>{{ tr('formats') }}</h4><button v-if="!state.draft" type="button" class="btn primary sm" :disabled="state.busy" @click="edit()">{{ tr('format.new') }}</button></header>
      <p v-if="state.error || overview.error" class="err" role="alert">{{ state.error || overview.error }}</p>
      <form v-if="state.draft" class="ar-config-section" @submit.prevent="change()">
        <fieldset class="ar-form" :disabled="state.busy">
          <FormatFields :draft="state.draft" />
          <div class="ar-actions ar-config-section-body">
            <button class="btn primary" type="submit">{{ tr('save') }}</button>
            <button class="btn" type="button" @click="state.draft = null">{{ tr('cancel') }}</button>
          </div>
        </fieldset>
      </form>
      <div v-else class="ar-box">
        <div v-for="format in overview.data.formats" :key="format.id" class="ar-format-row">
          <div class="ar-main">
            <b>{{ format.builtin && format.id === 'laufbericht' ? tr('format.report') : format.name }} <span class="ag-tag">{{ kindLabel(format.kind) }}</span> <span v-if="format.builtin" class="ag-tag">{{ tr('format.builtin') }}</span></b>
            <span v-if="format.description" class="hintline">{{ format.description }}</span>
            <span v-if="format.files && format.files.length" class="ar-tplfiles"><a v-for="f in format.files" :key="f.name" class="ar-tplfile" :href="arUrl('/format/file', { id: format.id, name: f.name })" :title="tr('format.download')"><b>{{ f.ext.toUpperCase() }}</b><span>{{ f.name }}</span></a></span>
            <span class="hintline">{{ format.usedBy?.length ? tr('format.used', { list: format.usedBy.join(', ') }) : tr('format.unused') }}</span>
          </div>
          <div v-if="state.removing === format.id" class="ar-actions" role="group" :aria-label="tr('format.delete')">
            <span>{{ tr('format.deleteQuestion', { name: format.name }) }}</span>
            <button type="button" class="btn sm" :disabled="state.busy" @click="state.removing = ''">{{ tr('cancel') }}</button>
            <button type="button" class="btn sm" :disabled="state.busy" @click="change(true)">{{ tr('delete') }}</button>
          </div>
          <div v-else class="ar-actions">
            <button type="button" class="btn sm" :disabled="state.busy" @click="edit(format)">{{ tr('edit') }}</button>
            <button v-if="!format.builtin" type="button" class="btn sm" :disabled="state.busy" @click="state.error = ''; state.removing = format.id">{{ tr('delete') }}</button>
          </div>
        </div>
      </div>
    </section>`,
};
