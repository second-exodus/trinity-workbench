import { mcpDescription } from '../core/mcp-description.js';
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
import { useMcpDelete } from '../core/delete.js';
import McpEditor from './McpEditor.js';
import { onLive, onShow } from '../core/live.js';
import { leaveOk } from '../core/leave.js';
import { toolKind } from '../core/mcp.js';
import { mdToHtml } from '../core/tasks.js';
import UsageBadge from './UsageBadge.js';
import PuzzleIcon from './PuzzleIcon.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * Brain › MCP-Server (engine/lib/mcp.js): looking and switching on/off, like Brain › Hooks. Each
 * server with what it does, how many tools it has and how many are released, who uses it, and
 * whether a key is missing here. Servers found in .mcp.json & co. that are not Trinity's can be
 * taken over. „Bearbeiten“ (top right, design standard H) is the server's editor right on the page
 * (McpEditor). New servers, templates and where everything goes stay in Einstellungen › MCP-Server.
 */
export default {
  components: { RegistryHint, RegistryEntry, CommunityShareButton, PuzzleSend, CommunityHint, PuzzleIcon, PuzzleIconField, UsageBadge, PageHead, SearchBar, StateLine, ModeSeg, SegButton, DeleteAsk, McpEditor },
  setup() {
    const st = reactive({ loading: true, error: '', servers: [], found: [], q: '', id: null, one: null, mode: 'read', msg: '', bad: false });
    async function load() {
      try { const r = await api.mcp(); st.servers = r.servers || []; st.found = r.found || []; st.error = ''; }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(async () => { if (st.mode === 'edit') return; await load(); if (st.id) open(st.id); });

    const shown = computed(() => {
      const q = st.q.trim().toLowerCase();
      return q ? st.servers.filter(s => [s.name, mcpDescription(s), s.command, s.url].join(' ').toLowerCase().includes(q)) : st.servers;
    });
    const missing = s => (s.keys || []).filter(k => !k.set);
    async function toggle(s) {
      const r = await api.mcpOn(s.id, !s.on);
      st.msg = r.ok ? t(s.on ? 'mcp.offNow' : 'mcp.onNow', { name: s.name }) : t('mcp.err.other', { code: r.error }); st.bad = !r.ok;
      if (r.ok) { st.servers = r.servers; if (st.id === s.id) open(s.id); }
    }
    async function adopt(f) {
      const r = await api.mcpAdopt(f.name);
      st.msg = r.ok ? t('mcp.adopted', { name: f.name }) : t('mcp.err.other', { code: r.error }); st.bad = !r.ok;
      if (r.ok) { st.servers = r.servers; st.found = r.found; }
    }
    async function open(id) {
      st.id = id;
      try { st.one = await api.mcpOne(id); } catch { st.one = st.servers.find(s => s.id === id) || null; }
    }
    function back() { st.id = null; st.one = null; st.mode = 'read'; st.msg = ''; st.bad = false; }
    function newOne() { app.settingsMcpNew = true; openSettingsFrom(t('home.nav.brain') + ' › ' + t('home.nav.mcp'), 'mcp'); }
    onShow('mcp', id => { st.mode = 'read'; st.msg = ''; st.bad = false; open(id); });
    // Lesen ↔ Bearbeiten: leaving an edited form asks first (core/leave.js)
    async function setMode(m) { if (m === 'read' && !(await leaveOk())) return; st.msg = ''; st.bad = false; st.mode = m; }
    // „Testen“ reports with an empty message and stays in the editor
    async function saved(id, msg) { await load(); if (!msg) return; st.mode = 'read'; await open(id); st.msg = msg; st.bad = false; }
    async function removed(msg) { back(); await load(); st.msg = msg; st.bad = false; }
    // Löschen in the head, next to „Lesen · Bearbeiten“; the same way as in the settings (core/delete.js)
    const hd = useMcpDelete(() => st.one, (r, msg) => removed(msg));
    function failed(msg) { st.mode = 'read'; st.msg = msg; st.bad = true; }
    const hint = computed(() => [st.loading || st.error ? '' : st.servers.length === 1 ? t('ds.br.n.mcp.one') : t('ds.br.n.mcp', { n: st.servers.length }), t('ds.br.mcp.hint')].filter(Boolean).join(' · '));
    const tools = computed(() => (st.one && st.one.report ? st.one.report.tools : []));
    return { hd, t, mcpDescription, st, hint, shown, missing, toggle, adopt, open, back, newOne, setMode, saved, removed, failed, tools, toolKind, mdToHtml };
  },
  template: `
  <section class="ag cv">
    <template v-if="!st.id">
      <PageHead :title="t('mcp.title')" :text="t('mcp.sub')" :hint="hint" />
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('mcp.title') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
      <RegistryHint area="mcp" />
      <SearchBar class="ds-br-bar" data-anleitung="mcp.search" v-model="st.q" :placeholder="t('mcp.search')" :add="t('ds.br.mcp.add')" anleitung="mcp.new" @add="newOne" />
      <div class="ag-list">
        <StateLine v-if="st.loading" loading />
        <StateLine v-else-if="st.error" :text="t('ds.br.notLoaded')" />
        <StateLine v-else-if="!shown.length" :text="st.servers.length ? t('mcp.nohit') : t('mcp.none')" />
        <div v-for="s in shown" :key="s.id" class="ag-item ai pi-row mcp-item"><PuzzleIcon kind="mcp" :id="s.id" />
          <button type="button" class="mcp-open ds-br-mcp" @click="open(s.id)">
            <span class="ag-nm">{{ s.name }}<UsageBadge :k="'mcp:' + s.id" /><span v-if="s.origin === 'trinity'" class="ag-tag acc" data-anleitung="mcp.origin">{{ t('hk.origin.trinity') }}</span><span v-if="s.origin === 'ref'" class="ag-tag">{{ t('mcp.origin.ref') }}</span><span v-if="s.for === 'me'" class="ag-tag">{{ t('hk.for.me') }}</span><span v-if="missing(s).length" class="ag-tag warn">{{ t('mcp.keyMissing') }}</span><span v-if="!s.on" class="ag-tag">{{ t('hk.off') }}</span></span>
            <span class="ag-pa">{{ s.file }}</span>
            <CommunityHint kind="mcp" :name="s.id" />
            <span v-if="mcpDescription(s)" class="ag-tx">{{ mcpDescription(s) }}</span><span v-else class="ag-tx"><span class="ag-tag warn" :title="t('reg.noDescription.why')">{{ t('reg.noDescription') }}</span></span>
            <span class="ag-tx mcp-facts" :data-anleitung="s === shown[0] ? 'mcp.tools' : null">{{ s.tested ? t('mcp.line.tools', { n: s.tested.tools, free: s.tested.allowed }) : t('mcp.line.untested') }}<template v-if="s.usedBy.length"> · {{ t('mcp.line.used', { names: s.usedBy.map(u => u.name).join(', ') }) }}</template></span>
          </button>
          <button class="sw" type="button" role="switch" :data-anleitung="s === shown[0] ? 'mcp.switch' : null" :aria-checked="String(s.on)" :aria-label="s.name" @click="toggle(s)"></button>
        </div>
      </div>
      <template v-if="st.found.length">
        <div class="hk-grp">{{ t('mcp.found') }}<small class="hintline"> · {{ t('mcp.found.hint') }}</small></div>
        <div class="ag-list">
          <div v-for="f in st.found" :key="f.name" class="ag-item mcp-item">
            <span class="mcp-open"><span class="ag-nm">{{ f.name }}</span><span class="ag-tx"><code>{{ f.command || f.url }}</code> · {{ f.file }}</span></span>
            <button class="btn" type="button" @click="adopt(f)">{{ t('mcp.adopt') }}</button>
          </div>
        </div>
      </template>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>

    <template v-else-if="st.one">
      <PageHead :back="t('mcp.title')" :text="mcpDescription(st.one)" @back="back">
        <template #pic><PuzzleIconField kind="mcp" :id="st.id" :name="st.id" /></template>
        <template #title>{{ st.one.name }}<span v-if="!st.one.on" class="ag-tag">{{ t('hk.off') }}</span><span v-if="missing(st.one).length" class="ag-tag warn">{{ t('mcp.keyMissing') }}</span></template>
        <span class="hintline"><code>{{ st.one.file }}</code></span>
        <template #actions><CommunityShareButton v-if="st.one.origin !== 'trinity' && st.one.origin !== 'ref'" kind="mcp" :name="st.id" /><PuzzleSend v-if="st.one.origin !== 'trinity' && st.one.origin !== 'ref'" kind="mcp" :name="st.id" local /><SegButton v-if="hd.can" @click="hd.ask">{{ hd.label }}</SegButton><ModeSeg :mode="st.mode" @pick="setMode" /></template>
      </PageHead>
      <DeleteAsk :del="hd.del" :question="hd.question" :yes="hd.label" @yes="hd.run" />
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
      <div v-if="st.mode === 'read'" class="cv-read">
        <div class="hk-say">
          <div><b>{{ t('mcp.f.kind') }}</b><span>{{ t('mcp.kind.' + st.one.kind) }}</span></div>
          <div><b>{{ st.one.kind === 'http' ? t('mcp.f.url') : t('mcp.f.command') }}</b><span><code>{{ st.one.kind === 'http' ? st.one.url : st.one.command }}</code></span></div>
          <div v-if="st.one.keys.length"><b>{{ t('mcp.box.keys') }}</b><span><template v-for="(k, i) in st.one.keys" :key="k.name"><code>{{ k.name }}</code> <small :class="k.set ? 'mcp-set' : 'ds-br-miss'">{{ k.set ? t('mcp.key.set') : t('mcp.key.missing') }}</small><template v-if="i < st.one.keys.length - 1"> · </template></template></span></div>
          <div><b>{{ t('shk.f.for') }}</b><span>{{ t('hk.for.' + st.one.for) }}</span></div>
        </div>
        <div v-if="st.one.notes" class="cv-part"><b>{{ t('mcp.f.notes') }}</b><div class="md" v-html="mdToHtml(st.one.notes)"></div></div>
        <div class="cv-part"><b>{{ t('mcp.tools') }}</b>
          <p v-if="!tools.length" class="hintline">{{ t('mcp.tools.untested') }}</p>
          <div v-else class="mcp-tlist"><span v-for="x in tools" :key="x.name" class="ag-tag" :class="{ acc: x.allowed }" :title="x.description">{{ x.name }} · {{ t('mcp.kind.' + toolKind(x)) }}{{ x.allowed ? ' · ' + t('mcp.tool.on') : '' }}</span></div>
        </div>
        <div class="cv-part"><b>{{ t('cv.usedBy') }}</b>
          <div class="ag-chips"><span v-for="u in st.one.usedBy" :key="u.kind + u.name" class="ag-tag">{{ u.name }} · {{ t('mcp.used.' + u.kind) }}</span><span v-if="!st.one.usedBy.length" class="hintline">{{ t('mcp.used.none') }}</span></div></div>
        <RegistryEntry block area="mcp" :name="st.one.name || st.id" :file="st.one.file" :point="st.one.origin === 'trinity' ? '' : 'mcp:' + st.id" />
      </div>
      <McpEditor v-else :was="st.id" bare @saved="saved" @removed="removed" @failed="failed" @close="setMode('read')" />
    </template>
  </section>`,
};
