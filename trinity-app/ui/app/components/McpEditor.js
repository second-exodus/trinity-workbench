import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { toolKind } from '../core/mcp.js';
import { useUnsaved } from '../core/leave.js';
import McpTool from './McpTool.js';
import ChangePanel from './ChangePanel.js';
import PageHead from './PageHead.js';
import SearchBar from './SearchBar.js';
import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import { useMcpDelete } from '../core/delete.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * The editor of one MCP server, used by Einstellungen › MCP-Server and, with `bare`, right on Brain › MCP-Server
 * („Lesen · Bearbeiten“): name, description, text for the AI; program or address; keys (values only ever into the
 * .env, at once, shown as gesetzt / fehlt); for the team or only me; "Testen" starts it once and lists its tools —
 * search, filter, release with ticks (a draft until „Speichern“), „Nur lesende freigeben“; below the MCP.md live
 * (typing there changes the form) and what each AI system gets. A new one starts with „Anfangen“: empty, from a
 * template or as a reference to an MCP.md elsewhere. One tool opens as its own view (McpTool).
 * On the right the shared ChangePanel (the same check the AI gets, trinity_check); it also saves the released tools.
 * Saving commits, it never pushes. Löschen stands in the head, its question below it (core/delete.js).
 *
 *   was        the server being changed; '' = a new one
 *   start      a new one: the template it begins from
 *   backName   the name „‹ Zurück“ goes to (the page it was opened from)
 *   bare       no head of its own: the page shows the server's head, with Löschen in it
 * Events: saved (id, message), removed (message), failed (message: the server cannot be opened), close.
 */
const blank = () => ({ name: '', description: '', kind: 'program', command: '', url: '', headers: {}, env: {}, for: 'team', notes: '' });
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { PuzzleIconField, McpTool, ChangePanel, PageHead, SearchBar, SegButton, DeleteAsk },
  props: {
    was: { type: String, default: '' },
    start: { type: Object, default: null },
    bare: Boolean,
    backName: { type: String, default: '' },
  },
  emits: ['saved', 'removed', 'failed', 'close'],
  setup(props, { emit }) {
    const st = reactive({ view: 'edit', servers: [], templates: [], env: { fields: [] },
      cur: null, was: null, fromTpl: '', tplPick: '', raw: '', previews: [], needs: [], typing: false, dirty: false, saving: false, msg: '', bad: false, written: [],
      one: null, testing: false, test: null, allow: null, allowDirty: false, tq: '', tf: 'all', tool: null,
      keyVal: {}, newKey: '', refPath: '', ask: false });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const errText = code => { const k = 'mcp.err.' + code; const s = t(k); return s === k ? t('mcp.err.other', { code }) : s; };
    // a changed server or changed releases are not saved yet (the tool view belongs to the server)
    useUnsaved(() => !!st.cur && (st.dirty || st.allowDirty));

    function take(r) { Object.assign(st, { servers: r.servers || [], templates: r.templates || [], env: r.env || { fields: [] } }); }
    onMounted(async () => {
      try { take(await api.mcp()); } catch (e) { return emit('failed', e.message); }
      if (props.was) openEdit(props.was); else openNew(props.start);
    });
    function clean() { st.view = 'edit'; say(''); st.written = []; }
    // Zurück (BackLink asked about unsaved changes already) and „Abbrechen“ in the panel: the drafts go.
    // On Brain the page asks instead: its „Lesen“ goes through leaveOk.
    function close() { if (!props.bare) { st.dirty = false; st.allowDirty = false; } emit('close'); }
    function toEdit() { st.tool = null; st.view = 'edit'; }
    function done(r, okText) {
      st.written = r.written || [];
      say(okText + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '') + ((r.warnings || []).length ? ' ' + r.warnings.join(' ') : ''));
    }
    const doneText = (r, okText) => okText + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '') + ((r.warnings || []).length ? ' ' + r.warnings.join(' ') : '');

    // a server that lives somewhere else (a team folder): referenced, not copied — a way of „Anfangen“
    async function addRef() {
      const r = await api.mcpRef(st.refPath);
      if (!r.ok) return say(errText(r.error), true);
      st.refPath = ''; st.dirty = false;
      emit('removed', doneText(r, t('mcp.ref.done', { names: (r.referenced || []).join(', ') })));
    }
    function openNew(tpl = null) {
      const x = tpl ? { ...blank(), ...clone(tpl) } : blank();
      delete x.id; delete x.origin; delete x.file; delete x.keys; delete x.dir;
      st.cur = x; st.was = null; st.fromTpl = tpl ? tpl.name : ''; st.tplPick = tpl ? tpl.id || '' : ''; st.one = null; st.test = null; st.allow = null; st.allowDirty = false; st.dirty = !!tpl; st.keyVal = {}; st.refPath = '';
      clean();
    }
    /** „Anfangen“ › Aus Vorlage: the form starts again from the template (or empty). */
    function useTpl(id) { openNew(st.templates.find(x => x.id === id) || null); }
    async function openEdit(id) {
      const r = await api.mcpOne(id);
      if (!r.ok) { if (st.cur) return say(errText(r.error), true); return emit('failed', errText(r.error)); }
      st.one = r; st.was = id; st.fromTpl = '';
      st.cur = { ...blank(), name: r.name, description: r.description, kind: r.kind, command: r.command, url: r.url, headers: r.headers || {}, env: { ...(r.env || {}) }, ...(r.tools ? { tools: clone(r.tools) } : {}), for: r.for, notes: r.notes || '' };
      st.test = r.report || null;
      st.allow = r.report ? new Set(r.report.tools.filter(x => x.allowed).map(x => x.name)) : null;
      st.allowDirty = false; st.dirty = false; st.keyVal = {};
      clean();
    }
    /** One place to save: the server (MCP.md and every AI's file) and the released tools. */
    async function save(commit = true) {
      st.saving = true;
      try {
        const allow = st.allowDirty && st.allow ? [...st.allow] : null;
        let r = null, written = [];
        if (st.dirty || !st.was) {
          r = await api.mcpSave(st.cur, st.was, commit !== false);
          if (!r.ok) return say(errText(r.error), true);
          take(r); st.dirty = false;
          st.was = (r.server && r.server.id) || st.was;
          written = r.written || [];
        }
        if (allow && st.was) {
          const r2 = await api.mcpTools(st.was, allow, commit !== false);
          if (!r2.ok) return say(errText(r2.error), true);
          take(r2); st.allowDirty = false;
          written = [...new Set([...written, ...(r2.written || [])])];
          r = r || r2;
        }
        const tool = st.tool, view = st.view;
        await openEdit(st.was);
        if (view === 'tool' && tool) { st.tool = tool; st.view = 'tool'; }
        st.written = written;
        done({ ...(r || {}), written }, allow ? t('mcp.allow.saved', { n: allow.length }) : commit === false ? t('tf.saved.local') : t('cv.saved'));
        emit('saved', st.was, st.msg);
      } finally { st.saving = false; }
    }

    // keys: the names the server needs (env + every ${NAME}); values go straight into the .env
    const keyRows = computed(() => {
      if (!st.cur) return [];
      const names = [...new Set([...Object.keys(st.cur.env || {}), ...st.needs])];
      return names.map(n => ({ name: n, hint: (st.cur.env || {})[n] ?? '', set: !!(st.env.fields.find(f => f.name === n) || {}).set }));
    });
    function setHint(n, v) { st.cur.env = { ...st.cur.env, [n]: v }; st.dirty = true; }
    function dropKey(n) { const e = { ...st.cur.env }; delete e[n]; st.cur.env = e; st.dirty = true; }
    function addKey() {
      const n = st.newKey.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      if (!/^[A-Z_][A-Z0-9_]*$/.test(n)) return;
      st.cur.env = { ...st.cur.env, [n]: '' }; st.newKey = ''; st.dirty = true;
    }
    async function setKey(n) {
      const v = st.keyVal[n] || '';
      if (!v) return;
      const r = await api.mcpKey(n, v);
      if (!r.ok) return say(errText(r.error || 'key'), true);
      take(r); st.keyVal[n] = ''; say(t('mcp.key.saved', { name: n }));
    }

    // the live box: MCP.md as it will be saved, and what each AI system gets
    let ptimer = null, ttimer = null;
    watch(() => (st.view === 'edit' && st.cur ? JSON.stringify(st.cur) : ''), v => {
      if (!v) return;
      clearTimeout(ptimer);
      ptimer = setTimeout(async () => {
        try { const r = await api.mcpPreview(st.cur, st.was); if (!st.typing) st.raw = r.text; st.previews = r.targets || []; st.needs = r.keys || []; } catch { /* keep */ }
      }, 150);
    }, { immediate: true });
    function onText() {
      st.typing = true; st.dirty = true;
      clearTimeout(ttimer);
      ttimer = setTimeout(async () => { try { const r = await api.mcpParse(st.raw); Object.assign(st.cur, r.server); } catch { /* as typed */ } }, 250);
    }
    function textDone() { st.typing = false; }

    // „Testen“ and the tools
    async function runTest() {
      if (!st.was) return;
      st.testing = true; say('');
      try {
        const r = await api.mcpTest(st.was);
        if (!r.ok) { st.test = null; return say(t('mcp.test.fail', { why: r.detail || r.error }) + (r.missing && r.missing.length ? ' ' + t('mcp.test.missing', { names: r.missing.join(', ') }) : '') + (r.stderr ? '\n' + r.stderr : ''), true); }
        const one = await api.mcpOne(st.was);
        st.one = one; st.test = one.report;
        st.allow = new Set(one.report.tools.filter(x => x.allowed).map(x => x.name)); st.allowDirty = false;
        try { take(await api.mcp()); } catch { /* the list comes back with the next look */ }
        emit('saved', st.was, '');
        say(t('mcp.test.ok', { ms: r.ms, n: r.tools.length }));
      } catch (e) { say(e.message, true); } finally { st.testing = false; }
    }
    const tools = computed(() => (st.test ? st.test.tools : []));
    const shownTools = computed(() => {
      const q = st.tq.trim().toLowerCase();
      return tools.value.filter(x => (st.tf === 'all' || (st.tf === 'read' ? toolKind(x) === 'read' : toolKind(x) !== 'read'))
        && (!q || (x.name + ' ' + (x.description || '')).toLowerCase().includes(q)));
    });
    const isAllowed = x => !!st.allow && st.allow.has(x.name);
    function setAllow(x, on) { const s = new Set(st.allow || []); if (on) s.add(x.name); else s.delete(x.name); st.allow = s; st.allowDirty = true; }
    function onlyRead() { st.allow = new Set(tools.value.filter(x => toolKind(x) === 'read').map(x => x.name)); st.allowDirty = true; }
    function openTool(x) { st.tool = x; st.view = 'tool'; }
    const isRef = computed(() => !!(st.one && st.one.origin === 'ref'));
    const builtIn = computed(() => !!(st.one && st.one.origin === 'trinity'));

    // in the settings the head of this editor; on Brain › MCP-Server the page's head does the same (core/delete.js)
    const hd = useMcpDelete(() => (st.was && st.cur && st.one ? { id: st.was, name: st.cur.name, origin: st.one.origin } : null), (r, msg) => { st.dirty = false; st.allowDirty = false; emit('removed', doneText(r, msg)); });
    return { hd, t, st, close, toEdit, useTpl, isRef, builtIn, addRef, save, keyRows, setHint, dropKey, addKey, setKey,
      onText, textDone, runTest, tools, shownTools, isAllowed, setAllow, onlyRead, openTool, toolKind };
  },
  template: `
  <div v-if="st.view === 'edit' && st.cur" :class="bare ? 'ep-stack' : 'ep-sub'">
    <PageHead v-if="!bare" :title="st.was || st.fromTpl ? st.cur.name : t('mcp.add')" :hint="st.one ? st.one.file : ''" :back="backName" @back="close">
      <template v-if="st.was" #pic><PuzzleIconField kind="mcp" :id="st.was" :name="st.was" /></template>
      <div v-if="st.fromTpl || isRef || builtIn" class="ag-chips"><span v-if="st.fromTpl" class="ag-tag">{{ t('mcp.fromTpl') }}</span><span v-if="isRef" class="ag-tag">{{ t('mcp.origin.ref') }}</span><span v-if="builtIn" class="ag-tag acc">{{ t('hk.origin.trinity') }}</span></div>
      <template v-if="hd.can" #actions><SegButton @click="hd.ask">{{ hd.label }}</SegButton></template>
    </PageHead>
    <DeleteAsk v-if="!bare" :del="hd.del" :question="hd.question" :yes="hd.label" @yes="hd.run" />
    <div class="ep-ed">
      <div class="ep-stack">
        <p v-if="isRef" class="hintline">{{ t('mcp.ref.where', { file: st.one.file }) }}</p>
        <p v-if="builtIn" class="hintline">{{ t('mcp.builtIn.hint') }}</p>

        <div v-if="!st.was" class="locks">
          <h4>{{ t('ep.hk.start') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('ep.hk.from') }}</span>
            <select id="mcp-from" class="inp" :value="st.tplPick" @change="useTpl($event.target.value)">
              <option value="">{{ t('ep.hk.from.none') }}</option>
              <option v-for="x in st.templates" :key="x.id" :value="x.id">{{ x.name }}</option>
            </select></div>
          <div class="q-row"><span class="q-l">{{ t('mcp.ref.open') }}</span>
            <div class="hk-cond"><input id="mcp-ref" v-model="st.refPath" class="inp mono" placeholder="../team-mcp/sonarqube.md" spellcheck="false" @keydown.enter.prevent="addRef">
              <button class="btn" type="button" :disabled="!st.refPath.trim()" @click="addRef">{{ t('mcp.ref.go') }}</button></div>
            <small class="hintline">{{ t('mcp.ref.hint') }}</small></div>
        </div>

        <div class="locks" @input="st.dirty = true">
          <h4>{{ t('mcp.box.server') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('cv.f.name') }}</span><input id="mcp-name" v-model="st.cur.name" class="inp" autocomplete="off"></div>
          <div class="q-row"><span class="q-l">{{ t('shk.f.desc') }}</span><input id="mcp-desc" v-model="st.cur.description" class="inp" autocomplete="off"></div>
          <div class="q-row"><span class="q-l">{{ t('mcp.f.notes') }}</span><textarea id="mcp-notes" v-model="st.cur.notes" class="ag-body hk-notes" rows="3" :placeholder="t('mcp.f.notes.ph')"></textarea><small class="hintline">{{ t('mcp.f.notes.hint') }}</small></div>
        </div>

        <div class="locks" @input="st.dirty = true">
          <h4>{{ t('mcp.box.start') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('mcp.f.kind') }}</span>
            <span class="seg" role="radiogroup" :aria-label="t('mcp.f.kind')"><button v-for="k in ['program', 'http']" :key="k" type="button" role="radio" :aria-checked="String(st.cur.kind === k)" @click="st.cur.kind = k; st.dirty = true">{{ t('mcp.kind.' + k) }}</button></span></div>
          <div v-if="st.cur.kind === 'program'" class="q-row"><span class="q-l">{{ t('mcp.f.command') }}</span><input id="mcp-cmd" v-model="st.cur.command" class="inp mono" spellcheck="false" placeholder="npx -y @playwright/mcp@latest"><small class="hintline">{{ t('mcp.f.command.hint') }}</small></div>
          <div v-else class="q-row"><span class="q-l">{{ t('mcp.f.url') }}</span><input id="mcp-url" v-model="st.cur.url" class="inp mono" spellcheck="false" placeholder="https://…/mcp"><small class="hintline">{{ t('mcp.f.url.hint') }}</small></div>
        </div>

        <div class="locks">
          <h4>{{ t('mcp.box.keys') }}<span>{{ t('mcp.box.keys.hint') }}</span></h4>
          <div v-for="k in keyRows" :key="k.name" class="q-row mcp-key">
            <span class="q-l"><code>{{ k.name }}</code><span class="ag-tag" :class="{ warn: !k.set }">{{ k.set ? t('mcp.key.set') : t('mcp.key.missing') }}</span></span>
            <input :id="'mcp-hint-' + k.name" class="inp" :value="k.hint" :placeholder="t('mcp.key.hint.ph')" @input="setHint(k.name, $event.target.value)">
            <div class="hk-cond"><input :id="'mcp-val-' + k.name" v-model="st.keyVal[k.name]" class="inp mono" type="password" autocomplete="new-password" :placeholder="t('mcp.key.value.ph')" :aria-label="t('mcp.key.value', { name: k.name })">
              <button class="btn" type="button" :disabled="!st.keyVal[k.name]" @click="setKey(k.name)">{{ t('mcp.key.put') }}</button>
              <button v-if="(st.cur.env || {})[k.name] !== undefined" type="button" class="link" :aria-label="t('rl.drop')" @click="dropKey(k.name)">✕</button></div>
            <small class="hintline">{{ t('ep.hk.mcp.key.now') }}</small>
          </div>
          <div class="q-row"><div class="hk-cond"><input id="mcp-newkey" v-model="st.newKey" class="inp mono inl" placeholder="API_TOKEN" spellcheck="false" @keydown.enter.prevent="addKey"><button type="button" class="link rl-addrule" :disabled="!st.newKey.trim()" @click="addKey">+ {{ t('mcp.key.add') }}</button></div>
            <small class="hintline">{{ t('mcp.key.where') }}</small></div>
        </div>

        <div class="locks">
          <h4>{{ t('shk.box.applies') }}</h4>
          <div class="q-row"><span class="q-l">{{ t('shk.f.for') }}</span>
            <span class="seg" role="radiogroup" :aria-label="t('shk.f.for')"><button v-for="m in ['team', 'me']" :key="m" type="button" role="radio" :aria-checked="String(st.cur.for === m)" @click="st.cur.for = m; st.dirty = true">{{ t('hk.for.' + m) }}</button></span>
            <small class="hintline">{{ t('mcp.f.for.' + st.cur.for) }}</small></div>
          <div v-if="st.one" class="q-row"><span class="q-l">{{ t('cv.usedBy') }}</span>
            <div class="ag-chips"><span v-for="u in st.one.usedBy" :key="u.name" class="ag-tag">{{ u.name }}</span><span v-if="!st.one.usedBy.length" class="hintline">{{ t('mcp.used.none') }}</span></div>
            <small class="hintline">{{ t('mcp.used.hint') }}</small></div>
        </div>

        <div class="locks">
          <h4>{{ t('mcp.box.test') }}<span>{{ t('mcp.box.test.hint') }}</span></h4>
          <div class="q-row"><div class="row mcp-try">
            <button class="btn" type="button" :disabled="!st.was || st.dirty || st.testing" @click="runTest">{{ st.testing ? t('mcp.test.running') : t('mcp.test') }}</button>
            <small class="hintline">{{ !st.was || st.dirty ? t('mcp.test.saveFirst') : st.test ? t('mcp.test.last', { ms: st.test.ms, n: st.test.tools.length, at: new Date(st.test.at).toLocaleString() }) : t('mcp.test.never') }}</small>
          </div></div>
          <template v-if="tools.length">
            <SearchBar v-model="st.tq" :placeholder="t('mcp.tools.search')" />
            <div class="row ep-hk-tfilter">
              <span class="seg" role="radiogroup" :aria-label="t('mcp.tools.search')"><button v-for="f in ['all', 'read', 'write']" :key="f" type="button" role="radio" :aria-checked="String(st.tf === f)" @click="st.tf = f">{{ t('mcp.tools.f.' + f) }}</button></span>
              <button class="btn" type="button" @click="onlyRead">{{ t('mcp.tools.onlyRead') }}</button>
            </div>
            <div v-for="x in shownTools" :key="x.name" class="srow">
              <b><code>{{ x.name }}</code><span class="mcp-kind" :class="toolKind(x)">{{ t('mcp.kind.' + toolKind(x)) }}</span></b>
              <small>{{ (x.description || '').split('\\n')[0] }}</small>
              <span class="ep-ctl">
                <button class="link" type="button" @click="openTool(x)">{{ t('shk.open') }} ›</button>
                <button :id="'mcp-allow-' + x.name" class="cb" type="button" role="checkbox" :aria-checked="String(isAllowed(x))" :aria-label="t('mcp.tool.allow') + ': ' + x.name" @click="setAllow(x, !isAllowed(x))"></button>
              </span>
            </div>
            <p class="hintline hk-pad">{{ t('mcp.allow.hint') }}</p>
          </template>
        </div>

        <div class="locks">
          <h4>{{ st.was && st.one ? st.one.file : 'MCP.md' }}<span>{{ t('mcp.live.hint') }}</span></h4>
          <div class="q-row"><textarea id="mcp-raw" v-model="st.raw" class="ag-body hk-raw" rows="12" spellcheck="false" :aria-label="t('mcp.live')" @input="onText" @blur="textDone"></textarea></div>
          <div class="q-row"><span class="q-l">{{ t('shk.live.targets') }}</span>
            <div v-for="x in st.previews" :key="x.file" class="hk-target"><small class="hintline">{{ x.target }} · <code>{{ x.file }}</code></small><pre class="ag-uses">{{ x.text }}</pre></div>
            <small v-if="!st.previews.length" class="hintline">{{ t('mcp.live.none') }}</small></div>
        </div>

      </div>

      <ChangePanel puzzle="mcp" :id="st.was || ''" :input="st.cur" :dirty="st.dirty || st.allowDirty" :saving="st.saving" :written="st.written" :hide="['key']" only @save="save(true)" @save-only="save(false)" @cancel="close">
        <code v-if="st.dirty" class="sk-commit">git commit -m "trinity: MCP-Server „{{ st.cur.name }}“"</code>
        <p v-if="st.allowDirty" class="hintline">{{ t('ep.hk.mcp.allowNote', { n: st.allow ? st.allow.size : 0 }) }}</p>
        <p v-if="st.msg" :class="st.bad ? 'note bad' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>

  <div v-else-if="st.view === 'tool' && st.tool && st.one" :class="bare ? 'ep-stack' : 'ep-sub'">
    <div :class="st.allowDirty ? 'ep-ed' : 'ep-stack'">
      <McpTool :server="st.one" :tool="st.tool" :allowed="isAllowed(st.tool)" :back-name="st.one.name || st.cur.name" @allow="v => setAllow(st.tool, v)" @back="toEdit" />
      <ChangePanel v-if="st.allowDirty" puzzle="mcp" :id="st.was || ''" :input="st.cur" :dirty="st.dirty || st.allowDirty" :saving="st.saving" :written="st.written" :hide="['key']" only @save="save(true)" @save-only="save(false)" @cancel="close">
        <p class="hintline">{{ t('ep.hk.mcp.allowNote', { n: st.allow ? st.allow.size : 0 }) }}</p>
        <p v-if="st.msg" :class="st.bad ? 'note bad' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
