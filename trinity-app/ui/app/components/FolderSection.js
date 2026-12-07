import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { loadIcons } from '../core/icons.js';

/**
 * Einstellungen › <Puzzle> › Ordner, the same section on every puzzle page (design: entwicklung/design/ordner-einstellungen.html):
 *   Neues in     the one folder Trinity writes new ones to — „Ändern“ asks, when the old folder holds some,
 *                Liegen lassen (default: nothing changes, the old folder is read from now on) or Mitnehmen (with a warning)
 *   Gelesen aus  the project's files Trinity also reads as this kind (paths and patterns), never written to
 *   Teil in      files where Trinity keeps only a marked block (set in the setup, shown here)
 * Everything lands in trinity-memory/project/map.json (engine/lib/puzzle-map.js), one commit per change, never a push.
 * The default slot stands right below the heading: more folder rows of the same page in the same box
 * (Einstellungen › Module: „Vorlagen in“, with the same Ändern → Übernehmen → Liegen lassen / Mitnehmen).
 */
export default {
  props: { kind: { type: String, required: true } },
  emits: ['changed'],
  setup(props, { emit }) {
    const pic = reactive({ dir: '', edit: '', own: false, plan: null, take: true, busy: false, msg: '', bad: false, ignored: false, ready: false });
    const st = reactive({ e: null, error: '', edit: null, plan: null, take: false, add: '', busy: false, msg: '', bad: false });
    const name = () => t('fo.kind.' + props.kind);
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const err = r => {
      const e = r.error || 'other';
      if (e === 'taken') return t('fo.err.taken', { other: t('fo.kind.' + r.other), path: r.path });
      if (e === 'exists') return t('fo.err.exists', { names: (r.names || []).join(', ') });
      return ['outside', 'same', 'mcp-take'].includes(e) ? t('fo.err.' + e) : t('fo.err.other', { error: e });
    };
    const done = (r, text) => { st.e = r.entry || st.e; say(text + (r.committed ? '' : ' ' + t('ag.notCommitted'))); emit('changed'); };

    async function load() {
      try { st.e = await api.mapEntry(props.kind); st.error = ''; } catch (e) { st.error = e.message; }
    }
    onMounted(load);

    // ── Bilder (lib/puzzle-icon.js) ──
    const hasPics = ['rules', 'conventions', 'skills', 'agents', 'hooks', 'mcp', 'modules', 'docs', 'tasks'].includes(props.kind);
    const picSay = (m, bad = false) => { pic.msg = m; pic.bad = bad; };
    const picErr = r => t('fo.err.' + (['outside', 'same'].includes(r.error) ? r.error : 'other'), { error: r.error || '' });
    async function picLoad() {
      if (!hasPics) return;
      try { const r = await api.puzzleIconFolder(props.kind); pic.dir = r.dir; pic.edit = r.dir; pic.own = !!r.dir; pic.ignored = r.ignored; pic.ready = true; } catch { pic.ready = false; }
    }
    onMounted(picLoad);
    function picMode(own) { pic.own = own; pic.plan = null; picSay(''); if (!own && pic.dir) picCheck(); }
    async function picCheck() {
      picSay(''); pic.plan = null;
      const dir = pic.own ? pic.edit.trim() : '';
      if (pic.own && !dir) return;
      const r = await api.puzzleIconFolderSet({ kind: props.kind, dir, plan: true });
      if (!r.ok) return picSay(picErr(r), true);
      pic.plan = r; pic.take = true;
      if (!r.count) await picSave();
    }
    async function picSave() {
      pic.busy = true;
      const dir = pic.own ? pic.edit.trim() : '';
      const r = await api.puzzleIconFolderSet({ kind: props.kind, dir, take: pic.take }).finally(() => { pic.busy = false; });
      if (!r.ok) return picSay(picErr(r), true);
      pic.plan = null;
      picSay(t(r.moved ? 'pic.folder.moved' : 'pic.folder.saved', { n: r.moved }));
      await picLoad();
      loadIcons(true);
    }
    function picCancel() { pic.plan = null; pic.own = !!pic.dir; pic.edit = pic.dir; picSay(''); }

    // ── Neues in ──
    function openEdit() { st.edit = st.edit === null ? st.e.write.path : null; st.plan = null; st.take = false; say(''); }
    async function check() {
      say(''); st.plan = null;
      const r = await api.mapPlan(props.kind, st.edit);
      if (r.error) return say(err(r), true);
      st.plan = r; st.take = props.kind === 'mcp' && r.names.length > 0;
      if (!r.names.length) await saveWrite();
    }
    async function saveWrite() {
      st.busy = true;
      const r = await api.mapWrite(props.kind, st.edit, st.take).finally(() => { st.busy = false; });
      if (!r.ok) return say(err(r), true);
      const dir = r.entry.write.path;
      done(r, r.moved ? t('fo.saved.take', { dir, n: r.moved }) : r.kept ? t('fo.saved.stay', { dir, n: r.kept }) : t('fo.saved.empty', { dir }));
      st.edit = null; st.plan = null;
    }

    // ── Gelesen aus ──
    async function setRead(list) {
      st.busy = true;
      const r = await api.mapRead(props.kind, list).finally(() => { st.busy = false; });
      if (!r.ok) return say(err(r), true);
      done(r, t('fo.saved.read'));
    }
    const addRead = () => { const v = st.add.trim(); if (!v) return; st.add = ''; setRead([...st.e.read.map(x => x.path), v]); };
    const removeRead = p => setRead(st.e.read.map(x => x.path).filter(x => x !== p));

    return { st, t, name, openEdit, check, saveWrite, addRead, removeRead, pic, hasPics, picMode, picCheck, picSave, picCancel };
  },
  template: `
  <div class="locks fo">
    <h4>{{ t('fo.title') }}</h4>
    <slot />
    <div v-if="st.error" class="q-row"><p class="err" role="alert">{{ st.error }}</p></div>
    <template v-else-if="st.e">
      <div class="q-row">
        <span class="q-l">{{ t('fo.write') }}</span>
        <div class="fo-line"><code class="ag-path" :class="{ 'fo-from': st.plan }">{{ st.e.write.path }}/</code><span v-if="st.plan" aria-hidden="true">→</span>
          <button v-if="st.e.canMove && !st.plan" class="link" type="button" :aria-expanded="String(st.edit !== null)" @click="openEdit">{{ st.edit === null ? t('fo.change') : t('fo.cancel') }}</button></div>
        <template v-if="st.edit !== null">
          <div class="fo-add"><input :id="'fo-w-' + kind" v-model="st.edit" class="inp mono" spellcheck="false" :aria-label="t('fo.new')" :disabled="!!st.plan" @keydown.enter="check">
            <button v-if="!st.plan" class="btn" type="button" :disabled="!st.edit.trim() || st.busy" @click="check">{{ t('fo.apply') }}</button></div>
        </template>
        <small class="hintline">{{ st.e.canMove ? t('fo.write.hint', { name: name() }) : t('fo.write.docs') }}</small>
      </div>

      <div v-if="st.plan && st.plan.names.length" class="q-row">
        <span class="q-l">{{ t('fo.ask', { n: st.plan.names.length, name: name() }) }}</span>
        <div class="choices two" role="radiogroup" :aria-label="t('fo.ask', { n: st.plan.names.length, name: name() })">
          <button v-if="kind !== 'mcp'" class="choice" type="button" role="radio" :aria-checked="String(!st.take)" @click="st.take = false"><span class="ic" aria-hidden="true">L</span><b>{{ t('fo.stay') }}</b><span class="d">{{ t('fo.stay.d', { dir: st.e.write.path }) }}</span></button>
          <button class="choice" type="button" role="radio" :aria-checked="String(st.take)" @click="st.take = true"><span class="ic" aria-hidden="true">M</span><b>{{ t('fo.take') }}</b><span class="d">{{ t('fo.take.d', { n: st.plan.names.length, to: st.edit }) }}</span></button>
        </div>
        <p v-if="st.take" class="fo-warn" role="note">{{ t('fo.take.warn') }}</p>
        <div class="fo-acts"><button class="btn primary" type="button" :disabled="st.busy" @click="saveWrite">{{ t('fo.save') }}</button><button class="btn" type="button" @click="openEdit">{{ t('fo.cancel') }}</button></div>
      </div>

      <div class="q-row">
        <span class="q-l">{{ t('fo.read') }}</span>
        <div v-if="st.e.read.length" class="fo-paths">
          <span v-for="r in st.e.read" :key="r.path" class="fo-path" :class="{ none: !r.count }" :title="r.count ? t('fo.read.files', { n: r.count }) : t('fo.read.missing')">{{ r.path }}<small>{{ r.count || '–' }}</small><button class="x" type="button" :aria-label="t('fo.read.remove') + ': ' + r.path" :disabled="st.busy" @click="removeRead(r.path)">×</button></span>
        </div>
        <small v-else class="hintline">{{ t('fo.read.none') }}</small>
        <div class="fo-add"><input :id="'fo-r-' + kind" v-model="st.add" class="inp mono" :placeholder="t('fo.read.ph')" spellcheck="false" :aria-label="t('fo.read.add')" @keydown.enter="addRead">
          <button class="btn" type="button" :disabled="!st.add.trim() || st.busy" @click="addRead">{{ t('fo.read.add') }}</button></div>
        <small class="hintline">{{ t('fo.read.hint', { name: name() }) }}</small>
      </div>

      <div v-if="st.e.part.length" class="q-row">
        <span class="q-l">{{ t('fo.part') }}</span>
        <div class="fo-paths"><span v-for="p in st.e.part" :key="p.path" class="fo-path plain">{{ p.path }}</span></div>
        <small class="hintline">{{ t('fo.part.hint') }}</small>
      </div>
      <div v-if="st.msg" class="q-row"><p v-if="st.bad" class="err" role="alert">{{ st.msg }}</p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </template>
  
    <div v-if="hasPics && pic.ready" class="q-row pi-folder">
      <span class="q-l">{{ t('pic.folder.h') }}</span>
      <span class="seg" role="radiogroup" :aria-label="t('pic.folder.h')"><button type="button" role="radio" :aria-checked="String(!pic.own)" @click="picMode(false)">{{ t('pic.folder.beside') }}</button><button type="button" role="radio" :aria-checked="String(pic.own)" @click="picMode(true)">{{ t('pic.folder.own') }}</button></span>
      <div v-if="pic.own" class="fo-add"><input :id="'fo-pic-' + kind" v-model="pic.edit" class="inp mono" spellcheck="false" :aria-label="t('pic.folder.input')" placeholder="trinity-brain/puzzle-bilder" :disabled="!!pic.plan" @keydown.enter="picCheck"><button class="btn" type="button" :disabled="!pic.edit.trim() || pic.busy || !!pic.plan" @click="picCheck">{{ t('fo.apply') }}</button></div>
      <small class="hintline"><template v-if="pic.own && pic.edit.trim()">{{ t('pic.folder.then') }} <code>{{ pic.edit.trim() }}/{{ kind }}/&lt;name&gt;.webp</code>. {{ t('pic.folder.git') }}</template><template v-else>{{ t('pic.folder.beside.d') }}</template></small>
      <p v-if="pic.ignored || (pic.plan && pic.plan.ignored)" class="fo-warn" role="note">{{ t('pic.folder.ignored') }}</p>
      <template v-if="pic.plan && pic.plan.count">
        <span class="q-l">{{ t('pic.folder.ask', { n: pic.plan.count }) }}</span>
        <div class="choices two" role="radiogroup" :aria-label="t('pic.folder.ask', { n: pic.plan.count })">
          <button class="choice" type="button" role="radio" :aria-checked="String(!pic.take)" @click="pic.take = false"><span class="ic" aria-hidden="true">L</span><b>{{ t('fo.stay') }}</b><span class="d">{{ t('pic.folder.stay.d') }}</span></button>
          <button class="choice" type="button" role="radio" :aria-checked="String(pic.take)" @click="pic.take = true"><span class="ic" aria-hidden="true">M</span><b>{{ t('fo.take') }}</b><span class="d">{{ t('pic.folder.take.d', { n: pic.plan.count }) }}</span></button>
        </div>
        <div class="fo-acts"><button class="btn primary" type="button" :disabled="pic.busy" @click="picSave">{{ t('fo.save') }}</button><button class="btn" type="button" @click="picCancel">{{ t('fo.cancel') }}</button></div>
      </template>
      <p v-if="pic.msg" :class="pic.bad ? 'err' : 'share-msg'" :role="pic.bad ? 'alert' : 'status'">{{ pic.msg }}</p>
    </div></div>`,
};
