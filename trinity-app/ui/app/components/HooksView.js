import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, openSettingsFrom } from '../core/store.js';
import PageHead from './PageHead.js';
import RegistryHint from './RegistryHint.js';
import RegistryEntry from './RegistryEntry.js';
import CommunityShareButton, { CommunityOrigin } from './CommunityShareButton.js';
import PuzzleSend from './PuzzleSend.js';
import CommunityHint from './CommunityHint.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ModeSeg from './ModeSeg.js';
import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useHookDelete } from '../core/delete.js';
import HookEditor from './HookEditor.js';
import { onLive, onShow } from '../core/live.js';
import { leaveOk } from '../core/leave.js';
import { sentence, oneLine, sourceName } from '../core/hooks.js';
import { mdToHtml } from '../core/tasks.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * Brain › Hooks (engine/lib/hooks.js): looking only, like Brain › Skills. The list in three
 * groups (always · at agents and skills · off) and one hook to read as a sentence; „Bearbeiten“
 * (top right, design standard H) is the hook's editor right on the page (HookEditor). New hooks,
 * sources, scripts and the folder stay in Einstellungen › Hooks.
 */

export default {
  components: { RegistryHint, RegistryEntry, CommunityShareButton, PuzzleSend, CommunityHint, PuzzleIcon, PuzzleIconField, PageHead, SearchBar, StateLine, ModeSeg, SegButton, DeleteAsk, HookEditor },
  setup() {
    const st = reactive({ loading: true, error: '', hooks: [], sources: [], q: '', id: null, one: null, mode: 'read', msg: '' });

    async function load() {
      try { const r = await api.hooks(); st.hooks = r.hooks; st.sources = r.sources; st.error = ''; }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(async () => { if (st.mode === 'edit') return; await load(); if (st.id) open(st.id); });

    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.hooks.filter(h => [h.name, h.description, oneLine(h, st.sources)].join(' ').toLowerCase().includes(q)) : st.hooks;
    });
    const groups = computed(() => [
      { key: 'always', items: shown.value.filter(h => h.on && h.scope === 'always') },
      { key: 'referenced', items: shown.value.filter(h => h.on && h.scope === 'referenced') },
      { key: 'off', items: shown.value.filter(h => !h.on) },
    ].filter(g => g.items.length));
    // where it works: the sources that are on; a source that is off is struck through
    const where = h => (h.sources || []).map(id => ({ id, name: sourceName(st.sources, id), on: !!(st.sources.find(s => s.id === id) || {}).on }));

    async function open(id) {
      st.id = id;
      try { st.one = await api.hookOne(id); } catch { st.one = st.hooks.find(h => h.id === id) || null; }
    }
    function back() { st.id = null; st.one = null; st.mode = 'read'; st.msg = ''; }
    onShow('hooks', id => { st.mode = 'read'; st.msg = ''; open(id); });
    function newOne() { app.settingsHookNew = true; openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.hooks'), 'hooks'); }
    // Lesen ↔ Bearbeiten: leaving an edited form asks first (core/leave.js)
    async function setMode(m) { if (m === 'read' && !(await leaveOk())) return; st.msg = ''; st.mode = m; }
    async function saved(id, msg) { await load(); st.mode = 'read'; await open(id); st.msg = msg; }
    async function removed(msg) { back(); await load(); st.msg = msg; }
    // Löschen in the head, next to „Lesen · Bearbeiten“; the same way as in the settings (core/delete.js)
    const hd = useHookDelete(() => st.one, (r, msg) => removed(msg));
    const hint = computed(() => (st.loading || st.error ? '' : st.hooks.length === 1 ? t('ds.br.n.hooks.one') : t('ds.br.n.hooks', { n: st.hooks.length })));
    const s = computed(() => (st.one ? sentence(st.one, st.sources) : null));
    const facts = computed(() => {
      if (!st.one) return '';
      const on = where(st.one).filter(x => x.on).map(x => x.name).join(', ') || '–';
      return t('hk.facts', { where: on, scope: t('hk.scope.' + st.one.scope), who: t('hk.for.' + st.one.for) });
    });
    return { hd, t, st, hint, groups, where, open, back, newOne, setMode, saved, removed, s, facts, oneLine, mdToHtml };
  },
  template: `
  <section class="ag cv">
    <template v-if="!st.id">
      <PageHead data-anleitung="hooks.head" :title="t('hk.title')" :text="t('hk.sub')" :hint="hint" />
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('hk.title') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
      <p v-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <RegistryHint data-anleitung="hooks.registry" area="hooks" />
      <SearchBar class="ds-br-bar" data-anleitung="hooks.search" v-model="st.q" :placeholder="t('hk.search')" :add="t('ds.br.hk.add')" anleitung="hooks.new" @add="newOne" />
      <div v-if="st.loading || st.error || !groups.length" class="ag-list">
        <StateLine v-if="st.loading" loading />
        <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
        <StateLine v-else :text="st.hooks.length ? t('hk.none') : t('hk.empty')" />
      </div>
      <template v-for="g in groups" :key="g.key">
        <div class="hk-grp" :data-anleitung="'hooks.group.' + g.key">{{ t('hk.grp.' + g.key) }}</div>
        <div class="ag-list">
          <button v-for="h in g.items" :key="h.id" type="button" class="ag-item ai pi-row" @click="open(h.id)"><PuzzleIcon kind="hooks" :id="h.id" />
            <span class="ag-nm">{{ h.name }}<span class="ag-tag" :class="{ acc: h.origin === 'trinity' }">{{ t('hk.origin.' + h.origin) }}</span></span>
            <span class="hk-sys" :data-anleitung="g === groups[0] && h === g.items[0] ? 'hooks.sources' : null"><i v-for="w in where(h)" :key="w.id" :class="{ off: !w.on }">{{ w.name }}</i></span>
            <CommunityHint kind="hooks" :name="h.id" />
            <span class="ag-tx">{{ oneLine(h, st.sources) }}</span><span v-if="!h.description" class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
          </button>
        </div>
      </template>
      <p v-if="groups.length" class="hintline">{{ t('hk.sys.hint') }}</p>
    </template>

    <template v-else-if="st.one && s">
      <PageHead :back="t('hk.title')" :text="st.one.description" @back="back">
        <template #pic><PuzzleIconField kind="hooks" :id="st.id" :name="st.id" /></template>
        <template #title>{{ st.one.name }}<span class="ag-tag" :class="{ acc: st.one.origin === 'trinity' }">{{ t('hk.origin.' + st.one.origin) }}</span><span v-if="!st.one.on" class="ag-tag">{{ t('hk.off') }}</span></template>
        <span class="hintline"><code>{{ st.one.file }}</code></span>
        <template #actions><CommunityShareButton v-if="st.one.origin !== 'trinity'" kind="hooks" :name="st.id" /><PuzzleSend v-if="st.one.origin !== 'trinity'" kind="hooks" :name="st.id" local /><SegButton v-if="hd.can" @click="hd.ask">{{ hd.label }}</SegButton><ModeSeg :mode="st.mode" @pick="setMode" /></template>
      </PageHead>
      <DeleteAsk :del="hd.del" :question="hd.question" :yes="hd.label" @yes="hd.run" />
      <p v-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <div v-if="st.mode === 'read'" class="cv-read">
        <div class="hk-say">
          <div><b>{{ t('hk.k.when') }}</b><span>{{ s.when }}</span></div>
          <div v-if="s.if"><b>{{ t('hk.k.if') }}</b><span>{{ s.if }}</span></div>
          <div><b>{{ t('hk.k.do') }}</b><span>{{ s.do }}</span></div>
          <div><b>{{ t('hk.k.err') }}</b><span>{{ s.onError }}</span></div>
        </div>
        <div v-if="st.one.notes" class="cv-part"><b>{{ t('shk.f.notes') }}</b><div class="md" v-html="mdToHtml(st.one.notes)"></div></div>
        <p class="hintline">{{ facts }}</p>
        <div v-if="(st.one.usedBy || []).length" class="cv-part">
          <b>{{ t('cv.usedBy') }}</b>
          <div class="ag-chips"><span v-for="u in st.one.usedBy" :key="u.kind + u.name" class="ag-tag">{{ u.name }} · {{ t('rl.kindOf.' + u.kind) }}</span></div>
        </div>
        <RegistryEntry block area="hooks" :name="st.one.name" :file="st.one.origin === 'trinity' ? '' : st.one.file" :point="st.one.origin === 'trinity' ? '' : 'hook:' + st.id" />
      </div>
      <HookEditor v-else :was="st.id" bare @saved="saved" @removed="removed" @close="setMode('read')" />
    </template>
  </section>`,
};
