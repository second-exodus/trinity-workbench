import { reactive, computed, onMounted } from 'vue';
import WeightPick from './WeightPick.js';
import PuzzleFields from './PuzzleFields.js';
import ChangePanel from './ChangePanel.js';
import PageHead from './PageHead.js';
import ConfirmRow from './ConfirmRow.js';
import SegButton from './SegButton.js';
import { usedLine } from '../core/delete.js';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * The editor of one convention, used by Einstellungen › Konventionen and, with `bare`, right on
 * Brain › Konventionen („Lesen · Bearbeiten“): „Aus Vorlage“ and the id first (new only: empty = from the
 * name, an existing one keeps its id), then name, tags, description, where it applies (everywhere, paths), parts. The form is built from the description the AI gets (PuzzleFields); next to it
 * what saving would change (ChangePanel). Saving commits (or „Nur speichern“), it never pushes.
 * Entfernen asks first (ConfirmRow).
 *
 *   was        the convention being changed; '' = a new one
 *   backName   the name „‹ Zurück“ goes to (the page it was opened from)
 *   bare       no head of its own: the page shows the convention's head; „Konvention entfernen“ stands above the form
 * Events: saved (id, message), removed (message), close.
 */
const clone = x => JSON.parse(JSON.stringify(x));
const blank = () => ({ id: '', name: '', description: '', tags: [], applies: [], everywhere: false, parts: [{ title: '', text: '' }] });

export default {
  components: { PuzzleIconField, WeightPick, PuzzleFields, ChangePanel, PageHead, ConfirmRow, SegButton },
  props: {
    was: { type: String, default: '' },
    bare: Boolean,
    backName: { type: String, default: '' },
  },
  emits: ['saved', 'removed', 'close'],
  setup(props, { emit }) {
    const st = reactive({ list: [], templates: [], dir: '', form: null, cur: null, was: props.was || null, from: '',
      msg: '', bad: false, dirty: false, touched: false, saving: false, ask: false, busy: false });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    // a form the person changed says so (core/leave.js)
    useUnsaved(() => st.touched && st.dirty);
    const forget = () => { st.touched = false; };   // leaving was answered: no second question

    async function load() {
      const [c, tp, form] = await Promise.all([api.conventions(), api.conventionTemplates(), api.puzzleExplain('conventions')]);
      st.list = c.conventions; st.dir = c.dir; st.templates = tp.templates; st.form = form;
    }
    onMounted(async () => {
      try { await load(); } catch (e) { say(t('ep.failed', { msg: e.message }), true); }
      const c = st.was && st.list.find(x => x.id === st.was);
      if (c) { st.cur = clone({ name: c.name, description: c.description, tags: c.tags || [], applies: c.applies || [], everywhere: !!c.everywhere, parts: c.parts.length ? c.parts : [{ title: '', text: '' }] }); return; }
      st.cur = blank(); st.was = null; st.dirty = true;
    });
    const pathOf = c => (c.file || ((st.dir || 'trinity-brain/conventions') + '/' + c.id + '/'));

    function changed() { st.dirty = true; st.touched = true; }
    /** "Aus Vorlage": the parts of a template (empty), or everything of another convention but its name. */
    function useFrom(v) {
      st.from = v;
      const [kind, id] = v.split(':');
      if (kind === 'tpl') { const x = st.templates.find(p => p.id === id); if (x) st.cur.parts = x.parts.map(p => ({ title: p.title, text: '' })); }
      else if (kind === 'copy') { const x = st.list.find(p => p.id === id); if (x) Object.assign(st.cur, { description: x.description, tags: [...(x.tags || [])], applies: [...(x.applies || [])], everywhere: !!x.everywhere, parts: clone(x.parts) }); }
      else st.cur.parts = [{ title: '', text: '' }];
      changed();
    }
    async function save(commit = true) {
      st.saving = true;
      try {
        const r = await api.conventionSave(st.cur, st.was, commit);
        if (!r.ok) return say(t('cv.err.' + (['name', 'exists', 'id', 'outside'].includes(r.error) ? r.error : 'other')), true);
        st.was = r.convention.id; st.dirty = false; st.touched = false;
        say(commit ? t('cv.saved') + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '') : t('tf.saved.local'));
        try { await load(); } catch { /* the list comes back with the next look */ }
        emit('saved', st.was, st.msg);
      } catch (e) { say(t('ep.failed', { msg: e.message }), true); } finally { st.saving = false; }
    }
    // Entfernen asks first in the row; only „Entfernen“ there removes and commits
    const askText = computed(() => t('ep.rl.ask.conv', { name: st.cur.name || st.was }) + usedLine(st.users || []));
    async function askRemove() {
      st.users = [];
      try { st.users = (await api.references('convention', st.was)).users || []; } catch { /* asks without the names */ }
      st.ask = true;
    }
    async function remove() {
      if (!st.was) return;
      st.busy = true;
      try {
        const r = await api.conventionRemove(st.was);
        if (r && r.ok === false) { st.ask = false; return say(t('ep.failed', { msg: r.error || '' }), true); }
        forget();
        emit('removed', t('ep.rl.removed'));
      } catch (e) { st.ask = false; say(t('ep.failed', { msg: e.message }), true); } finally { st.busy = false; }
    }
    async function cancel() { if (await leaveOk()) { forget(); emit('close'); } }
    function back() { forget(); emit('close'); }   // BackLink has asked already
    return { askText, askRemove, t, st, pathOf, changed, useFrom, save, remove, cancel, back };
  },
  template: `
  <div v-if="st.cur" :class="bare ? 'ep-stack' : 'ep-sub'">
    <PageHead v-if="!bare" :title="st.was ? st.cur.name || st.was : t('ep.rl.new.conv')" :hint="st.was ? pathOf(st.list.find(c => c.id === st.was) || { id: st.was }) : ''" :back="backName" @back="back">
      <template v-if="st.was" #pic><PuzzleIconField kind="conventions" :id="st.was" :name="st.was" /></template>
      <template #actions><SegButton v-if="st.was" @click="askRemove">{{ t('ds.delete') }}</SegButton></template>
    </PageHead>
    <div v-else-if="st.was" class="ds-br-rmrow"><button class="btn" type="button" :aria-expanded="String(st.ask)" @click="askRemove">{{ t('ds.br.cv.remove') }}</button></div>
    <ConfirmRow v-if="st.ask" :question="askText" :busy="st.busy" @yes="remove" @no="st.ask = false" />
    <div class="ep-ed">
      <div class="ep-stack">
        <div v-if="!st.was" class="locks">
          <h4>{{ t('ep.rl.from.h') }}</h4>
          <div class="q-row"><label class="q-l" for="scv-from">{{ t('scv.from') }}</label>
            <select id="scv-from" class="inp" :value="st.from" @change="useFrom($event.target.value)">
              <option value="">{{ t('scv.from.none') }}</option>
              <option v-for="x in st.templates" :key="'t' + x.id" :value="'tpl:' + x.id">{{ x.name }}</option>
              <option v-for="x in st.list" :key="'c' + x.id" :value="'copy:' + x.id">{{ t('scv.from.copy', { name: x.name }) }}</option>
            </select><small class="hintline">{{ t('ep.rl.from.conv.hint') }}</small></div>
          <div class="q-row"><label class="q-l" for="scv-id">{{ t('cv.f.id') }}</label>
            <input id="scv-id" v-model.trim="st.cur.id" class="inp" autocomplete="off" spellcheck="false" :placeholder="t('cv.f.id.ph')" @input="changed"><small class="hintline">{{ t('cv.f.id.hint') }}</small></div>
        </div>
        <PuzzleFields v-if="st.form" puzzle="conventions" :description="st.form" :model="st.cur" :title="t('ep.rl.box.conv')" @change="changed" />
        <div v-if="st.was && !bare" class="locks"><h4>{{ t('ep.rl.box.links') }}</h4><div class="q-row"><WeightPick :item="'convention:' + st.was" /></div></div>
      </div>
      <ChangePanel puzzle="conventions" :id="st.was || ''" :input="st.cur" :dirty="st.dirty" :saving="st.saving" only @save="save(true)" @save-only="save(false)" @cancel="cancel">
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
