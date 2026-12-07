import { reactive, computed, watch, onMounted, nextTick, ref } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { onLive, onShow } from '../core/live.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import { loadCommands } from '../core/commands.js';
import { Icon } from './Icon.js';
import PageHead from './PageHead.js';
import RegistryHint from './RegistryHint.js';
import RegistryEntry from './RegistryEntry.js';
import SearchBar from './SearchBar.js';
import StateLine from './StateLine.js';
import ModeSeg from './ModeSeg.js';
import SegButton from './SegButton.js';
import ConfirmRow from './ConfirmRow.js';
import ChangePanel from './ChangePanel.js';
import CommunityShareButton from './CommunityShareButton.js';
import CommunityHint from './CommunityHint.js';
import PuzzleSend from './PuzzleSend.js';

/**
 * Brain › Prompts (engine/lib/prompts.js; design entwicklung/design/vorlagen.html): requests to the AI that are needed
 * often. The list (name, what for, gaps, the call in the chat) with what already lies in the project for Copilot or
 * Claude („Gefunden im Projekt“, taken over with one click); one prompt to read (Übersicht, Roh, Für die KI) or — with
 * „Bearbeiten“ — to change: name, what for, the text with its gaps marked, the gaps found in the text with what
 * belongs into each and a default, and the files that let every AI find it. Saving goes through the ChangePanel, which
 * asks the same check the AI gets (puzzle „prompts“).
 * A prompt of the team is shared like every puzzle: with trinity-community (CommunityShareButton; it gets a folder of
 * its own then) and sent or shared in trinity-internal (PuzzleSend, the share screen).
 * The chat hands a sent message over as a new prompt (app.promptDraft, „Als Prompt speichern“).
 */
const GAP = /\{\{\s*([\p{L}\p{N}][\p{L}\p{N}_-]{0,40})\s*\}\}/gu;
const gapsOf = text => { const out = []; for (const m of String(text || '').matchAll(GAP)) if (!out.includes(m[1])) out.push(m[1]); return out; };
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
/** The text with every gap marked — the same letters, so it can lie exactly behind the field it mirrors. */
const marked = text => esc(text).replace(GAP, m => `<mark class="pmt-gap">${m}</mark>`) + '\n';

export default {
  components: { Icon, PageHead, RegistryHint, RegistryEntry, SearchBar, StateLine, ModeSeg, SegButton, ConfirmRow, ChangePanel, CommunityShareButton, CommunityHint, PuzzleSend },
  setup() {
    const st = reactive({ loading: true, error: '', list: [], found: [], dir: '', q: '', name: null, mode: 'read', tab: 'overview', raw: '', form: null, was: '', meta: {}, start: '', saving: false, msg: '', bad: false, ask: false, busy: '' });
    const area = ref(null);

    function take(r) { st.list = r.prompts || []; st.found = r.found || []; st.dir = r.dir || ''; }
    async function load() {
      try { take(await api.prompts()); st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    const one = computed(() => st.list.find(p => p.name === st.name) || null);
    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.list.filter(p => [p.name, p.description, p.body].join(' ').toLowerCase().includes(q)) : st.list;
    });
    const hint = computed(() => [st.loading || st.error ? '' : t(st.list.length === 1 ? 'pmt.n.one' : 'pmt.n', { n: st.list.length }), (st.dir || 'trinity-brain/prompts') + '/'].filter(Boolean).join(' · '));

    // ── the form: the gaps follow the text, what was said about a gap stays while it is there ──
    function known() { if (st.form) for (const n of gapsOf(st.form.body)) if (!st.meta[n]) st.meta[n] = { name: n, description: '', default: '' }; }
    watch(() => st.form && st.form.body, known);
    const gaps = computed(() => (st.form ? gapsOf(st.form.body).filter(n => st.meta[n]).map(n => st.meta[n]) : []));
    const input = computed(() => (st.form ? { name: st.form.name, description: st.form.description, body: st.form.body, placeholders: gaps.value.map(g => ({ ...g })) } : {}));
    const dirty = computed(() => !!st.form && JSON.stringify(input.value) !== st.start);
    useUnsaved(() => st.mode === 'edit' && dirty.value);
    function grow() { const el = area.value; if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; } }
    function edit(p, draft) {
      st.meta = {};
      for (const g of (p ? p.gaps : [])) st.meta[g.name] = { ...g };
      st.form = { name: p ? p.name : '', description: p ? p.description : '', body: p ? p.body : (draft || '') };
      known();
      st.was = p ? p.name : '';
      st.mode = 'edit'; st.msg = ''; st.ask = false;
      // a new one starts from nothing, so a text handed over from the chat counts as a change
      st.start = JSON.stringify(p ? input.value : { name: '', description: '', body: '', placeholders: [] });
      nextTick(grow);
    }
    async function newOne(draft = '') { if (st.mode === 'edit' && !(await leaveOk())) return; st.name = ''; edit(null, draft); }
    async function open(name) {
      st.name = name; st.mode = 'read'; st.tab = 'overview'; st.form = null; st.msg = ''; st.ask = false;
      if (!one.value) await load();
    }
    async function back() { if (st.mode === 'edit' && !(await leaveOk())) return; st.name = null; st.form = null; st.mode = 'read'; st.msg = ''; st.ask = false; }
    async function setMode(m) {
      if (m === 'read') { if (!(await leaveOk())) return; if (!st.was) return back(); st.form = null; st.mode = 'read'; return; }
      if (one.value) edit(one.value);
    }
    async function pickTab(tb) {
      if (!one.value) return;   // a new prompt has only its form
      if (st.mode === 'edit' && !(await leaveOk())) return;
      st.form = null; st.mode = 'read'; st.tab = tb;
      if (tb === 'raw') { try { st.raw = (await api.promptOne(st.name)).prompt.text; } catch (e) { st.raw = e.message; } }
    }
    async function save(commit) {
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.promptSave({ name: st.form.name, description: st.form.description, body: st.form.body, gaps: gaps.value }, st.was, commit);
        if (!r.ok) { st.msg = (r.problems || []).map(p => t('pmt.err.' + p.code, { file: p.file || '', name: st.form.name })).join(' ') || r.error || ''; st.bad = true; return; }
        take(r); loadCommands();
        st.form = null; st.mode = 'read'; st.tab = 'overview'; st.name = r.name;
        st.msg = t(r.committed ? 'pmt.saved.committed' : 'pmt.saved');
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.saving = false; }
    }
    async function remove() {
      st.busy = 'remove';
      try {
        const name = st.name, r = await api.promptRemove(name);
        if (!r.ok) { st.msg = r.error || ''; st.bad = true; return; }
        take(r); loadCommands();
        st.name = null; st.ask = false; st.msg = t('pmt.removed', { name }); st.bad = false;
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }
    async function adopt(f) {
      st.busy = f.file; st.msg = '';
      try {
        const r = await api.promptAdopt(f.file);
        if (!r.ok) { st.msg = (r.problems || []).map(p => t('pmt.err.' + p.code, { file: p.file || f.file, name: f.name })).join(' ') || r.error || ''; st.bad = true; return; }
        take(r); loadCommands();
        st.msg = t('pmt.adopted', { name: r.name }); st.bad = false;
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = ''; }
    }

    // „Als Prompt speichern“ in the chat: the sent message is the text of a new prompt
    function fromChat() { const d = app.promptDraft; if (!d) return; app.promptDraft = null; newOne(d.body || ''); }
    onMounted(async () => { await load(); fromChat(); });
    watch(() => app.promptDraft, fromChat);
    onLive(() => { if (st.mode !== 'edit') load(); });
    onShow('prompts', name => { if (st.mode !== 'edit') open(String(name || '').replace(/^\//, '')); });

    const systemName = k => ({ claude: 'Claude', copilot: 'GitHub Copilot', cursor: 'Cursor' }[k] || k);
    return { t, st, area, one, shown, hint, gaps, input, dirty, grow, marked, newOne, open, back, setMode, pickTab, save, remove, adopt, systemName };
  },
  template: `
  <section class="ag pmt">
    <template v-if="st.name === null">
      <PageHead data-anleitung="prompts.head" :title="t('home.nav.prompts')" :text="t('pmt.sub')" :hint="hint" />
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('home.nav.prompts') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
      <RegistryHint area="prompts" />
      <SearchBar class="ds-br-bar" data-anleitung="prompts.search" v-model="st.q" :placeholder="t('pmt.search')" :add="t('pmt.add')" anleitung="prompts.new" @add="newOne()" />
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <div class="ag-list" data-anleitung="prompts.list">
        <StateLine v-if="st.loading" loading />
        <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
        <StateLine v-else-if="!shown.length" :text="st.list.length ? t('pmt.none') : t('pmt.empty')" />
        <button v-for="p in shown" :key="p.name" type="button" class="ag-item ai pi-row" @click="open(p.name)"><span class="pi-ic none" aria-hidden="true"><Icon name="prompts" /></span>
          <span class="ag-nm">{{ p.name }}<span v-if="p.scope === 'me'" class="ag-tag">{{ t('pmt.onlyMe') }}</span></span>
          <span class="ag-pa pmt-call"><b class="cmd-chip">/{{ p.name }}</b></span>
          <CommunityHint v-if="p.scope === 'team'" kind="prompts" :name="p.name" />
          <span v-if="p.description" class="ag-tx">{{ p.description }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
          <span v-if="p.gaps.length" class="ag-chips pmt-chips"><span v-for="g in p.gaps" :key="g.name" class="pmt-gap">{{ '{' + '{' + g.name + '}' + '}' }}</span></span>
        </button>
      </div>
      <div v-if="st.found.length" class="locks pmt-found">
        <h4><b>{{ t('pmt.found') }}</b><span>{{ t('pmt.found.sub') }}</span></h4>
        <div v-for="f in st.found" :key="f.file" class="pmt-frow"><code class="sk-path">{{ f.file }}</code><span class="hintline">{{ t('pmt.found.for', { system: systemName(f.system) }) }}</span><button class="btn sm" type="button" :disabled="!!st.busy" @click="adopt(f)">{{ t('pmt.adopt') }}</button></div>
        <p class="hintline pmt-pad">{{ t('pmt.found.hint') }}</p>
      </div>
    </template>

    <template v-else>
      <PageHead :back="t('home.nav.prompts')" :text="st.form ? st.form.description : (one ? one.description : '')" @back="back">
        <template #pic><span class="pi-hw"><span class="pi-hp pmt-pic"><span class="pi-ic none" aria-hidden="true"><Icon name="prompts" /></span></span></span></template>
        <template #title>{{ (st.form ? st.form.name : st.name) || t('pmt.new') }}<span v-if="one && one.scope === 'me'" class="ag-tag">{{ t('pmt.onlyMe') }}</span></template>
        <span v-if="one" class="hintline"><code>{{ one.file }}</code></span>
        <template v-if="one && one.scope === 'team' && st.mode === 'read'" #actions><CommunityShareButton kind="prompts" :name="one.name" /><PuzzleSend kind="prompts" :name="one.name" local /></template>
      </PageHead>
      <div class="ds-br-tabrow">
        <div class="vtabs" role="tablist">
          <button v-for="tb in (st.was || one ? ['overview', 'raw', 'ai'] : ['overview'])" :key="tb" class="vt" type="button" role="tab" :aria-selected="String(st.tab === tb)" @click="pickTab(tb)">{{ tb === 'ai' ? t('rgy.forAi') : t('sk.tab.' + tb) }}</button>
        </div>
        <span class="ds-br-acts">
          <SegButton v-if="one && st.mode === 'read'" @click="st.ask = true">{{ t('ds.delete') }}</SegButton>
          <ModeSeg :mode="st.mode" :edit-off="!one && st.mode !== 'edit'" @pick="setMode" />
        </span>
      </div>
      <ConfirmRow v-if="st.ask" :question="t('pmt.remove.ask', { name: st.name })" :busy="st.busy === 'remove'" @yes="remove" @no="st.ask = false" />
      <p v-if="st.mode === 'read' && st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>

      <!-- Lesen -->
      <template v-if="st.mode === 'read' && one">
        <template v-if="st.tab === 'overview'">
          <div class="locks"><h4>{{ t('pmt.text') }}<span>{{ t('pmt.call') }} <b class="cmd-chip">/{{ one.name }}</b></span></h4>
            <div class="q-row"><div class="pmt-read" v-html="marked(one.body)"></div></div>
          </div>
          <div v-if="one.gaps.length" class="locks"><h4>{{ t('pmt.gaps') }}<span>{{ t('pmt.gaps.sub', { n: one.gaps.length }) }}</span></h4>
            <div class="pmt-pt pmt-pt-h"><span>{{ t('pmt.gap') }}</span><span>{{ t('pmt.gap.what') }}</span><span>{{ t('pmt.gap.default') }}</span></div>
            <div v-for="g in one.gaps" :key="g.name" class="pmt-pt pmt-pt-read"><span><span class="pmt-gap">{{ '{' + '{' + g.name + '}' + '}' }}</span></span><span>{{ g.description || '–' }}</span><span>{{ g.default || t('pmt.gap.must') }}</span></div>
          </div>
          <div class="locks"><h4>{{ t('pmt.ai') }}<span>{{ t('pmt.ai.sub') }}</span></h4>
            <div class="pmt-pl"><span>Trinity</span><code class="sk-path">{{ one.file }}</code><span class="ag-tag acc">{{ t('pmt.ai.here') }}</span></div>
            <div v-for="f in one.files" :key="f.path" class="pmt-pl"><span>{{ systemName(f.system) }}</span><code class="sk-path">{{ f.path }}</code><span class="ag-tag">{{ t('pmt.ai.refers') }}</span></div>
            <p class="hintline pmt-pad">{{ one.scope === 'me' ? t('pmt.ai.me') : t('pmt.ai.hint') }}<template v-if="one.scope === 'team' && !one.folder">{{ ' ' + t('pmt.share.folder', { name: one.name }) }}</template></p>
          </div>
        </template>
        <div v-else-if="st.tab === 'raw'" class="locks"><h4>{{ one.file }}</h4><pre class="tf-pre pmt-raw">{{ st.raw }}</pre></div>
        <RegistryEntry v-else area="prompts" :name="one.name" :file="one.file" />
      </template>

      <!-- Bearbeiten -->
      <div v-else-if="st.mode === 'edit' && st.form" class="ds-br-two">
        <div class="ds-br-main">
          <div class="locks"><h4>{{ t('pmt.one') }}</h4>
            <div class="q-row"><label class="q-l" for="pmt-name">{{ t('pmt.name') }}</label><input id="pmt-name" class="inp mono" v-model="st.form.name" placeholder="pr-beschreibung" autocomplete="off" spellcheck="false">
              <small class="hintline">{{ t('pmt.name.hint') }} <b v-if="st.form.name" class="cmd-chip">/{{ st.form.name }}</b></small></div>
            <div class="q-row"><label class="q-l" for="pmt-what">{{ t('pmt.what') }}</label><input id="pmt-what" class="inp" v-model="st.form.description">
              <small class="hintline">{{ t('pmt.what.hint') }}</small></div>
          </div>
          <div class="locks"><h4>{{ t('pmt.text') }}<span>{{ t('pmt.text.sub') }}</span></h4>
            <div class="q-row"><div class="pmt-edit"><div class="inp pmt-back" aria-hidden="true" v-html="marked(st.form.body)"></div><textarea ref="area" class="inp pmt-area" v-model="st.form.body" rows="6" spellcheck="false" :aria-label="t('pmt.text')" @input="grow"></textarea></div>
              <small class="hintline">{{ t('pmt.text.hint') }}</small></div>
          </div>
          <div class="locks"><h4>{{ t('pmt.gaps') }}<span>{{ t('pmt.gaps.sub', { n: gaps.length }) }}</span></h4>
            <template v-if="gaps.length">
              <div class="pmt-pt pmt-pt-h"><span>{{ t('pmt.gap') }}</span><span>{{ t('pmt.gap.what') }}</span><span>{{ t('pmt.gap.default') }}</span></div>
              <div v-for="g in gaps" :key="g.name" class="pmt-pt"><span><span class="pmt-gap">{{ '{' + '{' + g.name + '}' + '}' }}</span></span><input class="inp" v-model="g.description" :aria-label="t('pmt.gap.what') + ': ' + g.name"><input class="inp" v-model="g.default" :placeholder="t('pmt.gap.must')" :aria-label="t('pmt.gap.default') + ': ' + g.name"></div>
            </template>
            <p class="hintline pmt-pad">{{ gaps.length ? t('pmt.gaps.hint') : t('pmt.gaps.none') }}</p>
          </div>
        </div>
        <ChangePanel puzzle="prompts" :id="st.was" :input="input" :dirty="dirty" :saving="st.saving" only @save="save(true)" @save-only="save(false)" @cancel="setMode('read')">
          <code v-if="dirty" class="sk-commit">git commit -m "trinity: Prompt {{ st.form.name }}"</code>
          <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
        </ChangePanel>
      </div>
    </template>
  </section>`,
};
