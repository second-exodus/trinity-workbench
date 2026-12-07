import { reactive, computed, onMounted } from 'vue';
import { t, tw } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import FolderSection from './FolderSection.js';
import PageHead from './PageHead.js';
import RegistryEntry from './RegistryEntry.js';
import ChangePanel from './ChangePanel.js';
import StateLine from './StateLine.js';
import SearchBar from './SearchBar.js';

/**
 * Einstellungen › Module (engine/lib/module-templates.js): the templates for modules. A template
 * says which fields a module has and in which groups; every module uses one. Built like every page in
 * Einstellungen (design standard A): the list with search and „+“, one Ordner box (the templates' folder
 * and the modules' folder, both Ändern → Übernehmen → Liegen lassen / Mitnehmen), and the editor of one
 * template as a sub-page with the shared ChangePanel on the right.
 * With kind="doc" the same for Einstellungen › Projekt: the templates of the project's documents
 * (engine/lib/doc-templates.js).
 */

const KINDS = ['text', 'section', 'choice', 'list', 'paths', 'modules', 'file'];
const clone = x => JSON.parse(JSON.stringify(x));

// what differs between the two: where the templates come from, and a few texts
const SIDES = {
  module: { list: () => api.moduleTemplates(), save: (x, was, c) => api.moduleTemplateSave(x, was, c), plan: d => api.moduleTemplatePlan(d), dir: (d, move) => api.moduleTemplateDir(d, move), tx: 'mdt', commit: 'Modul-Vorlage', page: 'modules' },
  doc: { list: () => api.docTemplates(), save: (x, was, c) => api.docTemplateSave(x, was, c), plan: d => api.docTemplatePlan(d), dir: (d, move) => api.docTemplateDir(d, move), tx: 'dct', commit: 'Dokument-Vorlage', page: 'projectdocs' },
};

export default {
  components: { RegistryEntry, FolderSection, PageHead, ChangePanel, StateLine, SearchBar },
  props: { kind: { type: String, default: 'module' } },
  setup(props) {
    const side = SIDES[props.kind] || SIDES.module;
    // a text of this side: dct.* where the documents say it differently, else mdt.*
    const tx = (k, v) => t((side.tx === 'dct' && ['title', 'sub', 'count', 'one.sub', 'standard.for'].includes(k) ? 'dct.' : 'mdt.') + k, v);
    const st = reactive({ loading: true, error: '', list: [], used: {}, dir: '', q: '', draft: null, was: null, base: '', copy: '',
      add: {}, msg: '', bad: false, saving: false, written: [] });
    // the templates' folder: Ändern → Übernehmen → (files there) Liegen lassen / Mitnehmen → Speichern, as in FolderSection
    const fo = reactive({ edit: null, plan: null, take: false, busy: false, msg: '', bad: false });

    async function load() {
      st.error = '';
      try { const r = await side.list(); st.list = r.templates; st.used = r.used || {}; st.dir = r.dir; }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    function reload() { st.loading = true; load(); }
    onMounted(load);
    onLive(() => { if (!st.draft) load(); });

    const shown = computed(() => st.list.filter(tp => !st.q || (tp.name + ' ' + (tp.description || '')).toLowerCase().includes(st.q.toLowerCase())));
    const pathOf = tp => `${tp.kept || st.dir}/${tp.id}.json`;

    // the built-in one opens like any other; saving it writes its file for the first time
    function edit(tp) { st.draft = clone(tp); st.was = tp.id; st.base = JSON.stringify(st.draft); st.msg = ''; st.copy = ''; st.written = []; }
    function create() {
      st.draft = { id: '', name: tw('mdt.new.name'), description: '', standard: false, groups: [{ name: tw('mdt.group.first'), fields: [] }] };
      st.was = null; st.base = ''; st.msg = ''; st.copy = ''; st.written = [];
    }
    function copyFrom(id) {
      st.copy = id;
      const src = st.list.find(x => x.id === id);
      st.draft.groups = src ? clone(src.groups) : [{ name: tw('mdt.group.first'), fields: [] }];
    }
    function close() { st.draft = null; st.msg = ''; load(); }
    async function back() { if (await leaveOk()) close(); }
    const dirty = computed(() => !!st.draft && JSON.stringify(st.draft) !== st.base);
    useUnsaved(() => dirty.value);
    const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'vorlage';
    const fileOf = computed(() => `${st.dir}/${st.was || (st.draft && st.draft.id) || slug(st.draft ? st.draft.name : '')}.json`);
    const files = computed(() => (st.draft ? [{ path: fileOf.value, kind: st.was && !st.draft.builtIn ? 'mod' : 'add' }] : []));

    const swap = (a, i, j) => { if (j >= 0 && j < a.length) [a[i], a[j]] = [a[j], a[i]]; };
    function addGroup() { st.draft.groups.push({ name: tw('mdt.group.new'), fields: [] }); }
    function addField(g) { g.fields.push({ id: '', name: tw('mdt.field.new'), kind: 'section' }); }
    function setKind(f, k) { f.kind = k; if (k === 'choice' && !f.values) f.values = []; if (k === 'list' && !f.columns) f.columns = [t('mdt.col.first')]; if (k === 'file' && !f.file) f.file = 'note.md'; }
    function addTo(f, key, gi, fi) {
      const k = key + gi + ':' + fi, v = String(st.add[k] || '').trim();
      if (!v) return;
      f[key] = [...(f[key] || []), v]; st.add[k] = '';
    }

    // ── the templates' folder: nothing moves before „Speichern“ in the question ──
    const foSay = (m, bad = false) => { fo.msg = m; fo.bad = bad; };
    const dirErr = e => (['exists', 'outside'].includes(e) ? t('mdt.dir.err.' + e) : e === 'same' ? t('fo.err.same') : t('fo.err.other', { error: e || '?' }));
    function foEdit() { fo.edit = fo.edit === null ? st.dir : null; fo.plan = null; fo.take = false; foSay(''); }
    async function foCheck() {
      foSay(''); fo.plan = null;
      try {
        const r = await side.plan(fo.edit);
        if (!r.ok) return foSay(dirErr(r.error), true);
        fo.plan = r; fo.take = false;
        if (!r.names.length) await foSave();
      } catch (e) { foSay(t('ep.failed', { msg: e.message }), true); }
    }
    async function foSave() {
      fo.busy = true;
      try {
        const keep = !!(fo.plan && fo.plan.names.length) && !fo.take;
        const r = await side.dir(fo.edit, !keep);
        if (!r.ok) return foSay(dirErr(r.error), true);
        foSay((keep ? t('ep.tk.tpl.saved.stay', { dir: r.dir }) : t('mdt.dir.moved', { dir: r.dir })) + (r.committed ? '' : ' ' + t('ag.notCommitted')));
        fo.edit = null; fo.plan = null;
        load();
      } catch (e) { foSay(t('ep.failed', { msg: e.message }), true); } finally { fo.busy = false; }
    }

    async function save(commit = true) {
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        const r = await side.save(st.draft, st.was, commit);
        if (!r.ok) { st.msg = t('mdt.err.' + (r.error === 'exists' ? 'exists' : 'other')); st.bad = true; return; }
        st.written = [fileOf.value];
        st.draft = clone(r.template); st.was = r.template.id; st.base = JSON.stringify(st.draft);
        st.msg = t('mdt.saved') + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '');
        load();
      } catch (e) { st.msg = t('ep.failed', { msg: e.message }); st.bad = true; } finally { st.saving = false; }
    }

    // the preview: the MODULE.md a module with this template starts with
    const skeleton = computed(() => {
      if (!st.draft) return '';
      const fs = st.draft.groups.flatMap(g => g.fields);
      const head = ['name: ""', 'description: ""', `template: "${st.was || slug(st.draft.name)}"`, ...fs.filter(x => ['choice', 'paths', 'modules', 'file'].includes(x.kind)).map(x => `${x.id || slug(x.name)}: …${x.kind === 'choice' && (x.values || []).length ? '   (' + x.values.join(' | ') + ')' : ''}`)];
      const body = fs.filter(x => ['section', 'text', 'list'].includes(x.kind)).map(x => `\n## ${x.name}\n\n${x.kind === 'list' ? '| ' + (x.columns || []).join(' | ') + ' |' : '…'}\n`).join('');
      return `---\n${head.join('\n')}\n---\n\n# …\n${body}`;
    });
    const fieldCount = tp => tp.groups.reduce((n, g) => n + g.fields.length, 0);
    const headText = computed(() => (!st.was ? t('mdt.one.new') : side.tx === 'mdt' ? t('ep.tk.tpl.used', { n: st.used[st.was] || 0 }) : tx('one.sub')));

    return { t, tx, side, st, fo, KINDS, shown, pathOf, edit, create, copyFrom, back, reload, dirty, fileOf, files, swap, addGroup, addField, setKind, addTo,
      foEdit, foCheck, foSave, save, skeleton, fieldCount, headText };
  },
  template: `
  <div v-if="!st.draft" class="ep-stack">
    <p class="p ep-lead">{{ tx('sub') }}</p>
    <div class="locks">
      <h4>{{ t('mdt.list') }}<span>{{ st.loading || st.error ? '' : st.list.length }}</span></h4>
      <div class="ep-bar"><SearchBar v-model="st.q" :placeholder="t('ep.tk.tpl.search')" :add="t('ep.tk.tpl.add')" @add="create" /></div>
      <StateLine v-if="st.loading" loading />
      <div v-else-if="st.error" class="ep-err ep-pad"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>
      <template v-else>
        <button v-for="tp in shown" :key="tp.id" class="ag-item" type="button" @click="edit(tp)">
          <span class="ag-nm">{{ tp.name }}<span v-if="tp.standard" class="ag-tag">{{ t('mdt.standard') }}</span><span v-if="tp.kept" class="ag-tag">{{ t('ep.tk.tpl.kept', { dir: tp.kept }) }}</span></span>
          <span class="ag-pa">{{ pathOf(tp) }}</span>
          <span class="ag-tx">{{ tx('count', { g: tp.groups.length, f: fieldCount(tp), m: st.used[tp.id] || 0 }) }}<template v-if="tp.description"> · {{ tp.description }}</template></span>
        </button>
        <StateLine v-if="!shown.length" :text="t('ep.tk.tpl.none')" />
      </template>
    </div>
    <FolderSection :kind="kind === 'doc' ? 'docs' : 'modules'">
      <div class="q-row">
        <span class="q-l">{{ t('ep.tk.tpl.dir') }}</span>
        <div class="fo-line"><code class="ag-path" :class="{ 'fo-from': fo.plan }">{{ st.dir }}/</code><span v-if="fo.plan" aria-hidden="true">→</span>
          <button v-if="!fo.plan" class="link" type="button" :aria-expanded="String(fo.edit !== null)" :disabled="!st.dir" @click="foEdit">{{ fo.edit === null ? t('fo.change') : t('fo.cancel') }}</button></div>
        <div v-if="fo.edit !== null" class="fo-add"><input :id="'mdt-dir-' + kind" v-model="fo.edit" class="inp mono" spellcheck="false" :aria-label="t('fo.new')" :disabled="!!fo.plan" @keydown.enter="foCheck">
          <button v-if="!fo.plan" class="btn" type="button" :disabled="!fo.edit.trim() || fo.busy" @click="foCheck">{{ t('fo.apply') }}</button></div>
        <small class="hintline">{{ t('ep.tk.tpl.dir.hint') }}</small>
      </div>
      <div v-if="fo.plan && fo.plan.names.length" class="q-row">
        <span class="q-l">{{ t('ep.tk.tpl.ask', { n: fo.plan.names.length }) }}</span>
        <div class="choices two" role="radiogroup" :aria-label="t('ep.tk.tpl.ask', { n: fo.plan.names.length })">
          <button class="choice" type="button" role="radio" :aria-checked="String(!fo.take)" @click="fo.take = false"><span class="ic" aria-hidden="true">L</span><b>{{ t('fo.stay') }}</b><span class="d">{{ t('ep.tk.tpl.stay.d', { dir: st.dir }) }}</span></button>
          <button class="choice" type="button" role="radio" :aria-checked="String(fo.take)" @click="fo.take = true"><span class="ic" aria-hidden="true">M</span><b>{{ t('fo.take') }}</b><span class="d">{{ t('fo.take.d', { n: fo.plan.names.length, to: fo.edit }) }}</span></button>
        </div>
        <p v-if="fo.take" class="fo-warn" role="note">{{ t('fo.take.warn') }}</p>
        <div class="fo-acts"><button class="btn primary" type="button" :disabled="fo.busy" @click="foSave">{{ t('fo.save') }}</button><button class="btn" type="button" @click="foEdit">{{ t('fo.cancel') }}</button></div>
      </div>
      <div v-if="fo.msg" class="q-row"><p v-if="fo.bad" class="err" role="alert">{{ fo.msg }}</p><p v-else class="note" role="status">{{ fo.msg }}</p></div>
    </FolderSection>
  </div>

  <div v-else class="ep-sub">
    <PageHead :title="st.draft.name" :text="headText" :hint="fileOf" :back="t('settings.nav.' + side.page)" @back="back" />
    <div class="ep-ed">
      <div class="ep-stack">
        <div class="locks">
          <h4>{{ t('mdt.box') }}</h4>
          <div v-if="!st.was" class="q-row"><span class="q-l">{{ t('mdt.from') }}</span>
            <select id="mdt-copy" class="inp" :value="st.copy" @change="copyFrom($event.target.value)">
              <option value="">{{ t('mdt.from.none') }}</option>
              <option v-for="tp in st.list" :key="tp.id" :value="tp.id">{{ t('mdt.from.copy', { name: tp.name }) }}</option>
            </select></div>
          <div class="q-row"><span class="q-l">{{ t('ag.f.name') }}</span><input id="mdt-name" v-model="st.draft.name" class="inp" autocomplete="off"></div>
          <div class="q-row"><span class="q-l">{{ t('ag.f.desc') }}</span><input id="mdt-desc" v-model="st.draft.description" class="inp" autocomplete="off"><small class="hintline">{{ t('mdt.desc.hint') }}</small></div>
          <div class="srow"><b>{{ tx('standard.for') }}</b>
            <span class="ep-ctl"><button id="mdt-std" class="cb" type="button" role="checkbox" :aria-checked="String(!!st.draft.standard)" :aria-label="tx('standard.for')" @click="st.draft.standard = !st.draft.standard"></button></span></div>
          <p v-if="st.was && side.tx === 'mdt'" class="share-note ep-pad">{{ tx('one.sub', { n: st.used[st.was] || 0 }) }}</p>
        </div>

        <div v-for="(g, gi) in st.draft.groups" :key="gi" class="locks">
          <h4>{{ g.name }}<span>{{ t(g.fields.length === 1 ? 'mdt.fields.one' : 'mdt.fields.n', { n: g.fields.length }) }}</span></h4>
          <div class="q-row">
            <div class="ssk-part-h"><input class="inp" v-model="g.name" :aria-label="t('mdt.group.name')">
              <span class="mdt-mv"><button type="button" :aria-label="t('mdt.up')" @click="swap(st.draft.groups, gi, gi - 1)">↑</button><button type="button" :aria-label="t('mdt.down')" @click="swap(st.draft.groups, gi, gi + 1)">↓</button></span>
              <button class="link" type="button" @click="st.draft.groups.splice(gi, 1)">{{ t('mdt.group.remove') }}</button></div>
            <small class="hintline">{{ t('mdt.group.name') }}</small>
          </div>
          <div v-for="(f, fi) in g.fields" :key="fi" class="q-row">
            <div class="ssk-part-h"><input class="inp" v-model="f.name" :aria-label="t('mdt.field.name')">
              <select class="inp mdt-kind" :value="f.kind" :aria-label="t('mdt.field.kind')" @change="setKind(f, $event.target.value)"><option v-for="k in KINDS" :key="k" :value="k">{{ t('mdt.kind.' + k) }}</option></select>
              <span class="mdt-mv"><button type="button" :aria-label="t('mdt.up')" @click="swap(g.fields, fi, fi - 1)">↑</button><button type="button" :aria-label="t('mdt.down')" @click="swap(g.fields, fi, fi + 1)">↓</button></span>
              <button class="link" type="button" @click="g.fields.splice(fi, 1)">{{ t('tf.k.field.remove') }}</button></div>
            <template v-if="f.kind === 'choice'">
              <div class="ag-chips"><span v-for="(v, vi) in f.values" :key="vi" class="ag-tag ssk-chip">{{ v }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="f.values.splice(vi, 1)">✕</button></span>
                <input v-model="st.add['values' + gi + ':' + fi]" class="inp mdt-add" :placeholder="t('mdt.value.add')" @keydown.enter.prevent="addTo(f, 'values', gi, fi)"></div>
              <small class="hintline">{{ t('mdt.values.hint') }}</small>
            </template>
            <template v-if="f.kind === 'list'">
              <div class="ag-chips"><span v-for="(v, vi) in f.columns" :key="vi" class="ag-tag ssk-chip">{{ v }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="f.columns.splice(vi, 1)">✕</button></span>
                <input v-model="st.add['columns' + gi + ':' + fi]" class="inp mdt-add" :placeholder="t('mdt.col.add')" @keydown.enter.prevent="addTo(f, 'columns', gi, fi)"></div>
              <small class="hintline">{{ t('mdt.cols.hint') }}</small>
            </template>
            <template v-if="f.kind === 'file'"><input v-model="f.file" class="inp mono" :aria-label="t('mdt.file')"><small class="hintline">{{ t('mdt.file') }}</small></template>
            <input v-model="f.hint" class="inp mdt-hint" :placeholder="t('mdt.hint.ph')" :aria-label="t('mdt.hint')">
          </div>
          <button class="item add" type="button" @click="addField(g)">+ {{ t('mdt.field.add') }}</button>
        </div>
        <button class="item add mdt-boxed" type="button" @click="addGroup">+ {{ t('mdt.group.add') }}</button>

        <div class="locks">
          <h4>{{ t('mdt.preview') }}</h4>
          <div v-for="(g, gi) in st.draft.groups" :key="'p' + gi" class="q-row">
            <span class="mdt-gh">{{ g.name }}</span>
            <div class="sk-kv mdt-kv"><template v-for="(f, fi) in g.fields" :key="fi"><span>{{ f.name }}</span><span class="hintline">{{ t('mdt.kind.' + f.kind) }}{{ f.kind === 'choice' && f.values.length ? ': ' + f.values.join(', ') : '' }}{{ f.kind === 'list' ? ': ' + f.columns.join(', ') : '' }}</span></template></div>
          </div>
          <pre class="tf-pre sk-raw mdt-pre">{{ skeleton }}</pre>
        </div>
        <RegistryEntry v-if="st.was" block area="templates" :group="kind === 'doc' ? 'docTemplates' : 'moduleTemplates'" :name="st.draft.name" />
      </div>

      <ChangePanel :files="files" :input="st.draft" :dirty="dirty" :saving="st.saving" :written="st.written" only @save="save(true)" @save-only="save(false)" @cancel="back">
        <code v-if="dirty" class="sk-commit">git commit -m "trinity: {{ side.commit }} „{{ st.draft.name }}“"</code>
        <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
        <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
