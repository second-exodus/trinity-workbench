import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, show } from '../core/store.js';
import { useUnsaved } from '../core/leave.js';
import { kernParts, loadKernParts, setPart, partsOf } from '../core/coreparts.js';
import ChangePanel from './ChangePanel.js';
import ConfirmRow from './ConfirmRow.js';
import StateLine from './StateLine.js';
import AiSyncSettings from './AiSyncSettings.js';
import AiList from './AiList.js';

/**
 * Einstellungen › PFC (engine/lib/agent-files.js), for the whole team — for every AI, not only Claude
 * (design standard H; entwicklung/design/design-standard/screens/einstellungen-projekt.js ep-pfc):
 *   KIs und ihre Dateien  one list of every PFC file: the AIs Trinity knows (Claude Code, Copilot, Cursor …) with
 *                         on/off (.cb: a draft until Speichern) and their path in the path pattern („Ändern“), then the
 *                         further files (AGENTS.md for Codex …): rename and re-path in the row, take off with a question,
 *                         and „+ Hinzufügen“ (name + file) below
 *   Eigene Regeln         which rule sets are copied in; CLAUDE.md's own text into a rule set, after a question
 *   Startordner           with Trinity in its own folder: the pointers above (lib/pointers.js), written new on a button
 * On the right the ChangePanel: which files saving touches; saving moves files whose path changed and commits.
 * Trinity's own part in the instruction files (trinity-core) switches at once, in the box above.
 */
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { ChangePanel, ConfirmRow, StateLine, AiSyncSettings, AiList },
  setup() {
    const st = reactive({ loading: true, error: '', page: null, draft: null, add: { name: '', path: '' }, msg: '', bad: false, saving: false, ask: false, drop: -1, edit: '',
      zg: null, zgMsg: '', zgBad: false });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };

    function take(p) {
      st.page = p;
      st.draft = { systems: Object.fromEntries(p.systems.map(s => [s.id, s.on])), paths: Object.fromEntries(p.systems.map(s => [s.id, s.path])),
        extra: clone(p.extra), rules: p.rules.filter(r => r.on).map(r => r.id) };
      st.edit = ''; st.drop = -1;
    }
    async function load() {
      try { take(await api.agentFilesSettings()); st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    async function reload() { st.loading = true; st.error = ''; await load(); }
    onMounted(load);
    // trinity-core: Trinity's part in the instruction files (CLAUDE.md, Copilot) on or off
    onMounted(loadKernParts);

    // the start folder: only shown when Trinity sits in its own folder (or pointers are still there)
    async function loadZg() { try { st.zg = await api.zeiger(); } catch { st.zg = null; } }
    onMounted(loadZg);
    const zgShown = computed(() => !!st.zg && (st.zg.inFolder || st.zg.items.length > 0));
    const zgCount = computed(() => (st.zg ? st.zg.items.filter(i => i.kind === 'pointer').length : 0));
    async function zgSync() {
      st.saving = true; st.zgMsg = ''; st.zgBad = false;
      try {
        const r = await api.zeigerSync();
        const parts = [r.changed ? t('saf.zg.done', { n: r.changed }) : t('saf.zg.same')];
        if (r.conflicts && r.conflicts.length) parts.push(t('saf.zg.conflict', { n: r.conflicts.length, files: r.conflicts.join(', ') }));
        if (r.error) parts.push(t('saf.saved.nocommit'));
        st.zgMsg = parts.join(' ');
        st.zgBad = !!(r.conflicts && r.conflicts.length);
        await loadZg();
      } catch (e) { st.zgMsg = t('ep.failed', { msg: e.message }); st.zgBad = true; } finally { st.saving = false; }
    }

    const saved = () => ({ systems: Object.fromEntries(st.page.systems.map(s => [s.id, s.on])), paths: Object.fromEntries(st.page.systems.map(s => [s.id, s.path])),
      extra: st.page.extra, rules: st.page.rules.filter(r => r.on).map(r => r.id) });
    const dirty = computed(() => !!st.page && JSON.stringify(st.draft) !== JSON.stringify(saved()));
    useUnsaved(() => dirty.value);
    const filesCount = computed(() => (st.page ? st.page.systems.length + st.draft.extra.length : 0));
    const onCount = computed(() => (st.page ? st.page.systems.filter(s => st.draft.systems[s.id]).length + st.draft.extra.filter(x => x.on).length : 0));
    const rulesSummary = computed(() => (st.draft ? t('saf.rules.n', { n: st.draft.rules.length, all: st.page.rules.length }) : ''));

    // what saving touches (ChangePanel files): the settings file, every PFC file that turns on/off, moves or gets other rules
    const files = computed(() => {
      if (!st.page || !dirty.value) return [];
      const out = new Map(), put = (p, kind) => { if (p && !out.has(p)) out.set(p, kind); };
      const rulesChanged = JSON.stringify([...st.draft.rules].sort()) !== JSON.stringify(st.page.rules.filter(r => r.on).map(r => r.id).sort());
      put(st.page.file, 'mod');
      for (const s of st.page.systems) {
        const on = !!st.draft.systems[s.id], p = st.draft.paths[s.id];
        if (on && !s.on) put(p, 'add');
        else if (!on && s.on) put(s.path, 'mod');
        else if (on && p !== s.path) { put(s.path, 'del'); put(p, 'add'); } else if (on && rulesChanged) put(p, 'mod');
      }
      const before = new Map(st.page.extra.map(x => [x.path, x]));
      for (const x of st.draft.extra) {
        const b = before.get(x.path);
        if (!b) put(x.path, x.on ? 'add' : 'mod');
        else if (b.on !== x.on || b.name !== x.name || (x.on && rulesChanged)) put(x.path, 'mod');
      }
      for (const b of st.page.extra) if (!st.draft.extra.some(x => x.path === b.path)) put(b.path, 'mod');
      return [...out].map(([path, kind]) => ({ path, kind }));
    });

    function toggleSys(s) { if (!s.primary) st.draft.systems[s.id] = !st.draft.systems[s.id]; }
    function toggleRule(id) { const l = st.draft.rules; st.draft.rules = l.includes(id) ? l.filter(x => x !== id) : [...l, id]; }
    function addExtra() {
      const p = st.add.path.trim();
      if (!p) return;
      st.draft.extra.push({ name: st.add.name.trim() || p.split('/').pop(), path: p, on: true });
      st.add = { name: '', path: '' };
    }
    function dropExtra(i) { st.draft.extra.splice(i, 1); st.drop = -1; }

    async function save() {
      st.saving = true; say('');
      try {
        const r = await api.agentFilesSave(st.draft);
        if (!r.ok) { say(t('saf.err.' + r.error, { field: r.field || '' }), true); return; }
        take(r.settings);
        say(r.error ? t('saf.saved.nocommit') : t('saf.saved'));
      } catch (e) { say(t('ep.failed', { msg: e.message }), true); } finally { st.saving = false; }
    }
    async function importClaude() {
      st.ask = false; st.saving = true; say('');
      try {
        const r = await api.agentFilesImport('projekt');
        if (!r.ok) { say(t('saf.import.err.' + r.error), true); return; }
        say(t('saf.import.done', { n: r.moved }));
        await load();
      } catch (e) { say(t('ep.failed', { msg: e.message }), true); } finally { st.saving = false; }
    }
    const reset = () => { take(st.page); say(''); };
    function look() { app.agentsTab = 'pfc'; app.homeTab = 'agents'; show('home'); }
    return { kernParts, partsOf, setPart, t, st, dirty, files, filesCount, onCount, rulesSummary, toggleSys, toggleRule, addExtra, dropExtra, save, importClaude, reset, reload, look, zgShown, zgCount, zgSync };
  },
  template: `
  <div class="ep-stack ep-pfc">
    <p class="p ep-lead">{{ t('saf.sub') }}</p>
    <AiList @changed="reload" />
    <div v-if="partsOf('project').length" class="locks">
      <h4>{{ t('ks.g.project') }}<span>{{ t('ks.g.project.d') }}</span></h4>
      <div v-for="p in partsOf('project')" :key="p.key" class="srow">
        <b>{{ t('ks.row.' + p.row) }}<span class="ag-tag acc">{{ t('ks.from.trinity') }}</span></b>
        <small>{{ t('ks.row.' + p.row + '.d') }}</small>
        <span class="ep-ctl"><button class="sw" type="button" role="switch" :aria-checked="String(p.on)" :aria-label="t('ks.row.' + p.row)" :disabled="kernParts.busy === p.key" @click="setPart(p.key, !p.on)"></button></span>
      </div>
    </div>
    <StateLine v-if="st.loading" loading framed />
    <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="reload">{{ t('ep.reload') }}</button></div>

    <div v-else-if="st.draft" class="ep-ed">
      <div class="ep-stack">
        <!-- 1 · every PFC file: the AIs Trinity knows, then the further files (any provider) -->
        <div class="locks">
          <h4>{{ t('saf.sys') }}<span>{{ t('ep.ag.pfc.files', { n: filesCount, on: onCount }) }}</span></h4>
          <p class="hintline ep-ag-why">{{ t('saf.sys.why') }}</p>
          <div v-for="s in st.page.systems" :key="s.id" class="srow ep-pfc-row">
            <b>{{ s.name }}<span v-if="s.primary" class="ag-tag">{{ t('ssk.fromsetup') }}</span></b>
            <small><code>{{ st.draft.paths[s.id] }}</code> · <button class="link" type="button" :aria-expanded="String(st.edit === s.id)" @click="st.edit = st.edit === s.id ? '' : s.id">{{ st.edit === s.id ? t('ssk.cancel') : t('ep.ag.change') }}</button></small>
            <span class="ep-ctl"><button class="cb" type="button" role="checkbox" :aria-checked="String(!!st.draft.systems[s.id])" :aria-label="s.name" :aria-disabled="s.primary ? 'true' : null" @click="toggleSys(s)"></button></span>
            <div v-if="st.edit === s.id" class="ep-ag-pe">
              <label class="saf-path"><small>{{ s.folder ? t('saf.folder') : t('saf.file') }}</small>
                <span class="fo-add"><input v-model="st.draft.paths[s.id]" class="inp mono" spellcheck="false" autocomplete="off" :placeholder="s.standard" :aria-label="s.name + ' · ' + (s.folder ? t('saf.folder') : t('saf.file'))" @keydown.enter.prevent="st.edit = ''">
                <button class="btn" type="button" :disabled="!String(st.draft.paths[s.id] || '').trim()" @click="st.edit = ''">{{ t('shk.path.save') }}</button></span></label>
            </div>
            <small class="hintline ep-ag-full">{{ t('saf.how.' + s.id) }}<template v-if="st.draft.paths[s.id] !== s.standard"> · {{ t('saf.standard', { path: s.standard }) }} · <button class="link" type="button" @click="st.draft.paths[s.id] = s.standard">{{ t('shk.path.reset') }}</button></template></small>
            <small v-if="s.id === 'claude' && st.draft.paths.claude !== s.standard" class="hintline saf-warn ep-ag-full">{{ t('saf.claude.warn') }}</small>
          </div>
          <template v-for="(x, i) in st.draft.extra" :key="i">
            <div class="ep-pfc-x">
              <button class="cb" type="button" role="checkbox" :aria-checked="String(x.on)" :aria-label="x.name" @click="x.on = !x.on"></button>
              <input v-model="x.name" class="inp" autocomplete="off" :aria-label="t('saf.extra.name')">
              <input v-model="x.path" class="inp mono" spellcheck="false" autocomplete="off" :aria-label="t('saf.file')">
              <button class="icon-btn ep-pfc-drop" type="button" :aria-label="t('ep.ag.pfc.drop') + ': ' + x.name" :title="t('saf.extra.drop')" @click="st.drop = i">✕</button>
            </div>
            <ConfirmRow v-if="st.drop === i" :question="t('ep.ag.pfc.drop.ask', { name: x.name })" :yes="t('ep.ag.pfc.drop')" @yes="dropExtra(i)" @no="st.drop = -1" />
          </template>
          <div class="ep-pfc-add">
            <small class="hintline">{{ t('ep.ag.pfc.add') }} · {{ t('saf.extra.why') }}</small>
            <div class="ep-pfc-addrow">
              <input v-model="st.add.name" class="inp" autocomplete="off" :placeholder="t('saf.extra.name')" :aria-label="t('saf.extra.name')">
              <input v-model="st.add.path" class="inp mono" spellcheck="false" autocomplete="off" placeholder="AGENTS.md" :aria-label="t('saf.file')" @keydown.enter.prevent="addExtra">
              <button class="btn" type="button" :disabled="!st.add.path.trim()" @click="addExtra">{{ t('saf.extra.add') }}</button>
            </div>
          </div>
        </div>

        <!-- 2 · own rules: which rule sets are copied in -->
        <div class="locks">
          <h4>{{ t('saf.rules') }}<span>{{ rulesSummary }}</span></h4>
          <p class="hintline ep-ag-why">{{ t('saf.rules.why') }}</p>
          <div v-for="r in st.page.rules" :key="r.id" class="srow">
            <b>{{ r.name }}</b>
            <span class="ep-ctl"><button class="cb" type="button" role="checkbox" :aria-checked="String(st.draft.rules.includes(r.id))" :aria-label="r.name" @click="toggleRule(r.id)"></button></span>
          </div>
          <StateLine v-if="!st.page.rules.length" :text="t('saf.rules.empty')" />
          <div v-if="st.page.claudeOwn" class="mig saf-import">
            <span>{{ t('saf.import.hint', { n: st.page.claudeOwn, file: st.page.systems.find(s => s.id === 'claude').path }) }}</span>
            <button v-if="!st.ask" class="btn" type="button" :disabled="st.saving || dirty" @click="st.ask = true">{{ t('saf.import') }}</button>
          </div>
          <ConfirmRow v-if="st.ask" :question="t('saf.import.ask')" :yes="t('saf.import.yes')" :danger="false" :busy="st.saving" @yes="importClaude" @no="st.ask = false" />
        </div>

        <!-- 3 · the start folder: pointers above Trinity's own folder -->
        <!-- T-C3RC: wie abgeglichen wird (eigenes Speichern) -->
        <AiSyncSettings />
        <div v-if="zgShown" class="locks">
          <h4>{{ t('saf.zg') }}<span>{{ t('saf.zg.sum', { name: st.zg.name, n: zgCount }) }}</span></h4>
          <p class="hintline ep-ag-why">{{ t('saf.zg.why', { dir: st.zg.fromHost }) }}</p>
          <div v-for="i in st.zg.items" :key="i.kind + i.rel" class="srow">
            <b><code>{{ i.rel }}</code></b>
            <small :class="{ 'hintline bad': !i.ok }">{{ !i.ok ? t('saf.zg.missing') : i.kind === 'part' ? t('saf.zg.part') : '→ ' + i.target }}</small>
          </div>
          <StateLine v-if="!st.zg.items.length" :text="t('saf.zg.none')" />
          <div class="ep-ag-foot">
            <p v-if="st.zgMsg" :class="st.zgBad ? 'note bad' : 'note'" :role="st.zgBad ? 'alert' : 'status'">{{ st.zgMsg }}</p>
            <button class="btn" type="button" :disabled="st.saving" @click="zgSync">{{ t('saf.zg.sync') }}</button>
          </div>
        </div>

        <p class="hintline">{{ t('saf.team', { file: st.page.file }) }} · {{ t('ep.ag.look') }} <button class="link" type="button" @click="look">{{ t('home.nav.brain') }} › {{ t('home.nav.agents') }} › PFC ›</button></p>
      </div>
      <ChangePanel :files="files" :input="st.draft" :dirty="dirty" :saving="st.saving" @save="save" @cancel="reset">
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" :role="st.bad ? 'alert' : 'status'">{{ st.msg }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
