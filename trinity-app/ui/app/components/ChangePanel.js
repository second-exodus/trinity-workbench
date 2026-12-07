import { ref, reactive, computed, watch, onMounted, onUpdated, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api, commitNote } from '../core/api.js';
import { git, loadGit } from '../core/git.js';

/**
 * The column next to a form: what saving would change in the project. It asks the same check the
 * AI gets (trinity_check over /api/puzzles/check) while you type, so what you see and what the AI
 * sees is one list — the files, and what does not fit yet. The look is the MCP editor's (sk-chg);
 * a div, not an aside: in Home, .home aside is the sidebar's look.
 *
 *   puzzle, id   which item (id empty = a new one); not needed with files
 *   files        instead of asking the check: the files themselves — several, and files that are no puzzle
 *                (Projekt, the docs editor): [{ path, kind: 'add' | 'mod' | 'del' }] or plain paths (= mod).
 *                The page keeps the list current; errors (strings) say what does not fit yet.
 *   input        the form's values, watched
 *   dirty        something is not saved yet
 *   saving       a save is running
 *   written      after saving: the files it wrote (shown instead of the list)
 *   hide         warning codes the form shows its own way (they are worded for the AI)
 *   only         also "Nur speichern" (save without a commit, event save-only)
 *   commit       false: no git here, so no "Speichern und committen"
 *   label        the main button's word when it does something else than saving ("Als eigenen Skill holen")
 * Buttons (design standard D): „Speichern und committen · Nur speichern · Abbrechen“ (only = the middle one).
 * Events: save, save-only, cancel. The default slot stands above the buttons (a commit line, a message).
 *
 * A · Git sichtbar (T-NAX6): the commit line a page puts in the slot (<code class="sk-commit">git commit -m "…"</code>)
 * becomes a field with Trinity's message to change; a changed one goes with the save (api.js commitNote). Below it
 * „Nicht dabei“: what else is changed in the project and stays out of this commit.
 */
const KIND = { new: 'add', changed: 'mod', removed: 'del' };

export default {
  props: {
    puzzle: { type: String, default: '' },
    id: { type: String, default: '' },
    input: { type: Object, required: true },
    dirty: Boolean,
    saving: Boolean,
    written: { type: Array, default: () => [] },
    hide: { type: Array, default: () => [] },
    only: Boolean,
    commit: { type: Boolean, default: true },
    files: { type: Array, default: null },
    errors: { type: Array, default: () => [] },
    label: { type: String, default: '' },
  },
  emits: ['save', 'save-only', 'cancel'],
  setup(props, { emit }) {
    const st = reactive({ rows: [], errors: [], warnings: [], asked: 0 });
    // the commit message: Trinity's suggestion from the slot's commit line, a field to change it
    const box = ref(null), suggest = ref(''), msg = ref(''), touched = ref(false);
    function readSuggest() {
      const c = box.value && box.value.querySelector('.sk-commit');
      const m = c ? /git commit -m "([\s\S]*)"\s*$/.exec(c.textContent.trim()) : null;
      const s = m ? m[1] : '';
      if (s !== suggest.value) { suggest.value = s; if (!touched.value) msg.value = s; }
    }
    onMounted(() => { readSuggest(); loadGit(); });
    onUpdated(readSuggest);
    const editMsg = e => { msg.value = e.target.value; touched.value = true; };
    function save() {
      const own = msg.value.trim();
      if (suggest.value && own && own !== suggest.value) commitNote.text = own;
      emit('save');
      touched.value = false;
    }
    watch(() => props.written, () => loadGit());
    // what else is changed in the project and does not go into this commit
    const outside = computed(() => {
      const mine = rows.value.map(r => r.path.split('\\').join('/'));
      return (git.dirty || []).filter(f => !mine.some(m => f === m || f.endsWith('/' + m) || m.endsWith('/' + f)));
    });
    const own = computed(() => Array.isArray(props.files));
    const rows = computed(() => (own.value
      ? props.files.map(f => (typeof f === 'string' ? { path: f, kind: 'mod' } : { path: f.path, kind: KIND[f.state] || (['add', 'mod', 'del'].includes(f.kind) ? f.kind : 'mod') })).filter(r => r.path)
      : st.rows));
    const errs = computed(() => (own.value ? props.errors.map((m, i) => ({ code: 'own' + i, message: m })) : st.errors));
    // „1 Datei“, „3 Dateien“: singular and plural from the count
    const line = computed(() => {
      if (props.written.length && !props.dirty) return props.written.length === 1 ? t('ds.chg.written.one') : t('shk.chg.written', { n: props.written.length });
      if (!props.dirty || !rows.value.length) return t('sk.chg.none');
      return rows.value.length === 1 ? t('sk.chg.one') : t('sk.chg.count', { n: rows.value.length });
    });
    let timer = null;
    async function ask() {
      if (own.value || !props.puzzle) return;
      const n = ++st.asked;
      try {
        const r = await api.puzzleCheck(props.puzzle, props.id, JSON.parse(JSON.stringify(props.input)));
        if (n !== st.asked) return;   // a newer question is on its way
        st.errors = r.ok ? [] : (r.errors || []);
        st.warnings = r.ok ? (r.warnings || []).filter(w => !props.hide.includes(w.code)) : [];
        st.rows = r.ok ? (r.files || []).filter(f => KIND[f.state]).map(f => ({ path: f.path, kind: KIND[f.state] })) : [];
      } catch { /* the next change asks again */ }
    }
    watch(() => [props.input, props.id], () => { clearTimeout(timer); timer = setTimeout(ask, 250); }, { deep: true, immediate: true });
    onBeforeUnmount(() => clearTimeout(timer));
    return { t, st, rows, errs, line, box, suggest, msg, editMsg, save, outside };
  },
  template: `
  <div ref="box" class="sk-chg" :class="{ 'gv-has': commit && dirty && suggest }" role="complementary" :aria-label="t('sk.chg.title')">
    <h5>{{ t('sk.chg.title') }}</h5>
    <p class="p" aria-live="polite">{{ line }}</p>
    <div v-if="written.length && !dirty" class="sk-tree"><div v-for="f in written" :key="f" class="sk-f mod"><span>{{ f }}</span></div></div>
    <div v-if="dirty && rows.length" class="sk-tree">
      <div v-for="r in rows" :key="r.path" class="sk-f" :class="r.kind"><span>{{ r.path }}</span><span class="tag">{{ t('sk.chg.' + r.kind) }}</span></div>
    </div>
    <p v-for="e in errs" :key="'e' + e.code" class="note bad" role="status">{{ e.message }}</p>
    <p v-for="w in st.warnings" :key="'w' + w.code + w.message" class="note">{{ w.message }}</p>
    <slot />
    <template v-if="commit && dirty && suggest">
      <label class="gv-lbl" :for="'gv-msg-' + (puzzle || 'x') + id">{{ t('gv.msg') }}</label>
      <input :id="'gv-msg-' + (puzzle || 'x') + id" class="inp mono gv-msg" :value="msg" spellcheck="false" @input="editMsg">
      <small class="hintline">{{ t('gv.msg.hint') }}</small>
    </template>
    <p v-if="commit && dirty && outside.length" class="note gv-out"><b>{{ t('gv.out') }}</b> {{ outside.length === 1 ? t('gv.out.one') : t('gv.out.n', { n: outside.length }) }} ({{ outside.slice(0, 3).join(', ') }}{{ outside.length > 3 ? ' …' : '' }})</p>
    <div class="share-btns" style="padding:0">
      <button class="btn primary" type="button" data-anleitung="change.save.commit" :disabled="!dirty || saving || !commit || errs.length > 0" @click="save">{{ label || t('share.save.commit') }}</button>
      <button v-if="only" class="btn" type="button" :disabled="!dirty || saving || errs.length > 0" @click="$emit('save-only')">{{ t('share.save.only') }}</button>
      <button class="btn" type="button" :disabled="saving" @click="$emit('cancel')">{{ t('ssk.cancel') }}</button>
    </div>
  </div>`,
};
