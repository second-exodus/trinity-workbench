import { reactive, computed, onMounted } from 'vue';
import PlatformUpdateHint from './PlatformUpdateHint.js';   // G: „Update auf vN“ on the card
import { t } from '../core/i18n.js';
import WeightPick from './WeightPick.js';
import WeightBadge from './WeightBadge.js';
import UsageBadge from './UsageBadge.js';
import PageHead from './PageHead.js';
import RegistryHint from './RegistryHint.js';
import RegistryEntry from './RegistryEntry.js';
import CommunityShareButton, { CommunityOrigin } from './CommunityShareButton.js';
import PuzzleSend from './PuzzleSend.js';
import CommunityHint from './CommunityHint.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ModeSeg from './ModeSeg.js';
import RuleEditor from './RuleEditor.js';
import ConfirmRow from './ConfirmRow.js';
import { api } from '../core/api.js';
import { app, openSettingsFrom } from '../core/store.js';
import { onLive, onShow } from '../core/live.js';
import { leaveOk } from '../core/leave.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleIconField from './PuzzleIconField.js';
import { mdToHtml } from '../core/tasks.js';

/**
 * Brain › Regelwerke (engine/lib/rules.js): the list, and one rule set — „Lesen“ shows where it
 * applies, its rules with their "Warum" and "Quelle", the examples, the sections no field knows (Markdown),
 * which AI systems get it and who uses it;
 * „Bearbeiten“ (top right, design standard H) is the rule editor right on the page (RuleEditor).
 * New rule sets, templates and the folder stay in Einstellungen › Regelwerke (SettingsRules).
 * A draft (status: draft, the old tag "draft", or open rules "- [ ] …") shows on top: ja / nein for the whole rule set (nein deletes it, asked
 * first) and per open rule, each committed. No AI gets a draft or an open rule (engine/lib/rules.js live, forAi).
 */

const KINDS = ['must', 'mustNot', 'write', 'comment'];
const SYSTEMS = ['claude', 'copilot', 'cursor'];

export default {
  components: { RegistryHint, RegistryEntry, CommunityShareButton, PuzzleSend, CommunityHint, PuzzleIcon, PuzzleIconField, PlatformUpdateHint, WeightPick, WeightBadge, UsageBadge, PageHead, SearchBar, StateLine, ModeSeg, RuleEditor, ConfirmRow },
  setup() {
    const st = reactive({ loading: true, error: '', list: [], dir: '', q: '', id: null, one: null, mode: 'read', msg: '', bad: false, busy: '', ask: '' });

    async function load() {
      try { const r = await api.rules(); st.list = r.rules; st.dir = r.dir; st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(async () => { if (st.mode === 'edit') return; await load(); if (st.id) open(st.id); });

    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      if (!q) return st.list;
      return st.list.filter(r => [r.name, r.description, r.when, r.applies.join(' '), (r.tags || []).join(' '), ...KINDS.flatMap(k => r.rules[k].map(x => x.text))].join(' ').toLowerCase().includes(q));
    });
    const hint = computed(() => [st.loading || st.error ? '' : (st.list.length === 1 ? t('ds.br.n.rules.one') : t('ds.br.n.rules', { n: st.list.length })), (st.dir || 'trinity-brain/rules') + '/'].filter(Boolean).join(' · '));

    async function open(id) {
      st.id = id;
      try { st.one = await api.ruleSet(id); } catch { st.one = st.list.find(r => r.id === id) || null; }
    }
    onShow('rules', id => { st.mode = 'read'; st.msg = ''; open(id); });
    function back() { st.id = null; st.one = null; st.mode = 'read'; st.msg = ''; }
    function newOne() { app.settingsRuleNew = true; openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.rules'), 'rules'); }
    // Lesen ↔ Bearbeiten: leaving an edited form asks first (core/leave.js)
    async function setMode(m) { if (m === 'read' && !(await leaveOk())) return; st.msg = ''; st.mode = m; }
    async function saved(id, msg) { await load(); st.mode = 'read'; await open(id); st.msg = msg; st.bad = false; }
    async function removed(msg) { back(); await load(); st.msg = msg; st.bad = false; }
    const sent = r => (r.targets || []).filter(x => x.on);
    // a draft: the open rules counted as engine/lib/rules.js openRules counts them (n)
    const openOf = r => { const out = []; for (const k of KINDS) for (const x of r.rules[k]) if (x.draft) out.push({ n: out.length, kind: k, text: x.text, source: x.source || '' }); return out; };
    // a draft rule set: status draft, or the old tag "draft" (engine/lib/rules.js isDraft)
    const isDraft = r => !!r && (r.status === 'draft' || (r.tags || []).some(g => g.toLowerCase() === 'draft'));
    const drafts = computed(() => st.list.filter(r => isDraft(r) || openOf(r).length));
    async function act(key, call, done) {
      st.busy = key;
      try {
        const r = await call();
        if (r && r.ok === false) { st.msg = ['open', 'missing', 'draft'].includes(r.error) ? t('rl.err.' + r.error) : t('ep.failed', { msg: r.error || '' }); st.bad = true; return; }
        st.msg = done(r); st.bad = false; st.ask = '';
        await load();
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }
    /** ja / nein for the whole draft rule set (nein deletes it: asked first in the row) */
    const approve = (r, yes) => act(r.id + ':set', () => api.ruleApprove(r.id, yes),
      x => (yes ? t('rl.draft.approved', { name: r.name, n: ((x.rules && x.rules.targets) || []).filter(y => y.on).length }) : t('rl.draft.dropped', { name: r.name })));
    /** ja / nein for one open rule, or for all that are left */
    const decide = (r, n, yes, all = false) => act(r.id + ':' + n, () => api.ruleDecide(r.id, n, yes, all),
      x => (x.open ? t('cv.draft.saved', { n: x.open }) : t('rl.draft.decided', { name: r.name })));
    return { t, st, KINDS, SYSTEMS, shown, hint, open, back, newOne, setMode, saved, removed, sent, mdToHtml, openOf, isDraft, drafts, approve, decide };
  },
  template: `
  <section class="ag rl">
    <template v-if="!st.id">
      <PageHead :title="t('rl.title')" :text="t('ds.br.rl.sub')" :hint="hint" />
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('rl.title') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
      <RegistryHint area="rules" data-anleitung="rules.registry" />
      <SearchBar class="ds-br-bar" data-anleitung="rules.search" anleitung="rules.add" v-model="st.q" :placeholder="t('rl.search')" :add="t('rl.add')" @add="newOne" />
      <!-- a draft: the whole rule set and its open rules, ja or nein each (a click saves and commits) -->
      <div v-for="r in drafts" :key="'d' + r.id" class="locks cv-draft">
        <h4>{{ t('rl.draft.h', { name: r.name }) }}<span>{{ t('rl.draft.sub') }}</span></h4>
        <div v-if="isDraft(r)" class="srow">
          <b>{{ t('rl.draft.set') }}</b><small>{{ t('rl.draft.set.hint') }}</small>
          <span class="ds-br-yn" role="group" :aria-label="r.name"><button class="btn sm" type="button" :disabled="!!st.busy" @click="approve(r, true)">{{ t('cv.yes') }}</button><button class="btn sm" type="button" :disabled="!!st.busy" :aria-expanded="String(st.ask === r.id)" @click="st.ask = r.id">{{ t('cv.no') }}</button></span>
        </div>
        <ConfirmRow v-if="st.ask === r.id" :question="t('rl.draft.ask', { name: r.name })" :busy="!!st.busy" @yes="approve(r, false)" @no="st.ask = ''" />
        <div v-for="x in openOf(r)" :key="x.n" class="srow">
          <b>{{ x.text }}</b><small>{{ t('rl.h.' + x.kind) }}<template v-if="x.source"> · {{ x.source }}</template></small>
          <span class="ds-br-yn" role="group" :aria-label="x.text"><button class="btn sm" type="button" :disabled="!!st.busy" @click="decide(r, x.n, true)">{{ t('cv.yes') }}</button><button class="btn sm" type="button" :disabled="!!st.busy" @click="decide(r, x.n, false)">{{ t('cv.no') }}</button></span>
        </div>
        <div class="q-row ds-br-draftfoot"><small class="hintline">{{ openOf(r).length ? t('rl.draft.note') : '' }}</small><span class="ds-br-acts"><button v-if="openOf(r).length > 1" class="btn" type="button" :disabled="!!st.busy" @click="decide(r, 0, true, true)">{{ t('cv.allYes') }}</button><button class="link" type="button" @click="open(r.id)">{{ t('cv.draft.read') }}</button></span></div>
      </div>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <div class="ag-list">
        <StateLine v-if="st.loading" loading />
        <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
        <StateLine v-else-if="!shown.length" :text="st.list.length ? t('rl.none') : t('rl.empty')" />
        <button v-for="r in shown" :key="r.id" type="button" class="ag-item ai pi-row" @click="open(r.id)"><PuzzleIcon kind="rules" :id="r.id" />
          <span class="ag-nm">{{ r.name }}<WeightBadge :k="'rule:' + r.id" /><UsageBadge :k="'rule:' + r.id" /><span class="ag-tag" :data-anleitung="r === shown[0] ? 'rules.applies' : null">{{ r.applies.length ? r.applies.join(', ') : t('rl.everywhere') }}</span><span class="ag-tag">{{ r.version }}</span><span v-for="g in (r.tags || [])" :key="g" class="ag-tag acc">{{ g }}</span><span v-if="isDraft(r)" class="ag-tag warn">{{ t('rl.draft.tag') }}</span><span v-else-if="openOf(r).length" class="ag-tag warn">{{ t('cv.draft.tag', { n: openOf(r).length }) }}</span></span>
          <span class="ag-pa" :data-anleitung="r === shown[0] ? 'rules.file' : null">{{ r.id }}/RULES.md</span>
          <PlatformUpdateHint kind="rules" :name="r.id" />
          <CommunityHint kind="rules" :name="r.id" />
          <span v-if="r.description" class="ag-tx">{{ r.description.split('\\n')[0] }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
          <span v-if="r.when" class="ag-tx quiet">{{ t('rl.when') }}: {{ r.when }}</span>
        </button>
      </div>
    </template>

    <template v-else-if="st.one">
      <PageHead :back="t('rl.title')" :text="st.one.description" @back="back">
        <template #pic><PuzzleIconField kind="rules" :id="st.id" :name="st.id" /></template>
        <template #title>{{ st.one.name }}<span class="ag-tag">{{ st.one.applies.length ? st.one.applies.join(', ') : t('rl.everywhere') }}</span><span v-for="g in (st.one.tags || [])" :key="g" class="ag-tag acc">{{ g }}</span></template>
        <span v-if="st.one.when" class="hintline">{{ t('rl.when') }}: {{ st.one.when }}</span>
        <span class="hintline"><code>{{ st.one.file }}</code></span>
        <template #actions><CommunityShareButton kind="rules" :name="st.id" /><PuzzleSend kind="rules" :name="st.id" local /><ModeSeg :mode="st.mode" @pick="setMode" /></template>
      </PageHead>
      <p v-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <template v-if="st.mode === 'read'">
        <p v-if="isDraft(st.one)" class="note" role="status">{{ t('rl.draft.read') }}</p>
        <div class="cv-read">
          <div v-for="k in KINDS.filter(k => st.one.rules[k].length)" :key="k" class="cv-part">
            <b>{{ t('rl.h.' + k) }}</b>
            <div class="md"><ul><li v-for="(r, i) in st.one.rules[k]" :key="i"><span v-if="r.draft" class="ag-tag warn">{{ t('rl.draft.rule') }}</span> {{ r.text }} <small v-if="r.why" class="hintline">· {{ t('rl.why') }}: {{ r.why }}</small> <small v-if="r.source" class="hintline">· {{ t('rl.source') }}: <code>{{ r.source }}</code></small></li></ul></div>
          </div>
          <div v-if="st.one.good" class="cv-part"><b>{{ t('rl.h.good') }}</b><div class="md"><pre><code>{{ st.one.good }}</code></pre></div></div>
          <div v-if="st.one.bad" class="cv-part"><b>{{ t('rl.h.bad') }}</b><div class="md"><pre><code>{{ st.one.bad }}</code></pre></div></div>
          <!-- sections no field knows, as the file has them (Markdown) -->
          <div v-for="(x, i) in (st.one.sections || [])" :key="'s' + i" class="cv-part"><b v-if="x.title">{{ x.title }}</b><div class="md" v-html="mdToHtml(x.text)"></div></div>
          <div class="cv-part">
            <b>{{ t('rl.targets') }}</b>
            <div class="ag-chips"><span v-for="x in sent(st.one)" :key="x.system" class="ag-tag">{{ t('rl.sys.' + x.system) }} · {{ x.path }}<template v-if="x.adopt"> · {{ t('rl.adopted') }}</template><template v-else-if="x.host"> · {{ t('rl.host.short') }}</template></span><span v-if="!sent(st.one).length" class="hintline">–</span></div>
          </div>
          <div class="cv-part">
            <b>{{ t('rl.usedBy') }}</b>
            <div class="ag-chips"><span v-for="u in (st.one.usedBy || [])" :key="u.kind + u.name" class="ag-tag">{{ u.name }} · {{ t('rl.kindOf.' + u.kind) }}</span><span v-if="!(st.one.usedBy || []).length" class="hintline">{{ t('rl.usedBy.none') }}</span></div>
          </div>
        </div>
        <WeightPick :item="'rule:' + st.id" />
        <RegistryEntry block area="rules" :name="st.one.name" :file="st.one.file" :point="'rule:' + st.id" />
      </template>
      <RuleEditor v-else :was="st.id" bare @saved="saved" @removed="removed" @close="setMode('read')" />
    </template>
  </section>`,
};
