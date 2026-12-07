import { reactive, computed, onMounted, onBeforeUnmount, nextTick, ref, watch } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, openSettings, openSettingsFrom, show } from '../core/store.js';
import { send } from '../core/chat.js';
import { community, openCommunity, openPuzzle } from '../core/community.js';
import AreaBoardPreview from './AreaBoardPreview.js';
import AreaBlueprintEditor from './AreaBlueprintEditor.js';
import PageHead from './PageHead.js';
import RegistryHint from './RegistryHint.js';
import StateLine from './StateLine.js';
import AreaBoard from './AreaBoard.js';
import PuzzleSend from './PuzzleSend.js';
import BaselineView from './BaselineView.js';
import { platform } from '../core/platform.js';
import { onLive, onShow } from '../core/live.js';
import { shrinkWide } from '../core/icons.js';

/**
 * Brain › Bereiche (Thema B, T-PR53, design entwicklung/design/bereiche.html; engine/lib/areas.js, lib/blueprints.js):
 * the brain's puzzles by topic. The list shows each area with how much of its blueprint is met (Basis = the standards,
 * always first). One area: its blueprint (topics, conditions with their state and what meets them; a missing one is
 * filled by choosing a puzzle, by asking the AI, or marked not needed), then its puzzles by kind with the switch each
 * kind keeps itself. Areas are overviews: nothing here changes a puzzle. The board follows (step 3).
 */
const KINDS = ['hooks', 'skills', 'agents', 'rules', 'conventions', 'workflows', 'mcp'];
const MARK = { ok: 'ar.st.ok', aus: 'ar.st.aus', fehlt: 'ar.st.fehlt', nein: 'ar.st.nein', teil: 'ar.st.teil' };
const slug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

export default {
  components: { RegistryHint, PageHead, StateLine, AreaBoard, PuzzleSend, AreaBoardPreview, AreaBlueprintEditor, BaselineView },
  directives: { focus: { mounted: el => el.focus() } },
  setup() {
    const st = reactive({ loading: true, startMissing: 0, error: '', areas: [], areaDir: '', blueprints: [], id: '', one: null, all: [], needKinds: {}, kind: '', topic: '', why: '', optional: '', editDesc: false, desc: '', design: false, migration: [], failed: false,
      neu: null, events: [], adding: false, more: false, picFor: '', picBusy: false, picErr: '', cond: '', editCond: false, blItem: null,
      cf: { name: '', why: '', level: 'should', paths: '', ai: false, text: '', needs: [], file: '' }, addQ: '', busy: false, msg: '', bad: false,
      store: 'vaultwarden', storeWhere: '', storeNote: '', storeEdit: false });
    const largeBoard = ref(null), large = ref(false);
    let request = 0;
    const nameOf = a => (a && a.virtual && a.id === 'basis' ? t('ar.basis') : a ? a.name : '');
    const kindName = k => t('home.nav.' + (k === 'workflows' ? 'agents' : k)) + (k === 'workflows' ? ' · ' + t('ar.k.workflows') : '');

    async function load() {
      try {
        const r = await api.areasList();
        Object.assign(st, { areas: r.areas, areaDir: r.areaDir, blueprints: r.blueprints, startMissing: r.startMissing || 0,
          error: r.startError || '', migration: r.migrationWarnings || [] });
      }
      catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    async function open(id) {
      const token = ++request;
      if (st.id !== id) Object.assign(st, { kind: '', one: null, msg: '', adding: false, design: false, editDesc: false, optional: '', storeEdit: false });
      st.id = id; st.failed = false;
      try {
        const [area, inventory] = await Promise.all([api.areaOne(id), api.areaPuzzles()]);
        if (token !== request) return;
        st.one = area;
        st.all = inventory.puzzles; st.needKinds = inventory.needKinds; st.events = inventory.events || [];
      } catch { if (token === request) st.failed = true; }
    }
    async function supplementStart() {
      st.busy = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.areasStart();
        if (!r.ok) throw new Error(r.error || t('ar.err.other'));
        await load();
        st.msg = t('ar.start.success', { names: (r.names || []).join(', ') });
      } catch (e) { st.msg = e.message; st.bad = true; }
      finally { st.busy = false; }
    }
    async function restore() {
      const route = history.state?.trinityArea || {};
      st.topic = route.topic || '';
      st.cond = route.topic ? route.cond || '' : '';
      st.editCond = false; st.more = false;
      st.optional = '';
      st.storeEdit = false;
      large.value = false;
      if (route.id) await open(route.id);
      else { request++; st.id = ''; st.one = null; st.failed = false; await load(); }
      await nextTick();
      document.getElementById('ar-page-start')?.focus();
    }
    function navigate(id, topic = '', cond = '') {
      const current = history.state?.trinityArea;
      if (current?.id === id && (current.topic || '') === topic && (current.cond || '') === cond) return;
      history.pushState({ ...history.state, trinityArea: { id, topic, cond, fromDetail: !!topic && !cond && current?.id === id && !current.topic } }, '');
      return restore();
    }
    const refreshArea = () => open(st.id);
    const back = () => navigate('');
    const backTopic = () => { if (history.state?.trinityArea?.fromDetail) history.back(); else navigate(st.id); };
    onMounted(() => {
      window.addEventListener('popstate', restore);
      if (history.state?.trinityArea?.id) restore();
      load();
    });
    onBeforeUnmount(() => window.removeEventListener('popstate', restore));
    onShow('areas', id => { if (id) navigate(id); });
    onLive(async () => { await load(); if (st.id) open(st.id); });

    async function save(input, after) {
      st.busy = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.areaSave(st.id, input);
        if (!r.ok && r.error === 'design') { st.msg = t('ar.design.invalid'); st.bad = true; }
        else if (!r.ok) { st.msg = t('ar.err.' + (['name', 'blueprint', 'ref', 'puzzle', 'id', 'secretStore'].includes(r.error) ? r.error : 'other')); st.bad = true; }
        else { await open(st.id); if (after) after(); }
      } catch (e) { st.msg = e.message; st.bad = true; }
      st.busy = false;
    }

    // ── a new area ──
    function newOne() { st.neu = { name: '', description: '', blueprint: '' }; }
    async function create() {
      const id = slug(st.neu.name);
      if (!id || st.areas.some(a => a.id === id)) { st.msg = t(id ? 'ar.exists' : 'ar.err.id'); st.bad = true; return; }
      st.busy = true;
      try {
        const r = await api.areaSave(id, { name: st.neu.name.trim(), description: st.neu.description, blueprint: st.neu.blueprint });
        if (r.ok) { st.neu = null; await load(); await navigate(id); } else { st.msg = t('ar.err.' + (r.error || 'other')); st.bad = true; }
      } catch (e) { st.msg = e.message; st.bad = true; }
      st.busy = false;
    }

    // ── the blueprint ──
    const bp = computed(() => (st.one && st.one.blueprint && !st.one.blueprint.missing ? st.one.blueprint : null));
    const score = x => ({ met: x?.states?.ok || 0, of: (x?.of || 0) - (x?.states?.nein || 0) });
    const pct = x => { const { met, of } = score(x); return of ? Math.round(met / of * 100) : 0; };
    const topic = computed(() => bp.value?.topics.find(tp => tp.id === st.topic));
    const topicText = tp => tp.description || tp.conditions[0]?.text || '';
    // ── one condition on its own page (design bereiche-v5 part 3) ──
    const cond = computed(() => (topic.value && st.cond ? topic.value.conditions.find(c => c.id === st.cond) || null : null));
    const isStandard = c => !!(c && c.check && c.check.kind === 'standard');
    // Basis: the project may give a standard its own name, sentence, level and paths; an area's own blueprint its conditions
    const condEditable = computed(() => !!cond.value && (isStandard(cond.value) || bp.value?.origin === 'area'));
    async function loadStandard() {
      st.blItem = null;
      if (!isStandard(cond.value)) return;
      try { const r = await api.baseline(I18n.state.lang); st.blItem = (r.items || []).find(i => i.id === cond.value.check.value) || null; } catch { /* the screen below says it */ }
    }
    watch(() => (cond.value ? st.id + '/' + cond.value.key : ''), loadStandard, { immediate: true });
    const refreshCond = async () => { await open(st.id); await loadStandard(); };
    function startEdit() {
      const c = cond.value, b = st.blItem;
      st.cf = isStandard(c)
        ? { ...st.cf, name: b ? b.name : c.text, why: b ? b.why : c.why || '', level: b ? b.level : c.level || 'should', paths: b ? (b.check || []).join('\n') : '', ai: !!(b && b.ai) }
        : { ...st.cf, text: c.text, needs: [...c.needs], file: c.check && c.check.kind === 'file' ? c.check.value : '' };
      st.editCond = !st.editCond;
    }
    async function standardEdit(edit) {
      st.busy = true; st.msg = ''; st.bad = false;
      try { const r = await api.baselineAct(cond.value.check.value, 'edit', { edit, lang: I18n.state.lang }); if (r.ok === false) { st.msg = r.error || t('ar.err.other'); st.bad = true; } else { st.editCond = false; await refreshCond(); } }
      catch (e) { st.msg = e.message; st.bad = true; }
      st.busy = false;
    }
    function saveCond() {
      if (isStandard(cond.value)) return standardEdit({ name: st.cf.name, why: st.cf.why, level: st.cf.level, check: st.cf.paths.split('\n').map(x => x.trim()).filter(Boolean), ai: st.cf.ai });
      const lb = st.one.localBlueprint;
      if (!lb) return;
      const keep = c => ({ id: c.id, text: c.text, needs: c.needs || [], ...(c.check ? { check: c.check } : {}) });
      const topics = lb.topics.map(tp => ({ id: tp.id, name: tp.name, description: tp.description || '', conditions: tp.conditions.map(c => (tp.id === st.topic && c.id === st.cond
        ? { id: c.id, text: st.cf.text.trim(), needs: st.cf.needs, ...(st.cf.file.trim() ? { check: { kind: 'file', value: st.cf.file.trim() } } : {}) } : keep(c))) }));
      return save({ blueprintDesign: { draft: false, topics } }, () => { st.editCond = false; });
    }
    const condNeeds = ['hook', 'git-hook', 'skill', 'agent', 'rule', 'convention', 'workflow', 'mcp', 'schedule'];
    const condLine = c => (c.state === 'nein' ? t('ar.why', { why: c.reason || '–' }) : c.by[0] && !c.by[0].missing ? kindName(c.by[0].kind) + ' · ' + c.by[0].name
      : c.byCheck ? t('ar.byCheck') : c.needs.length ? t('ar.needs', { what: c.needs.join(', ') }) : '');
    const topicPuzzles = tp => [...new Map(tp.conditions.flatMap(c => c.by).filter(p => !p.missing).map(p => [p.ref, p])).values()];
    const storeCondition = c => c.check && c.check.kind === 'config' && c.check.value === 'secrets.store';
    function editStore() {
      const s = st.one.secretStore || {};
      st.store = s.store || 'vaultwarden'; st.storeWhere = s.where || ''; st.storeNote = s.note || ''; st.storeEdit = true;
    }
    const saveStore = () => save({ secretStore: { store: st.store, where: st.storeWhere, note: st.storeNote } }, () => { st.storeEdit = false; });
    const kindsFor = c => [...new Set((c.needs.length ? c.needs : Object.keys(st.needKinds)).flatMap(n => st.needKinds[n] || []))];
    const choices = c => st.all.filter(p => kindsFor(c).includes(p.kind)
      && (!c.needs.includes('git-hook') || c.needs.includes('hook') || p.kind !== 'hooks' || p.git));
    const meet = (c, ref) => save({ met: { [c.key]: ref || null } });
    const notNeeded = c => save({ notNeeded: { [c.key]: st.why.trim() } }, () => { st.optional = ''; });
    const undo = c => save({ notNeeded: { [c.key]: null } });
    function askAi(c) {
      const text = t('ar.ai.build', { area: nameOf(st.one), condition: c.text, needs: c.needs.join(', ') || '–', key: c.key, id: st.id });
      show('home'); app.homeTab = 'ai'; send(text).catch(() => {});
    }
    const editors = { hooks: 'Hook', skills: 'Skill', rules: 'Rule', mcp: 'Mcp', conventions: 'Convention' };
    function newPuzzle(c, kind) {
      const editor = editors[kind];
      if (editor) {
        app['settings' + editor + 'New'] = kind === 'hooks' && c.needs.includes('git-hook') && !c.needs.includes('hook') ? 'git' : true;
        openSettingsFrom(nameOf(st.one), kind);
      } else {
        show('home'); app.homeTab = 'agents';
        app.showItem = { tab: 'agents', id: kind === 'workflows' ? ':new-workflow' : ':new-agent' };
      }
    }
    function openAssigned(p) {
      const kind = ['workflows', 'agents'].includes(p.kind) ? 'agent-roles' : p.kind;
      openPuzzle(kind, p.kind === 'workflows' ? 'workflow:' + p.id : p.id);
    }
    const setBlueprint = id => save({ blueprint: id }, () => { st.design = false; });
    function shareArea() {
      Object.assign(platform, { sharePick: 'areas/' + st.id, settings: '', item: '', take: '', tab: 'projects' });
      if (app.screen === 'platform') platform.share = 'suite';
      show('platform');
    }
    const takeVersion = () => save({ takeVersion: true });
    const saveDescription = () => save({ description: st.desc }, () => { st.editDesc = false; });
    const designInitial = computed(() => st.one?.blueprintDraft || st.one?.localBlueprint?.topics || []);
    const saveDesign = blueprintDesign => save({ blueprintDesign }, () => {
      st.design = blueprintDesign.draft;
      if (blueprintDesign.draft) st.msg = t('ar.design.draftSaved');
    });
    function enlarge() { large.value = true; largeBoard.value.showModal(); }
    // ── pictures (design bereiche-v5 part 2, lib/area-media.js): the area's, a topic's ('topic:<t>'), a condition's ('condition:<key>') ──
    const picInput = ref(null);
    const picOf = (a, what) => { const m = a && a.media; if (!m) return null; return what === 'area' ? m.area : what.startsWith('topic:') ? m.topics[what.slice(6)] || null : m.conditions[what.slice(10)] || null; };
    const picUrl = (a, what) => api.areaMediaUrl(a.id, what, (picOf(a, what) || {}).v);
    function choosePic(what) { st.more = false; st.picFor = what; st.picErr = ''; picInput.value && picInput.value.click(); }
    async function pickPic(e) {
      const f = e.target.files[0]; e.target.value = '';
      if (!f || !st.picFor) return;
      st.picBusy = true; st.picErr = '';
      try { const r = await api.areaMediaSet({ id: st.id, what: st.picFor, ...(await shrinkWide(f)) }); if (r.ok) await open(st.id); else st.picErr = t('ar.pic.err'); }
      catch { st.picErr = t('ar.pic.err'); }
      st.picBusy = false;
    }
    async function removePic(what) {
      st.more = false; st.picBusy = true; st.picErr = '';
      try { const r = await api.areaMediaSet({ id: st.id, what, remove: true }); if (r.ok) await open(st.id); else st.picErr = t('ar.pic.err'); } catch { st.picErr = t('ar.pic.err'); }
      st.picBusy = false;
    }
    // ⋯ in the head: closes when the focus leaves it; „Fertige Blaupause wählen“ goes to the choice above the topics
    const bpSelect = ref(null);
    function moreOut(e) { if (!e.currentTarget.contains(e.relatedTarget)) st.more = false; }
    function chooseBlueprint() { nextTick(() => { const el = bpSelect.value; if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus(); } }); }
    function closeBoard() { largeBoard.value.close(); }

    // ── the puzzles by kind ──
    const byKind = computed(() => KINDS.map(k => ({ k, items: st.one ? st.one.puzzles.filter(p => p.kind === k) : [] })));
    const kindItems = computed(() => (byKind.value.find(x => x.k === st.kind) || { items: [] }).items);
    async function flip(p) {
      st.busy = true;
      try { const r = await api.areaSwitch(p.kind, p.id, !p.on); if (r.ok === false) { st.msg = t('ar.err.switch'); st.bad = true; } await open(st.id); } catch (e) { st.msg = e.message; st.bad = true; }
      st.busy = false;
    }
    const own = () => st.one.puzzles.filter(p => !p.viaCondition).map(p => ({ kind: p.kind, id: p.id }));
    const addable = computed(() => {
      const q = st.addQ.trim().toLowerCase();
      return st.all.filter(p => p.kind === st.kind && !st.one.puzzles.some(x => x.kind === p.kind && x.id === p.id) && (!q || (p.name + ' ' + p.id).toLowerCase().includes(q)));
    });
    const add = p => save({ puzzles: [...own(), { kind: p.kind, id: p.id }] }, () => { st.adding = false; st.addQ = ''; });
    const takeOff = p => save({ puzzles: own().filter(x => !(x.kind === p.kind && x.id === p.id)) });
    function openKind(k) { show('home'); app.homeTab = k === 'workflows' ? 'agents' : k; }
    async function removeArea() {
      if (!window.confirm(t('ar.removeAsk', { name: nameOf(st.one) }))) return;
      st.busy = true;
      try { const r = await api.areaRemove(st.id); if (r.ok) back(); else { st.msg = t('ar.err.other'); st.bad = true; } } catch (e) { st.msg = e.message; st.bad = true; }
      st.busy = false;
    }

    return { platform, community, openCommunity, t, st, storeCondition, editStore, saveStore, openSettings, supplementStart, nameOf,
      kindName, navigate, refreshArea, back, backTopic, newOne, create, bp, pct, score, topic, topicText, topicPuzzles, kindsFor, choices, meet,
      notNeeded, undo, askAi, newPuzzle, openAssigned, setBlueprint, shareArea, takeVersion, saveDescription, designInitial, saveDesign,
      cond, isStandard, condEditable, refreshCond, startEdit, standardEdit, saveCond, condNeeds, condLine,
      largeBoard, large, enlarge, closeBoard, bpSelect, moreOut, chooseBlueprint, picInput, picOf, picUrl, choosePic, pickPic, removePic, byKind, kindItems, flip, addable, add, takeOff, openKind, removeArea, MARK };
  },
  template: `
  <section class="ag ar">
    <input ref="picInput" type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" hidden @change="pickPic">
    <p v-if="st.migration.length" class="err" role="status">{{ t('ar.migration', { paths: st.migration.join(', ') }) }}</p>
    <template v-if="!st.id">
      <PageHead :title="t('ar.title')" :text="t('ar.sub')" :hint="st.areaDir" />
      <RegistryHint area="areas" />
      <p v-if="st.error" class="err" role="alert"><b>{{ t('ds.br.err.load', { what: t('ar.title') }) }}</b> <span>{{ t('ds.br.err.todo', { detail: st.error }) }}</span></p>
      <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
      <p v-if="!st.loading && st.startMissing" class="hintline"><button type="button" class="btn" :disabled="st.busy" @click="supplementStart">{{ t('ar.start.add') }}</button> {{ t('ar.start.text', { action: t('ar.start.add') }) }}</p>
      <StateLine v-if="st.loading" loading />
      <div v-else class="ar-grid">
        <button v-for="a in st.areas" :key="a.id" type="button" class="ar-card ar-list-card" :data-anleitung="a.virtual && a.id === 'basis' ? 'areas.basis' : null" @click="navigate(a.id)">
          <span v-if="picOf(a, 'area')" class="ar-mini ar-pic" :data-anleitung="a === st.areas.find(x => !x.virtual) ? 'areas.board' : null"><video v-if="picOf(a, 'area').video" :src="picUrl(a, 'area')" muted autoplay loop playsinline></video><img v-else :src="picUrl(a, 'area')" alt="" loading="lazy"></span>
          <AreaBoardPreview v-else :board="a.board" :data-anleitung="a === st.areas.find(x => !x.virtual) ? 'areas.board' : null" />
          <span class="ar-ct"><b>{{ nameOf(a) }}</b><small v-if="a.virtual">{{ t('ar.always') }}</small><small v-else-if="a.puzzles" :data-anleitung="a === st.areas.find(x => !x.virtual) ? 'areas.on' : null">{{ t('ar.on', { n: a.on, of: a.puzzles }) }}</small></span>
          <span class="ar-ctx" :class="{ none: !a.virtual && !a.description }">{{ a.virtual ? t('ar.basis.text') : a.description || t('ar.desc.none') }}</span>
          <span v-if="a.kinds && Object.keys(a.kinds).length" class="ar-chips" :data-anleitung="a === st.areas.find(x => !x.virtual) ? 'areas.kinds' : null"><span v-for="(n, k) in a.kinds" :key="k" class="ar-chip">{{ n }} {{ kindName(k) }}</span></span>
          <span v-if="a.blueprint && !a.blueprint.missing" class="bp-cov" :data-anleitung="a === st.areas.find(x => !x.virtual) ? 'areas.blueprint' : null"><span>{{ a.blueprint.title }}<em v-if="a.blueprint.newer"> · {{ t('ar.newer', { v: a.blueprint.newer }) }}</em></span><span class="bp-bar" aria-hidden="true"><i :style="{ width: pct(a.blueprint) + '%' }"></i></span><small>{{ t('ar.met', { n: score(a.blueprint).met, of: score(a.blueprint).of }) }}</small></span>
          <span v-else class="bp-cov none" :data-anleitung="a === st.areas.find(x => !x.virtual) ? 'areas.blueprint' : null"><span>{{ t('ar.noBlueprint') }}</span></span>
        </button>
        <form v-if="st.neu" class="ar-card ar-newform" @submit.prevent="create">
          <b>{{ t('ar.new') }}</b>
          <label>{{ t('ar.f.name') }}<input v-model="st.neu.name" class="inp" maxlength="80" :placeholder="t('ar.f.name.ph')" v-focus></label>
          <label>{{ t('ar.f.desc') }}<input v-model="st.neu.description" class="inp" maxlength="300"></label>
          <label>{{ t('ar.f.blueprint') }}<select v-model="st.neu.blueprint" class="inp"><option value="">{{ t('ar.noBlueprint') }}</option><option v-for="b in st.blueprints.filter(x => !x.errors && x.id !== 'basis')" :key="b.id" :value="b.id">{{ b.title }}</option></select></label>
          <span class="dsp-acts"><button class="btn" type="button" @click="st.neu = null">{{ t('ds.cancel') }}</button><button class="btn primary" type="submit" :disabled="st.busy || !st.neu.name.trim()">{{ t('ar.create') }}</button></span>
        </form>
        <button v-else type="button" class="ar-card ar-new" @click="newOne"><b>+ {{ t('ar.new') }}</b><span class="ar-ctx">{{ t('ar.new.text') }}</span></button>
      </div>
    </template>

    <!-- one condition on its own page (design bereiche-v5 part 3): what it asks, where Trinity looks, what meets it, settings -->
    <template v-else-if="st.one && st.topic && st.cond">
      <button id="ar-page-start" type="button" class="link" @click="navigate(st.id, st.topic)">‹ {{ topic ? topic.name : nameOf(st.one) }}</button>
      <template v-if="cond">
        <PageHead :title="cond.text">
          <template #pic><span v-if="picOf(st.one, 'condition:' + cond.key)" class="ar-cpic"><video v-if="picOf(st.one, 'condition:' + cond.key).video" :src="picUrl(st.one, 'condition:' + cond.key)" muted autoplay loop playsinline></video><img v-else :src="picUrl(st.one, 'condition:' + cond.key)" alt=""></span></template>
          <p v-if="(st.blItem && st.blItem.why) || cond.why" class="p">{{ st.blItem && st.blItem.why ? st.blItem.why : cond.why }}</p>
          <div class="ar-chips ar-cchips"><span class="bp-c ar-cst" :class="cond.state"><span class="bp-st">{{ t(MARK[cond.state]) }}</span></span><span v-if="cond.level" class="ar-chip">{{ t('s3.level.' + ((st.blItem && st.blItem.level) || cond.level)) }}</span><span class="ar-chip">{{ topic.name }}</span><span class="ar-chip">{{ nameOf(st.one) }}</span><span v-if="st.blItem && st.blItem.edited" class="ar-chip">{{ t('ar.c.edited') }}</span></div>
          <template #actions>
            <button v-if="condEditable" type="button" class="btn" :aria-expanded="String(st.editCond)" @click="startEdit">{{ t('tpl.edit') }}</button>
            <div class="pfs-menu ar-more" @keydown.esc="st.more = false" @focusout="moreOut">
              <button type="button" class="btn ar-more-btn" aria-haspopup="menu" :aria-expanded="String(st.more)" :aria-label="t('ar.actions')" :title="t('ar.actions')" @click="st.more = !st.more">⋯</button>
              <div v-if="st.more" class="pfs-drop" role="menu">
                <button type="button" role="menuitem" :disabled="st.picBusy" @click="choosePic('condition:' + cond.key)"><b>{{ t(picOf(st.one, 'condition:' + cond.key) ? 'pfc.change' : 'pfc.add') }}</b></button>
                <button v-if="picOf(st.one, 'condition:' + cond.key)" type="button" role="menuitem" :disabled="st.picBusy" @click="removePic('condition:' + cond.key)"><b>{{ t('pfc.remove') }}</b></button>
              </div>
            </div>
          </template>
        </PageHead>
        <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
        <p v-if="st.picErr" class="err" role="alert">{{ st.picErr }}</p>
        <!-- Bearbeiten: Basis per project (trinity-memory/project/basis.json), an own blueprint in its blueprint.md -->
        <form v-if="st.editCond" class="locks ar-cedit" @submit.prevent="saveCond">
          <template v-if="isStandard(cond)">
            <label>{{ t('ar.f.name') }}<input v-model="st.cf.name" class="inp" maxlength="80" required v-focus></label>
            <label>{{ t('ar.c.f.why') }}<input v-model="st.cf.why" class="inp" maxlength="300"></label>
            <label>{{ t('ar.c.f.level') }}<select v-model="st.cf.level" class="inp"><option v-for="lv in ['must', 'should', 'may']" :key="lv" :value="lv">{{ t('s3.level.' + lv) }}</option></select></label>
            <label>{{ t('ar.c.f.paths') }}<textarea v-model="st.cf.paths" class="inp mono" rows="4"></textarea></label>
            <label class="ar-check"><input v-model="st.cf.ai" type="checkbox"> {{ t('ar.c.f.ai') }}</label>
          </template>
          <template v-else>
            <label>{{ t('ar.design.condition') }}<input v-model="st.cf.text" class="inp" maxlength="300" required v-focus></label>
            <fieldset class="ar-needs"><legend>{{ t('ar.design.needs') }}</legend><label v-for="n in condNeeds" :key="n" class="ar-check"><input v-model="st.cf.needs" type="checkbox" :value="n"> {{ n }}</label></fieldset>
            <label>{{ t('ar.c.f.file') }}<input v-model="st.cf.file" class="inp mono" maxlength="300"></label>
          </template>
          <div class="ar-chips">
            <button type="submit" class="btn primary sm" :disabled="st.busy">{{ t('tpl.save') }}</button>
            <button type="button" class="link" @click="st.editCond = false">{{ t('ds.cancel') }}</button>
            <button v-if="isStandard(cond) && st.blItem && st.blItem.edited" type="button" class="link" :disabled="st.busy" @click="standardEdit(null)">{{ t('ar.c.reset') }}</button>
          </div>
        </form>
        <!-- Basis: the standard's own screen, as on Übersicht › Basis -->
        <BaselineView v-if="isStandard(cond)" full :item="cond.check.value" @changed="refreshCond" />
        <div v-else class="ar-conditions ar-cone">
          <article v-for="c in [cond]" :key="c.key" class="bp-c ar-panel" :class="c.state">
            <template v-if="c.state === 'nein'">
              <span class="hintline">{{ t('ar.why', { why: c.reason || '–' }) }}</span>
              <button v-if="!st.one.virtual" type="button" class="link ar-start" :disabled="st.busy" @click="undo(c)">{{ t('ar.undo.nein') }}</button>
            </template>
            <template v-else>
              <div v-if="!st.one.virtual" class="ar-fill">
                <label>{{ t('ar.filledBy') }}
                  <select class="inp" :value="c.by[0]?.ref || ''" :disabled="st.busy" @change="meet(c, $event.target.value)">
                    <option value="">{{ t('ar.unassigned') }}</option>
                    <option v-if="c.by.length && !choices(c).some(p => p.kind + '/' + p.id === c.by[0].ref)" :value="c.by[0].ref">{{ c.by[0].missing ? t('ar.gone', { ref: c.by[0].ref }) : kindName(c.by[0].kind) + ' · ' + c.by[0].name }}</option>
                    <option v-for="p in choices(c)" :key="p.kind + '/' + p.id" :value="p.kind + '/' + p.id">{{ kindName(p.kind) }} · {{ p.name }}</option>
                  </select>
                </label>
                <button v-if="c.by[0] && !c.by[0].missing" type="button" class="link" @click="openAssigned(c.by[0])">{{ t('ar.open') }} ›</button>
              </div>
              <span v-if="c.gitSourceOff" class="bp-need">{{ t('ar.gitSource.text', { action: t('shk.sources') }) }} <button type="button" class="link" @click="openSettings('hooks')">{{ t('shk.sources') }} › Git</button></span>
              <span v-else-if="c.byCheck" class="bp-need">{{ t('ar.byCheck') }}</span>
              <span v-if="c.needs.length" class="bp-need">{{ t('ar.needs', { what: c.needs.join(', ') }) }}</span>
              <div v-if="!st.one.virtual" class="ar-chips">
                <select class="inp" :aria-label="t('ar.newPuzzle')" value="" @change="newPuzzle(c, $event.target.value); $event.target.value = ''">
                  <option value="" disabled>+ {{ t('ar.newPuzzle') }}</option>
                  <option v-for="kind in kindsFor(c)" :key="kind" :value="kind">{{ kindName(kind) }}</option>
                </select>
                <button v-if="community.url" type="button" class="link" @click="openCommunity('/')">{{ t('ar.fromCommunity') }}</button>
              </div>
              <div v-if="!st.one.virtual" class="ar-chips">
                <button v-if="c.state === 'aus' && !c.gitSourceOff && c.by[0]?.kind" type="button" class="link" :disabled="st.busy" @click="flip(c.by[0])">{{ t('ar.switchOn') }}</button>
                <button v-if="c.state === 'fehlt' || c.state === 'teil'" type="button" class="link" @click="askAi(c)">{{ t('ar.ai') }}</button>
                <button type="button" class="link" :aria-expanded="st.optional === c.key" @click="st.optional = st.optional === c.key ? '' : c.key; st.why = ''">{{ t('ar.notNeeded') }}</button>
              </div>
              <form v-if="st.optional === c.key" class="bp-acts2" @submit.prevent="notNeeded(c)">
                <input v-model="st.why" class="inp" required maxlength="200" :placeholder="t('ar.why.ph')" :aria-label="t('ar.why.ph')">
                <button type="submit" class="btn sm" :disabled="st.busy">{{ t('tpl.save') }}</button>
              </form>
              <template v-if="storeCondition(c)">
                <form v-if="st.storeEdit" class="bp-fill" @submit.prevent="saveStore">
                  <label>{{ t('ar.store.question') }}<select v-model="st.store" class="inp">
                    <option value="vaultwarden">{{ t('ar.store.vaultwarden') }}</option>
                    <option value="bitwarden">Bitwarden</option><option value="1password">1Password</option>
                    <option value="azure-key-vault">Azure Key Vault</option><option value="hashicorp-vault">HashiCorp Vault</option>
                    <option value="other">{{ t('ar.store.other') }}</option><option value="none">{{ t('ar.store.none') }}</option>
                  </select></label>
                  <p v-if="st.store === 'vaultwarden'" class="hintline">{{ t('ar.store.vaultwarden.description') }}</p>
                  <a class="link accent ar-store-link" href="https://github.com/dani-garcia/vaultwarden" target="_blank" rel="noopener noreferrer">Vaultwarden ↗</a>
                  <p class="hintline">{{ t('ar.store.metadata') }}</p>
                  <label v-if="st.store !== 'none'">{{ t('ar.store.where') }}<input v-model="st.storeWhere" class="inp" type="url" maxlength="500"></label>
                  <label v-if="st.store !== 'none'">{{ t('ar.store.note') }}<input v-model="st.storeNote" class="inp" maxlength="200" :required="st.store === 'other'"></label>
                  <button class="btn sm" type="submit" :disabled="st.busy">{{ t('ar.store.save') }}</button>
                </form>
                <template v-else><span v-if="st.one.secretStore">{{ st.one.secretStore.store === 'none' ? t('ar.store.none') : st.one.secretStore.store }}</span> <button class="link" type="button" @click="editStore">{{ t(st.one.secretStore ? 'ar.store.change' : 'ar.store.question') }}</button></template>
              </template>
            </template>
          </article>
        </div>
        <div class="locks ar-belongs">
          <h4>{{ t('ar.c.belongs') }}</h4>
          <div class="srow"><b>{{ nameOf(st.one) }} › {{ topic.name }}</b><small>{{ st.one.virtual ? t('ar.basis.text') : st.one.description || t('ar.desc.none') }}</small>
            <span class="ep-ctl"><button type="button" class="link" @click="navigate(st.id)">{{ t('ar.open') }} ›</button></span></div>
          <div v-if="bp" class="srow"><b>{{ bp.title }}</b><small><span class="bp-bar ar-progress" aria-hidden="true"><i :style="{ width: pct(bp) + '%' }"></i></span> {{ t('ar.met', { n: score(bp).met, of: score(bp).of }) }}<template v-if="!condEditable"> · {{ t('ar.c.noEdit', { title: bp.title }) }}</template></small></div>
        </div>
      </template>
      <p v-else class="err" role="alert">{{ t('ar.err.other') }}</p>
    </template>

    <template v-else-if="st.one && st.topic">
      <button id="ar-page-start" type="button" class="link" @click="backTopic">‹ {{ nameOf(st.one) }}</button>
      <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
      <template v-if="topic">
        <div v-if="picOf(st.one, 'topic:' + topic.id)" class="ar-band"><video v-if="picOf(st.one, 'topic:' + topic.id).video" :src="picUrl(st.one, 'topic:' + topic.id)" muted autoplay loop playsinline></video><img v-else :src="picUrl(st.one, 'topic:' + topic.id)" alt=""></div>
        <PageHead :title="topic.name" :text="topicText(topic)" :hint="bp.title">
          <template #actions>
            <button type="button" class="btn" :disabled="st.picBusy" @click="choosePic('topic:' + topic.id)">{{ t(picOf(st.one, 'topic:' + topic.id) ? 'pfc.change' : 'pfc.add') }}</button>
            <button v-if="picOf(st.one, 'topic:' + topic.id)" type="button" class="link" :disabled="st.picBusy" @click="removePic('topic:' + topic.id)">{{ t('pfc.remove') }}</button>
          </template>
        </PageHead>
        <p v-if="st.picErr" class="err" role="alert">{{ st.picErr }}</p>
        <h2 class="ar-h4">{{ t('ar.conditions') }}</h2>
        <div class="ar-conditions">
          <button v-for="c in topic.conditions" :key="c.key" type="button" class="ar-card bp-c ar-panel ar-ccard" :class="c.state" @click="navigate(st.id, st.topic, c.id)">
            <span v-if="picOf(st.one, 'condition:' + c.key)" class="ar-topic-pic"><video v-if="picOf(st.one, 'condition:' + c.key).video" :src="picUrl(st.one, 'condition:' + c.key)" muted autoplay loop playsinline></video><img v-else :src="picUrl(st.one, 'condition:' + c.key)" alt="" loading="lazy"></span>
            <span class="ar-status"><span class="bp-st">{{ t(MARK[c.state]) }}</span><b>{{ c.text }}</b></span>
            <span v-if="condLine(c)" class="hintline">{{ condLine(c) }}</span>
          </button>
        </div>
      </template>
      <p v-else class="err" role="alert">{{ t('ar.err.other') }}</p>
    </template>

    <template v-else-if="st.one">
      <button id="ar-page-start" type="button" class="link" @click="back">‹ {{ t('ar.title') }}</button>
      <!-- the head (design bereiche-v5, part 1): name, sentence and path; Teilen and Schicken; the rest in ⋯ -->
      <div v-if="picOf(st.one, 'area')" class="ar-band"><video v-if="picOf(st.one, 'area').video" :src="picUrl(st.one, 'area')" muted autoplay loop playsinline></video><img v-else :src="picUrl(st.one, 'area')" alt=""><button type="button" class="btn sm" :disabled="st.picBusy" @click="choosePic('area')">{{ t('pfc.change') }}</button></div>
      <PageHead :title="nameOf(st.one)">
        <form v-if="st.editDesc" class="ar-desc" @submit.prevent="saveDescription">
          <textarea v-model="st.desc" class="inp" rows="2" maxlength="300" :aria-label="t('ar.f.desc')" v-focus></textarea>
          <div class="ar-chips"><button type="submit" class="btn sm" :disabled="st.busy">{{ t('tpl.save') }}</button><button type="button" class="link" @click="st.editDesc = false">{{ t('ds.cancel') }}</button></div>
        </form>
        <p v-else-if="st.one.virtual" class="p">{{ t('ar.basis.text') }}</p>
        <button v-else type="button" class="ar-desc-edit" :class="{ none: !st.one.description }" :title="t('ar.editDescription')" @click="st.desc = st.one.description; st.editDesc = true">{{ st.one.description || t('ar.design.noDescription') }} <span aria-hidden="true">✎</span></button>
        <small class="ar-path">{{ st.one.file }}</small>
        <template #actions>
          <button v-if="!st.one.virtual && platform.url && platform.me" type="button" class="btn" @click="shareArea">{{ t('pfs.btn') }}</button>
          <PuzzleSend v-if="!st.one.virtual" kind="areas" :name="st.one.id" local />
          <div class="pfs-menu ar-more" @keydown.esc="st.more = false" @focusout="moreOut">
            <button type="button" class="btn ar-more-btn" aria-haspopup="menu" :aria-expanded="String(st.more)" :aria-label="t('ar.actions')" :title="t('ar.actions')" @click="st.more = !st.more">⋯</button>
            <div v-if="st.more" class="pfs-drop" role="menu">
              <button type="button" role="menuitem" :disabled="st.picBusy" @click="choosePic('area')"><b>{{ t(picOf(st.one, 'area') ? 'pfc.change' : 'pfc.add') }}</b></button>
              <button v-if="picOf(st.one, 'area')" type="button" role="menuitem" :disabled="st.picBusy" @click="removePic('area')"><b>{{ t('pfc.remove') }}</b></button>
              <button v-if="!st.one.virtual" type="button" role="menuitem" @click="st.more = false; chooseBlueprint()"><b>{{ t('ar.design.choose') }}</b></button>
              <button v-if="!st.one.virtual" type="button" role="menuitem" class="ar-danger" :disabled="st.busy" @click="st.more = false; removeArea()"><b>{{ t('ar.remove') }}</b></button>
            </div>
          </div>
        </template>
      </PageHead>
      <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>
      <p v-if="st.picErr" class="err" role="alert">{{ st.picErr }}</p>
      <div class="ar-top">
        <span v-if="bp" class="bp-bar ar-progress" aria-hidden="true"><i :style="{ width: pct(bp) + '%' }"></i></span>
        <span class="hintline">{{ bp ? t('ar.progress', { met: score(bp).met, total: score(bp).of, on: st.one.on, puzzles: st.one.puzzles.length }) : t('ar.progress.nobp', { on: st.one.on, puzzles: st.one.puzzles.length }) }}</span>
        <button v-if="bp?.newer" type="button" class="btn sm" :disabled="st.busy" @click="takeVersion">{{ t('ar.take', { v: bp.newer }) }}</button>
      </div>
      <div class="ar-section"><h2 class="ar-h4">{{ t('ar.board') }}</h2><button type="button" class="link" @click="enlarge">{{ t('ar.large') }} ›</button></div>
      <dialog ref="largeBoard" id="ar-large-board" class="ar-board-dialog" :aria-label="t('ar.board')" @close="large = false">
        <div class="ar-section"><h2 class="ar-h4">{{ t('ar.board') }}</h2><button type="button" class="btn" autofocus @click="closeBoard">{{ t('ar.b.close') }}</button></div>
        <div id="ar-large-target"></div>
      </dialog>
      <Teleport to="#ar-large-target" :disabled="!large" defer>
        <AreaBoard :key="st.one.id" :area="st.one" :all="st.all" :events="st.events" :compact="!large" @switch="flip" @open-kind="openKind" @changed="refreshArea" />
      </Teleport>

      <!-- the blueprint where the topics are: choose a finished one or design an own one -->
      <template v-if="!st.one.virtual">
        <div class="ar-section"><h2 class="ar-h4">{{ t('ar.f.blueprint') }}</h2><span class="hintline">{{ bp ? bp.title : t('ar.noBlueprint') }}</span></div>
        <div class="ar-bp-row">
          <select ref="bpSelect" class="inp" :aria-label="t('ar.f.blueprint')" :value="bp?.origin === 'area' ? './blueprint.md' : st.one.blueprint?.id || ''" :disabled="st.busy" @change="setBlueprint($event.target.value)">
            <option value="">{{ t('ar.design.choose') }}</option>
            <option v-if="st.one.blueprint?.missing" :value="st.one.blueprint.id" disabled>{{ st.one.blueprint.id }}</option>
            <option v-if="st.one.localBlueprint" value="./blueprint.md">{{ t('ar.origin.area') }}</option>
            <option v-for="b in st.blueprints.filter(x => !x.errors)" :key="b.id" :value="b.id">{{ b.title }}</option>
          </select>
          <button type="button" class="btn" :aria-expanded="String(st.design)" @click="st.design = !st.design">{{ t(bp?.origin === 'area' ? 'ar.design.edit' : 'ar.design.title') }}</button>
          <span v-if="!bp" class="hintline">{{ t('ar.bp.what') }}</span>
        </div>
        <p v-if="st.one.blueprint?.missing" class="err">{{ t('ar.bp.missing', { id: st.one.blueprint.id }) }}</p>
        <AreaBlueprintEditor v-if="st.design" :key="st.one.id" :initial="designInitial" :needs="['hook', 'git-hook', 'skill', 'agent', 'rule', 'mcp', 'schedule']" :busy="st.busy" @save="saveDesign" />
      </template>
      <template v-if="bp">
        <div class="ar-section">
          <h2 class="ar-h4">{{ t('ar.topics') }}</h2>
        </div>
        <div class="ar-topics">
          <button v-for="tp in bp.topics" :key="tp.id" type="button" class="ar-card ar-topic" @click="navigate(st.id, tp.id)">
            <span v-if="picOf(st.one, 'topic:' + tp.id)" class="ar-topic-pic"><video v-if="picOf(st.one, 'topic:' + tp.id).video" :src="picUrl(st.one, 'topic:' + tp.id)" muted autoplay loop playsinline></video><img v-else :src="picUrl(st.one, 'topic:' + tp.id)" alt="" loading="lazy"></span>
            <span class="ar-ring" :style="{ '--ar-score': pct(tp) + '%' }"><span>{{ score(tp).met }}/{{ score(tp).of }}</span></span>
            <span class="ar-topic-body">
              <b>{{ tp.name }}</b>
              <span class="ar-ctx">{{ topicText(tp) }}</span>
              <span class="ar-chips">
                <span v-for="p in topicPuzzles(tp)" :key="p.ref" class="ar-chip" :class="{ off: !p.on }">{{ kindName(p.kind) }} · {{ p.name }}</span>
                <span v-if="score(tp).of > score(tp).met" class="ar-chip gone">{{ t('ar.pending', { n: score(tp).of - score(tp).met }) }}</span>
              </span>
            </span>
          </button>
        </div>
      </template>
      <template v-if="!st.one.virtual">
        <h4 class="ar-h4">{{ t('ar.puzzles', { name: nameOf(st.one) }) }}</h4>
        <div class="ar-kinds">
          <button v-for="g in byKind" :key="g.k" type="button" class="ar-kind" :class="{ none: !g.items.length, on: st.kind === g.k }" :aria-pressed="String(st.kind === g.k)" @click="st.kind = st.kind === g.k ? '' : g.k; st.adding = false"><b>{{ kindName(g.k) }}</b><small>{{ g.items.length ? t('ar.inArea', { n: g.items.length }) : '+ ' + t('ar.add') }}</small></button>
        </div>
        <div v-if="st.kind" class="locks ar-konf">
          <h4>{{ nameOf(st.one) }} › {{ kindName(st.kind) }}<span>{{ t('ar.on', { n: kindItems.filter(p => p.on).length, of: kindItems.length }) }}</span></h4>
          <div v-for="p in kindItems" :key="p.id" class="srow">
            <b>{{ p.name }}<span v-if="!p.exists" class="ag-tag">{{ t('ar.gone.short') }}</span><span v-if="p.viaCondition" class="ag-tag">{{ t('ar.viaCondition') }}</span></b>
            <small>{{ p.description }} · <button class="link" type="button" @click="openKind(p.kind)">{{ t('ar.openIn', { kind: kindName(p.kind) }) }} ›</button><template v-if="!p.viaCondition"> · <button class="link" type="button" :disabled="st.busy" @click="takeOff(p)">{{ t('ar.takeOff') }}</button></template></small>
            <span class="ep-ctl"><button v-if="p.sw" class="sw" type="button" role="switch" :aria-checked="String(p.on)" :aria-label="p.name" :disabled="st.busy" @click="flip(p)"></button><span v-else class="hintline">{{ t('ar.noSwitch') }}</span></span>
          </div>
          <div class="srow ar-add">
            <b>+ {{ t('ar.addKind', { kind: kindName(st.kind) }) }}</b>
            <small v-if="!st.adding"><button class="link" type="button" @click="st.adding = true">{{ t('ar.fromBrain') }}</button> · <button class="link" type="button" @click="openKind(st.kind)">{{ t('ar.writeNew') }}</button></small>
            <div v-else class="ar-addlist"><input v-model="st.addQ" class="inp" :placeholder="t('ar.pick.ph')" v-focus><button v-for="p in addable" :key="p.id" type="button" class="bp-opt" :disabled="st.busy" @click="add(p)"><b>{{ p.name }}</b><small>{{ p.description }}</small></button><span v-if="!addable.length" class="hintline">{{ t('ar.pick.none') }}</span></div>
          </div>
        </div>
      </template>
    </template>
    <template v-else-if="st.failed">
      <button type="button" class="link" @click="back">‹ {{ t('ar.title') }}</button>
      <p class="err" role="alert">{{ t('ar.err.other') }}</p>
    </template>
    <StateLine v-else loading />
  </section>`,
};
