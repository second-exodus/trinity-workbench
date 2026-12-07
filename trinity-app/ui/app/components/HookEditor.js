import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { hookSlug as slugify, scrFile, brainRelOf, hookPath, scriptLangs } from '../core/hooks.js';
import { useUnsaved } from '../core/leave.js';
import PageHead from './PageHead.js';
import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useHookDelete } from '../core/delete.js';
import ChangePanel from './ChangePanel.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * The editor of one hook, used by Einstellungen › Hooks and, with `bare`, right on Brain › Hooks
 * („Lesen · Bearbeiten“). A hook as a sentence: Quelle · Wenn · nur wenn · dann · bei Fehler; Gilt.
 * A new one starts with „Anfangen“: empty, from a template or as a reference to a HOOK.md elsewhere.
 * At a script action „Bearbeiten“ / „+ Neues Skript“ opens the script right there; it is saved with the
 * hook (one commit), and a shared one says who else runs it. On the right the shared ChangePanel; below
 * the live box: HOOK.md as it will be saved (typing there changes the form) and what Trinity writes
 * from it. Saving commits, it never pushes. Löschen stands in the head, its question below it (core/delete.js).
 *
 *   was        the hook being changed; '' = a new one
 *   start      a new one: the template it begins from
 *   backName   the name „‹ Zurück“ goes to (the page it was opened from)
 *   bare       no head of its own: the page shows the hook's head, with Löschen in it
 * Events: saved (id, message), removed (message), close.
 */
const clone = x => JSON.parse(JSON.stringify(x));
const blank = () => ({ name: '', description: '', sources: [], when: '', if: [], do: [{ type: 'run', value: '' }], onError: 'block', scope: 'always', for: 'team', notes: '' });
const NO_VALUE = ['empty', 'not-empty'];

export default {
  components: { PuzzleIconField, PageHead, SegButton, DeleteAsk, ChangePanel },
  props: {
    was: { type: String, default: '' },
    start: { type: Object, default: null },
    bare: Boolean,
    backName: { type: String, default: '' },
  },
  emits: ['saved', 'removed', 'close'],
  setup(props, { emit }) {
    const st = reactive({ hooks: [], sources: [], templates: [], ops: [], actions: [], scripts: [], langs: [], scriptsDir: '',
      cur: null, was: null, origin: 'own', refPath: '', tplPick: '', raw: '', targets: [], typing: false, focus: null, msg: '', bad: false, dirty: false, saving: false, written: [], ask: '' });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    useUnsaved(() => !!st.cur && st.dirty);
    const { starterOf, ownLang, setLangOf: setLang } = scriptLangs(() => st.langs);

    async function load() {
      const r = await api.hooks();
      Object.assign(st, { hooks: r.hooks, sources: r.sources, templates: r.templates, ops: r.ops, actions: r.actions, scripts: r.scripts || [], langs: r.langs || [], scriptsDir: r.scriptsDir || '' });
    }
    onMounted(async () => {
      try { await load(); } catch (e) { say(e.message, true); }
      const h = props.was && st.hooks.find(x => x.id === props.was);
      if (h) openEdit(h); else openNew(props.start || undefined);
    });

    function clean() { say(''); st.written = []; }
    // Zurück (BackLink asked about unsaved changes already) and „Abbrechen“ in the panel: the draft goes.
    // On Brain the page asks instead: its „Lesen“ goes through leaveOk.
    function close() { if (!props.bare) st.dirty = false; emit('close'); }
    const pathOf = h => hookPath(h, st.sources);
    const brainRel = computed(() => brainRelOf(st.sources));

    function openNew(from) {
      st.cur = from ? { ...blank(), ...clone(from), notes: '' } : blank();
      // a template's sources that are off here are left out
      if (from?.id) st.cur.sources = st.cur.sources.filter(id => (st.sources.find(s => s.id === id) || {}).on);
      if (!events.value.some(e => e.id === st.cur.when)) st.cur.when = '';
      st.was = null; st.origin = 'own'; st.dirty = true; st.refPath = ''; st.tplPick = from ? from.id || '' : ''; clean();
    }
    function openEdit(h) { st.cur = clone({ ...blank(), ...h }); st.was = h.id; st.origin = h.origin; st.dirty = false; clean(); }
    /** „Anfangen“ › Aus Vorlage: the form starts again from the template (or empty). */
    function useTpl(id) { const x = st.templates.find(y => y.id === id); openNew(x || undefined); }

    // the sources that are on, and a chosen one that is off (shown greyed, so it is not hidden)
    const onSources = computed(() => st.sources.filter(s => s.on || (st.cur && st.cur.sources.includes(s.id))));
    /** The events every chosen source has; with one source all of its own. */
    const events = computed(() => {
      const chosen = (st.cur ? st.cur.sources : []).map(id => st.sources.find(s => s.id === id)).filter(Boolean);
      if (!chosen.length) return [];
      return chosen[0].events.filter(e => chosen.every(s => s.events.some(x => x.id === e.id)))
        .map(e => ({ ...e, blocks: chosen.every(s => s.events.find(x => x.id === e.id).blocks) }));
    });
    const event = computed(() => events.value.find(e => e.id === (st.cur && st.cur.when)) || null);
    const vars = computed(() => (event.value ? event.value.vars : []));
    function toggleSource(id) {
      const l = st.cur.sources;
      st.cur.sources = l.includes(id) ? l.filter(x => x !== id) : [...l, id];
      if (!events.value.some(e => e.id === st.cur.when)) st.cur.when = '';
      st.dirty = true;
    }
    function addCond() { st.cur.if.push({ var: vars.value[0] || '', op: 'contains', value: '' }); st.dirty = true; }
    function addAct() { st.cur.do.push({ type: 'run', value: '' }); st.dirty = true; }
    /** "+ Skript": a script action; with no script to pick yet, the editor for a new one opens right away. */
    function addScript() {
      const own = ((st.was && st.hooks.find(h => h.id === st.was)) || {}).scripts || [];
      const a = { type: 'script', value: '' };
      if (!own.length && !st.scripts.length) a.edit = { was: null, name: '', lang: 'js', description: '', code: (st.langs.find(l => l.id === 'js') || {}).starter || '' };
      st.cur.do.push(a);
      st.dirty = true;
    }
    /** A variable goes into the field last typed in (else the last action). */
    function insertVar(v) {
      const f = st.focus || { kind: 'do', i: st.cur.do.length - 1 };
      const row = (f.kind === 'if' ? st.cur.if : st.cur.do)[f.i];
      if (!row) return;
      row.value = (row.value ? row.value.replace(/\s*$/, ' ') : '') + `{${v}}`;
      st.dirty = true;
    }
    /** The scripts a hook can pick: its own folder's, then the shared ones (hooks/scripts/). */
    const ownScripts = computed(() => ((st.was && st.hooks.find(h => h.id === st.was)) || {}).scripts || []);
    const scriptNames = computed(() => st.scripts.map(x => x.name));
    const knownScript = v => ownScripts.value.includes(v) || scriptNames.value.includes(v);
    const hasScript = computed(() => !!st.cur && st.cur.do.some(a => a.type === 'script'));
    const errOptions = computed(() => (event.value && !event.value.blocks ? ['tell', 'ignore'] : ['block', 'tell', 'ignore']));
    const canLocal = computed(() => !!st.cur && st.cur.sources.some(id => ((st.sources.find(s => s.id === id) || {}).file || {}).local));

    /** What saving would write: the hook, and per source the file it lands in. */
    const rows = computed(() => {
      if (!st.cur || !st.dirty) return [];
      const id = st.was || slugify(st.cur.name) || '…';
      const out = [{ path: st.origin === 'ref' ? st.cur.file : `${brainRel.value}/hooks/${id}/HOOK.md`, kind: st.was && st.origin !== 'trinity' ? 'mod' : 'add', group: 'hook' }];
      if (st.cur.scope === 'referenced') return [...out, { path: t('shk.chg.picks'), kind: 'mod', group: 'ai' }];
      for (const sid of st.cur.sources) {
        const s = st.sources.find(x => x.id === sid);
        if (!s || !s.target) continue;
        out.push({ path: st.cur.for === 'me' && s.file && s.file.local ? s.file.local : s.target, kind: 'mod', group: 'ai' });
      }
      for (const a of st.cur.do.filter(x => x.type === 'script' && x.edit)) out.push({ path: `${st.scriptsDir}/${scrFile(a.edit)}`, kind: a.edit.was ? 'mod' : 'add', group: 'script' });
      return out;
    });

    const errText = e => (['name', 'sources', 'when', 'do', 'exists', 'missing', 'target', 'entry', 'script-name', 'script-exists', 'script-missing', 'lang', 'script-lang'].includes(e) ? t('shk.err.' + e) : t('cv.err.other'));
    const warnText = w => (/^(git\.(foreign|ownhooks|norepo))$/.test(w) ? t('shk.warn.' + w) : w.startsWith('json:') ? t('shk.warn.json', { file: w.slice(5) }) : w);
    function doneText(r, okText) {
      const warn = (r.warnings || []).map(warnText).join(' ');
      return [okText + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : ''), warn].filter(Boolean).join(' ');
    }
    function done(r, okText) { st.written = r.written || []; say(doneText(r, okText)); }
    async function save(commit = true) {
      st.saving = true;
      try {
        const scripts = st.cur.do.map((a, index) => (a.type === 'script' && a.edit ? { index, was: a.edit.was, script: { name: a.edit.name, lang: a.edit.lang, description: a.edit.description, code: a.edit.code, run: a.edit.run } } : null)).filter(Boolean);
        const hook = { ...st.cur, do: st.cur.do.map(({ edit, ...a }) => a) };
        const r = await api.hookSave(hook, st.was, scripts, commit !== false);
        if (!r.ok) return say(errText(r.error), true);
        st.was = r.hook.id; st.origin = 'own'; st.dirty = false;
        st.cur.do = clone(r.hook.do);
        await load();
        done(r, commit === false ? t('tf.saved.local') : t('cv.saved'));
        emit('saved', st.was, st.msg);
      } finally { st.saving = false; }
    }

    // ── a hook that lives somewhere else: referenced, not copied ──
    async function addRef() {
      const r = await api.hookRef(st.refPath);
      if (!r.ok) return say(r.error === 'missing' ? t('shk.ref.missing') : errText(r.error), true);
      st.refPath = '';
      await load();
      const h = st.hooks.find(x => x.id === (r.hook && r.hook.id));
      if (!h) { st.dirty = false; return emit('removed', doneText(r, t('shk.ref.done', { name: r.hook.name }))); }
      openEdit(h);
      done(r, t('shk.ref.done', { name: r.hook.name }));
      emit('saved', h.id, st.msg);
    }

    // ── the live box: HOOK.md as it will be saved, and what Trinity writes from it ──
    let ptimer = null, ttimer = null;
    watch(() => (st.cur ? JSON.stringify(st.cur) : ''), v => {
      if (!v) return;
      clearTimeout(ptimer);
      ptimer = setTimeout(async () => {
        try {
          const r = await api.hookPreview(st.cur, st.was);
          if (!st.typing) st.raw = r.text;
          st.targets = r.targets || [];
        } catch { /* keep */ }
      }, 150);
    }, { immediate: true });
    /** Typing in HOOK.md: the form follows (the text stays as typed until the field is left). */
    function onText() {
      st.typing = true; st.dirty = true;
      clearTimeout(ttimer);
      ttimer = setTimeout(async () => {
        try { const r = await api.hookParse(st.raw); Object.assign(st.cur, r.hook); } catch { /* as typed */ }
      }, 400);
    }
    function textDone() { setTimeout(() => { st.typing = false; }, 450); }

    // ── a script edited right in the hook (a.edit: the draft; saved with the hook) ──
    function editScript(a) {
      const x = st.scripts.find(s => s.name === a.value);
      if (!x) return;
      a.edit = { was: x.name, name: x.name.replace(/\.[^.]+$/, ''), lang: x.lang, description: x.description, code: x.code, run: x.run || '' };
      st.dirty = true;
    }
    function newScript(a) { a.edit = { was: null, name: '', lang: 'js', description: '', code: starterOf('js'), run: '' }; st.dirty = true; }
    function dropScript(a) { a.edit = null; }
    function setLangOf(e, id) { setLang(e, id); st.dirty = true; }
    /** The other hooks that run this shared script: a change reaches them too. */
    const otherUsers = e => ((e.was && st.scripts.find(s => s.name === e.was)) || { usedBy: [] }).usedBy.filter(u => u.id !== st.was);
    const hookErrors = computed(() => (!st.cur ? [] : [!st.cur.name.trim() ? t('shk.err.name') : '', !st.cur.when ? t('shk.err.when') : ''].filter(Boolean)));
    const isCopy = computed(() => !!st.was && !!st.hooks.find(h => h.id === st.was && h.overrides));

    // in the settings the head of this editor; on Brain › Hooks the page's head does the same (core/delete.js)
    const hd = useHookDelete(() => (st.was && st.cur ? { id: st.was, name: st.cur.name, origin: st.origin, overrides: isCopy.value } : null), (r, msg) => { st.dirty = false; emit('removed', doneText(r, msg)); });
    return { hd, t, st, close, pathOf, useTpl, onSources, events, event, vars, toggleSource, addCond, addAct, addScript, insertVar, ownScripts, scriptNames, knownScript, hasScript, errOptions, canLocal, rows, hookErrors, isCopy,
      save, addRef, onText, textDone, scrFile, editScript, newScript, dropScript, setLangOf, ownLang, otherUsers, NO_VALUE };
  },
  template: `
  <div v-if="st.cur" :class="bare ? 'ep-stack' : 'ep-sub'">
    <PageHead v-if="!bare" :title="st.was ? st.cur.name : t('hk.add')" :hint="st.was ? pathOf(st.hooks.find(h => h.id === st.was) || { ...st.cur, id: st.was, origin: st.origin }) : ''" :back="backName" @back="close">
      <template v-if="st.was" #pic><PuzzleIconField kind="hooks" :id="st.was" :name="st.was" /></template>
      <div v-if="st.origin !== 'own' || isCopy" class="ag-chips"><span v-if="st.origin !== 'own'" class="ag-tag" :class="{ acc: st.origin === 'trinity' }">{{ t('hk.origin.' + st.origin) }}</span></div>
      <template v-if="hd.can" #actions><SegButton @click="hd.ask">{{ hd.label }}</SegButton></template>
    </PageHead>
    <DeleteAsk v-if="!bare" :del="hd.del" :question="hd.question" :yes="hd.label" @yes="hd.run" />
    <div class="ep-ed">
      <div class="ep-stack">
        <p v-if="st.origin === 'trinity'" class="hintline">{{ t('shk.copyHint') }}</p>
        <p v-if="st.origin === 'ref'" class="hintline">{{ t('shk.ref.where', { file: st.cur.file }) }}<template v-if="st.cur.inside === false"> {{ t('shk.ref.outside') }}</template></p>

        <div v-if="!st.was" class="locks">
          <h4>{{ t('ep.hk.start') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('ep.hk.from') }}</span>
            <select id="shk-from" class="inp" :value="st.tplPick" @change="useTpl($event.target.value)">
              <option value="">{{ t('ep.hk.from.none') }}</option>
              <option v-for="x in st.templates" :key="x.id" :value="x.id">{{ x.name }}</option>
            </select></div>
          <div class="q-row"><span class="q-l">{{ t('shk.ref.open') }}</span>
            <div class="hk-cond"><input id="shk-ref" v-model="st.refPath" class="inp mono" placeholder="../team-hooks/lint-vor-commit" spellcheck="false" @keydown.enter.prevent="addRef">
              <button class="btn" type="button" :disabled="!st.refPath.trim()" @click="addRef">{{ t('shk.ref.go') }}</button></div>
            <small class="hintline">{{ t('shk.ref.hint') }}</small></div>
        </div>

        <div class="locks" @input="st.dirty = true">
          <h4>{{ t('shk.box.hook') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('cv.f.name') }}</span><input id="shk-name" v-model="st.cur.name" class="inp" autocomplete="off"></div>
          <div class="q-row"><span class="q-l">{{ t('shk.f.desc') }}</span><input id="shk-desc" v-model="st.cur.description" class="inp" autocomplete="off"></div>
          <div class="q-row"><span class="q-l">{{ t('shk.f.notes') }}</span><textarea id="shk-notes" v-model="st.cur.notes" class="ag-body hk-notes" rows="4" :placeholder="t('shk.f.notes.ph')"></textarea><small class="hintline">{{ t('shk.f.notes.hint') }}</small></div>
        </div>

        <div class="locks" @input="st.dirty = true" @change="st.dirty = true">
          <h4>{{ t('shk.box.when') }}<span>{{ t('shk.box.when.hint') }}</span></h4>
          <div class="q-row"><span class="q-l">{{ t('shk.f.sources') }}</span>
            <div class="ag-chipset"><button v-for="s in onSources" :key="s.id" type="button" role="checkbox" :class="{ off: !s.on }" :title="s.on ? '' : t('shk.f.sources.off')" :aria-checked="String(st.cur.sources.includes(s.id))" @click="toggleSource(s.id)">{{ s.name }}</button></div>
            <small class="hintline">{{ t('shk.f.sources.hint') }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('hk.k.when') }}</span>
            <select id="shk-when" v-model="st.cur.when" class="inp" :disabled="!events.length">
              <option value="" disabled>{{ events.length ? t('shk.f.when.pick') : t('shk.f.when.first') }}</option>
              <option v-for="e in events" :key="e.id" :value="e.id">{{ e.label }}</option>
            </select>
            <small v-if="st.cur.sources.length > 1" class="hintline">{{ t('shk.f.when.common', { n: events.length }) }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('hk.k.if') }}</span>
            <div v-for="(c, i) in st.cur.if" :key="'c' + i" class="hk-cond">
              <select v-model="c.var" class="inp inl" :aria-label="t('shk.f.var')"><option v-for="v in [...new Set([...vars, c.var].filter(Boolean))]" :key="v" :value="v">{{ '{' + v + '}' }}</option></select>
              <select v-model="c.op" class="inp inl" :aria-label="t('shk.f.op')"><option v-for="o in st.ops" :key="o" :value="o">{{ t('hk.op.' + o) }}</option></select>
              <input v-if="!NO_VALUE.includes(c.op)" v-model="c.value" class="inp mono" :aria-label="t('shk.f.value')" @focus="st.focus = { kind: 'if', i }">
              <button type="button" class="link" :aria-label="t('rl.drop')" @click="st.cur.if.splice(i, 1); st.dirty = true">✕</button>
            </div>
            <button type="button" class="link rl-addrule" :disabled="!vars.length" @click="addCond">+ {{ t('shk.f.cond') }}</button>
            <small v-if="!st.cur.if.length" class="hintline">{{ t('shk.f.if.none') }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('hk.k.do') }}</span>
            <template v-for="(a, i) in st.cur.do" :key="'a' + i">
            <div class="hk-act">
              <select v-model="a.type" class="inp inl" :aria-label="t('shk.f.action')"><option v-for="x in st.actions" :key="x" :value="x">{{ t('hk.do.' + x) }}</option></select>
              <code v-if="a.type === 'script' && a.edit && !a.edit.was" class="hk-newscr">{{ scrFile(a.edit) }} · {{ t('shk.scr.isNew') }}</code>
              <select v-else-if="a.type === 'script'" v-model="a.value" class="inp mono hk-script" :disabled="!!a.edit" :aria-label="t('hk.do.script')">
                <option value="" disabled>{{ t('shk.script.pick') }}</option>
                <optgroup v-if="ownScripts.length" :label="t('shk.script.own')"><option v-for="f in ownScripts" :key="'o' + f" :value="f">{{ f }}</option></optgroup>
                <optgroup v-if="st.scripts.length" :label="t('shk.script.shared', { dir: st.scriptsDir })"><option v-for="f in scriptNames" :key="'s' + f" :value="f">{{ f }}</option></optgroup>
                <option v-if="a.value && !knownScript(a.value)" :value="a.value">{{ a.value }}</option>
              </select>
              <input v-else v-model="a.value" class="inp" :class="{ mono: a.type === 'run' }" :placeholder="t('shk.ph.' + a.type)" :aria-label="t('hk.do.' + a.type)" @focus="st.focus = { kind: 'do', i }">
              <span v-if="a.type === 'run'" class="ep-hk-cb"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!a.toAi)" :aria-label="t('hk.toAi')" @click="a.toAi = !a.toAi; st.dirty = true"></button>{{ t('hk.toAi') }}</span>
              <template v-if="a.type === 'script' && !a.edit">
                <button v-if="scriptNames.includes(a.value)" type="button" class="link" @click="editScript(a)">{{ t('shk.scr.edit') }}</button>
                <button type="button" class="link" @click="newScript(a)">+ {{ t('shk.scr.new') }}</button>
              </template>
              <button type="button" class="link" :aria-label="t('rl.drop')" @click="st.cur.do.splice(i, 1); st.dirty = true">✕</button>
            </div>
            <div v-if="a.type === 'script' && a.edit" class="hk-scr-inline" @input="st.dirty = true">
              <div class="hk-scr-h"><b>{{ a.edit.was ? t('shk.scr.editing', { name: a.edit.was }) : t('shk.scr.new') }}</b><button type="button" class="link" @click="dropScript(a)">{{ t('shk.scr.drop') }}</button></div>
              <p v-if="otherUsers(a.edit).length" class="hk-warn">{{ t('shk.scr.alsoUsed', { hooks: otherUsers(a.edit).map(u => u.name).join(', ') }) }}</p>
              <div class="hk-cond"><input :id="'shk-in-name-' + i" v-model="a.edit.name" class="inp mono" :placeholder="t('cv.f.name')" :aria-label="t('cv.f.name')" spellcheck="false"><span class="hintline">→ {{ scrFile(a.edit) }}</span></div>
              <span class="seg" role="radiogroup" :aria-label="t('shk.scr.lang')"><button v-for="l in st.langs" :key="l.id" type="button" role="radio" :aria-checked="String(a.edit.lang === l.id)" @click="setLangOf(a.edit, l.id)">{{ l.label }}</button></span>
              <div class="hk-cond"><span class="hintline">{{ t('shk.scr.ext') }} .</span><input :id="'shk-in-ext-' + i" :value="a.edit.lang" class="inp mono" placeholder="rb" spellcheck="false" :aria-label="t('shk.scr.ext')" @input="setLangOf(a.edit, $event.target.value)"></div>
              <div v-if="ownLang(a.edit.lang)" class="hk-cond"><input :id="'shk-in-run-' + i" v-model="a.edit.run" class="inp mono" placeholder="ruby {file}" spellcheck="false" :aria-label="t('shk.scr.run')"><span class="hintline">{{ t('shk.scr.run.hint', { ext: a.edit.lang }) }}</span></div>
              <textarea :id="'shk-in-desc-' + i" v-model="a.edit.description" class="ag-body hk-notes" rows="2" :placeholder="t('shk.scr.desc')" :aria-label="t('shk.scr.desc')"></textarea>
              <textarea :id="'shk-in-code-' + i" v-model="a.edit.code" class="ag-body hk-code" rows="10" spellcheck="false" :aria-label="t('shk.scr.code')"></textarea>
              <small class="hintline">{{ t('shk.scr.code.hint') }} · {{ t('shk.scr.withHook') }}</small>
            </div>
            </template>
            <div class="hk-adds"><button type="button" class="link rl-addrule" @click="addAct">+ {{ t('shk.f.act') }}</button><button type="button" class="link rl-addrule" @click="addScript">+ {{ t('shk.f.script') }}</button></div>
            <small class="hintline">{{ t('shk.f.do.hint') }}</small>
            <small v-if="hasScript" class="hintline">{{ ownScripts.length || scriptNames.length ? t('shk.script.hint', { dir: st.scriptsDir }) : t('shk.script.none', { dir: st.scriptsDir }) }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('hk.k.err') }}</span>
            <select id="shk-err" v-model="st.cur.onError" class="inp"><option v-for="o in errOptions" :key="o" :value="o">{{ t('hk.err.' + o) }}</option></select></div>
          <div v-if="vars.length" class="q-row"><span class="q-l">{{ t('shk.f.vars') }}</span>
            <div class="ag-chipset"><button v-for="v in vars" :key="v" type="button" @click="insertVar(v)">{{ '{' + v + '}' }}</button></div>
            <small class="hintline">{{ t('shk.f.vars.hint') }}</small></div>
        </div>

        <div class="locks">
          <h4>{{ t('shk.box.applies') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('shk.f.scope') }}</span>
            <span class="seg" role="radiogroup" :aria-label="t('shk.f.scope')"><button v-for="m in ['always', 'referenced']" :key="m" type="button" role="radio" :aria-checked="String(st.cur.scope === m)" @click="st.cur.scope = m; st.dirty = true">{{ t('hk.scope.' + m) }}</button></span>
            <small class="hintline">{{ t('shk.f.scope.' + st.cur.scope) }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('shk.f.for') }}</span>
            <span class="seg" role="radiogroup" :aria-label="t('shk.f.for')"><button v-for="m in ['team', 'me']" :key="m" type="button" role="radio" :disabled="m === 'me' && !canLocal" :aria-checked="String(st.cur.for === m)" @click="st.cur.for = m; st.dirty = true">{{ t('hk.for.' + m) }}</button></span>
            <small class="hintline">{{ t('shk.f.for.hint') }}</small></div>
        </div>

        <div class="locks">
          <h4>{{ st.origin === 'ref' ? st.cur.file : 'HOOK.md' }}<span>{{ t('shk.live.hint') }}</span></h4>
          <div class="q-row"><textarea id="shk-raw" v-model="st.raw" class="ag-body hk-raw" rows="14" spellcheck="false" :aria-label="t('shk.live')" @input="onText" @blur="textDone"></textarea></div>
          <div class="q-row"><span class="q-l">{{ t('shk.live.targets') }}</span>
            <div v-for="x in st.targets" :key="x.file" class="hk-target"><small class="hintline">{{ x.source }} · <code>{{ x.file }}</code></small><pre class="ag-uses">{{ x.text }}</pre></div>
            <small v-if="!st.targets.length" class="hintline">{{ st.cur.scope === 'referenced' ? t('shk.live.picks') : t('shk.live.none') }}</small></div>
        </div>

      </div>

      <ChangePanel :input="st.cur" :files="rows" :errors="st.dirty ? hookErrors : []" :dirty="st.dirty" :saving="st.saving" :written="st.written" only @save="save(true)" @save-only="save(false)" @cancel="close">
        <code v-if="st.dirty && rows.length" class="sk-commit">git commit -m "trinity: Hook „{{ st.cur.name }}“"</code>
        <p v-if="st.msg" :class="st.bad ? 'note bad' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
