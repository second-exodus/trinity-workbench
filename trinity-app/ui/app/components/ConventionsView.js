import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import WeightPick from './WeightPick.js';
import WeightBadge from './WeightBadge.js';
import UsageBadge from './UsageBadge.js';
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
import ConventionEditor from './ConventionEditor.js';
import ConfirmRow from './ConfirmRow.js';
import { onLive, onShow } from '../core/live.js';
import { leaveOk } from '../core/leave.js';
import { mdToHtml } from '../core/tasks.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * Brain › Konventionen (engine/lib/conventions.js): the list, and one convention — „Lesen“ shows its
 * parts, where it applies (everywhere, its paths with the files they match, or only where it is named) and who keeps it; „Bearbeiten“ (top right, design standard H) is the editor right on the page
 * (ConventionEditor). New conventions, templates and the folder stay in Einstellungen › Konventionen.
 * A draft (open rules "- [ ] …", written by the conventions reader) shows on top: ja / nein per rule, committed;
 * a rule's level ("· level: must", conventions.splitRule) shows as a tag next to it. A draft convention (status: draft)
 * gets one more row for the whole convention: ja → it applies, nein → it is deleted (asked first); it goes to no AI until then.
 */

export default {
  components: { RegistryHint, RegistryEntry, CommunityShareButton, PuzzleSend, CommunityHint, PuzzleIcon, PuzzleIconField, WeightPick, WeightBadge, UsageBadge, PageHead, SearchBar, StateLine, ModeSeg, ConventionEditor, ConfirmRow },
  setup() {
    const st = reactive({ loading: true, error: '', list: [], dir: '', q: '', id: null, one: null, mode: 'read', busy: '', msg: '', bad: false, ask: '' });

    async function load() {
      try { const r = await api.conventions(); st.list = r.conventions; st.dir = r.dir; st.error = ''; }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(async () => { if (st.mode === 'edit') return; await load(); if (st.id) open(st.id); });

    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.list.filter(c => [c.name, c.description, (c.tags || []).join(' '), ...c.parts.map(p => p.title + ' ' + p.text)].join(' ').toLowerCase().includes(q)) : st.list;
    });
    async function open(id) {
      st.id = id;
      try { st.one = await api.conventionOne(id); } catch { st.one = st.list.find(c => c.id === id) || null; }
    }
    function back() { st.id = null; st.one = null; st.mode = 'read'; st.msg = ''; }
    // the files its paths match: the first ones come with the convention, „Alle zeigen“ asks for every one
    async function allFiles() { try { const r = await api.conventionOne(st.id, true); if (st.one && r.id === st.one.id) st.one.code = r.code; } catch { /* the first ones stay */ } }
    const where = c => (c.everywhere ? 'everywhere' : (c.applies || []).length ? 'files' : 'used');
    const matched = code => (code ? code.found.filter(x => !x.missing).length + code.more : 0);
    function newOne() { app.settingsConventionNew = true; openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.conventions'), 'conventions'); }
    onShow('conventions', id => { st.mode = 'read'; st.msg = ''; open(id); });
    // Lesen ↔ Bearbeiten: leaving an edited form asks first (core/leave.js)
    async function setMode(m) { if (m === 'read' && !(await leaveOk())) return; st.msg = ''; st.mode = m; }
    async function saved(id, msg) { await load(); st.mode = 'read'; await open(id); st.msg = msg; st.bad = false; }
    async function removed(msg) { back(); await load(); st.msg = msg; st.bad = false; }
    const hint = computed(() => [st.loading || st.error ? '' : (st.list.length === 1 ? t('ds.br.n.conv.one') : t('ds.br.n.conv', { n: st.list.length })), (st.dir || 'trinity-brain/conventions') + '/'].filter(Boolean).join(' · '));
    const isDraft = c => !!c && c.status === 'draft';
    const drafts = computed(() => st.list.filter(c => isDraft(c) || (c.open || []).length));
    /** ja / nein for a whole draft convention: ja → it applies, nein (asked first) → it is deleted, git keeps it */
    async function approve(c, yes) {
      st.busy = c.id + ':set'; st.ask = '';
      try {
        const r = await api.conventionApprove(c.id, yes);
        if (r.ok === false) { st.msg = t('cv.err.' + (r.error === 'missing' ? 'missing' : 'other')); st.bad = true; return; }
        st.msg = yes ? t('cv.draft.approved', { name: c.name }) : t('rl.draft.dropped', { name: c.name }); st.bad = false;
        if (!yes && st.id === c.id) back();
        await load();
        if (yes && st.id === c.id) await open(c.id);
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }
    /** ja / nein for one open rule of a draft, or for all that are left */
    async function decide(c, n, yes, all = false) {
      st.busy = c.id + ':' + n;
      try {
        const r = await api.conventionDecide(c.id, n, yes, all);
        if (r.ok === false) { st.msg = t('cv.err.' + r.error); st.bad = true; return; }
        st.msg = (r.convention.open || []).length ? t('cv.draft.saved', { n: r.convention.open.length }) : t('cv.draft.done', { name: c.name }); st.bad = false;
        await load();
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }
    return { t, st, hint, shown, open, back, newOne, setMode, saved, removed, mdToHtml, drafts, decide, approve, isDraft, allFiles, where, matched };
  },
  template: `
  <section class="ag cv">
    <template v-if="!st.id">
      <PageHead data-anleitung="conventions.head" :title="t('cv.title')" :text="t('ds.br.cv.sub')" :hint="hint" />
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('cv.title') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
      <RegistryHint area="conventions" />
      <SearchBar class="ds-br-bar" data-anleitung="conventions.search" v-model="st.q" :placeholder="t('cv.search')" :add="t('ds.br.cv.add')" anleitung="conventions.new" @add="newOne" />
      <!-- a draft: its open rules, ja or nein each (a click saves and commits) -->
      <div v-for="c in drafts" :key="'d' + c.id" class="locks cv-draft">
        <h4>{{ t('cv.draft', { name: c.name }) }}<span>{{ c.open.length ? t('cv.draft.sub', { n: c.open.length }) : t('rl.draft.sub') }}</span></h4>
        <div v-if="isDraft(c)" class="srow">
          <b>{{ t('cv.draft.set') }}</b><small>{{ t('cv.draft.set.hint') }}</small>
          <span class="ds-br-yn" role="group" :aria-label="c.name"><button class="btn sm" type="button" :disabled="!!st.busy" @click="approve(c, true)">{{ t('cv.yes') }}</button><button class="btn sm" type="button" :disabled="!!st.busy" :aria-expanded="String(st.ask === c.id)" @click="st.ask = c.id">{{ t('cv.no') }}</button></span>
        </div>
        <ConfirmRow v-if="st.ask === c.id" :question="t('cv.draft.ask', { name: c.name })" :busy="!!st.busy" @yes="approve(c, false)" @no="st.ask = ''" />
        <div v-for="r in c.open" :key="r.n" class="srow">
          <b>{{ r.text }}<span v-if="r.level" class="ag-tag acc">{{ r.level }}</span></b><small v-if="r.source">{{ r.source }}</small>
          <span class="ds-br-yn" role="group" :aria-label="r.text"><button class="btn sm" type="button" :disabled="!!st.busy" @click="decide(c, r.n, true)">{{ t('cv.yes') }}</button><button class="btn sm" type="button" :disabled="!!st.busy" @click="decide(c, r.n, false)">{{ t('cv.no') }}</button></span>
        </div>
        <div class="q-row ds-br-draftfoot"><small class="hintline">{{ c.open.length ? t('cv.draft.note') : '' }}</small><span class="ds-br-acts"><button v-if="c.open.length" class="btn" type="button" :disabled="!!st.busy" @click="decide(c, 0, true, true)">{{ t('cv.allYes') }}</button><button class="link" type="button" @click="open(c.id)">{{ t('cv.draft.read') }}</button></span></div>
      </div>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <div class="ag-list" data-anleitung="conventions.list">
        <StateLine v-if="st.loading" loading />
        <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
        <StateLine v-else-if="!shown.length" :text="st.list.length ? t('cv.none') : t('cv.empty')" />
        <button v-for="c in shown" :key="c.id" type="button" class="ag-item ai pi-row" @click="open(c.id)"><PuzzleIcon kind="conventions" :id="c.id" />
          <span class="ag-nm">{{ c.name }}<WeightBadge :k="'convention:' + c.id" /><UsageBadge :k="'convention:' + c.id" /><span v-for="g in (c.tags || [])" :key="g" class="ag-tag acc">{{ g }}</span><span v-if="isDraft(c)" class="ag-tag warn" :title="t('cv.draft.whole')">{{ t('rl.draft.tag') }}</span><span v-if="where(c) !== 'used'" class="ag-tag" :title="t('cv.where.' + where(c))">{{ t('cv.tag.' + where(c)) }}</span><span v-if="(c.open || []).length" class="ag-tag warn">{{ t('cv.draft.tag', { n: c.open.length }) }}</span></span>
          <span class="ag-pa">{{ c.id }}/CONVENTION.md</span>
          <CommunityHint kind="conventions" :name="c.id" />
          <span v-if="c.description" class="ag-tx">{{ c.description }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
        </button>
      </div>
    </template>

    <template v-else-if="st.one">
      <PageHead :back="t('cv.title')" :text="st.one.description" @back="back">
        <template #pic><PuzzleIconField kind="conventions" :id="st.id" :name="st.id" /></template>
        <template #title>{{ st.one.name }}<span v-for="g in (st.one.tags || [])" :key="g" class="ag-tag acc">{{ g }}</span></template>
        <span class="hintline"><code>{{ st.one.file }}</code></span>
        <template #actions><CommunityShareButton kind="conventions" :name="st.id" /><PuzzleSend kind="conventions" :name="st.id" local /><ModeSeg :mode="st.mode" @pick="setMode" /></template>
      </PageHead>
      <p v-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <p v-if="isDraft(st.one)" class="note" role="status">{{ t('cv.draft.whole') }}</p>
      <template v-if="st.mode === 'read'">
      <div class="cv-read">
        <div v-for="(p, i) in st.one.parts" :key="i" class="cv-part">
          <b v-if="p.title">{{ p.title }}</b>
          <div class="md" v-html="mdToHtml(p.text)"></div>
        </div>
        <div class="cv-part">
          <b>{{ t('cv.where') }}</b>
          <p class="hintline">{{ t('cv.where.' + where(st.one)) }}</p>
          <div v-if="where(st.one) === 'files'" class="ag-chips"><code v-for="g in st.one.applies" :key="g" class="ag-tag">{{ g }}</code></div>
          <div v-if="where(st.one) === 'files' && st.one.code" class="md-rl">
            <small class="hintline">{{ t('cv.where.n', { n: matched(st.one.code) }) }}</small>
            <div v-for="f in st.one.code.found" :key="f.rel"><code>{{ f.rel }}</code><span v-if="f.sentence">{{ f.sentence }}</span><span v-else-if="f.missing" class="ag-tag warn" :title="t('reg.notFound.why')">{{ t('reg.notFound') }}</span></div>
            <span v-if="st.one.code.more">{{ t('reg.andMore', { n: st.one.code.more }) }} · <button class="link" type="button" @click="allFiles">{{ t('reg.showAll') }}</button></span>
          </div>
        </div>
        <div class="cv-part">
          <b>{{ t('cv.usedBy') }}</b>
          <div class="ag-chips"><span v-for="u in (st.one.usedBy || [])" :key="u.kind + u.name" class="ag-tag">{{ u.name }} · {{ t('rl.kindOf.' + u.kind) }}</span><span v-if="!(st.one.usedBy || []).length" class="hintline">{{ t('cv.usedBy.none') }}</span></div>
        </div>
      </div>
      <WeightPick :item="'convention:' + st.id" />
      <RegistryEntry block area="conventions" :name="st.one.name" :file="st.one.file" :point="'conv:' + st.id" />
      </template>
      <ConventionEditor v-else :was="st.id" bare @saved="saved" @removed="removed" @close="setMode('read')" />
    </template>
  </section>`,
};
