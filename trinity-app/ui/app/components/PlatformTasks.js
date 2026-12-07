import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onPlatformLive } from '../core/platform-live.js';
import { enter, call } from '../core/call.js';
import TaskBoard from './TaskBoard.js';
import IterationPick from './IterationPick.js';
import SubTasks from './SubTasks.js';
import TaskPick from './TaskPick.js';
import SprintClose from './SprintClose.js';
import { tasks as taskPrefs, setSub } from '../core/tasks.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';
import { idOf } from '../core/platform.js';
import { initials as peopleInitials } from '../core/people.js';

/**
 * Aufgaben on a project of trinity-internal (A8, contract 1.13; design entwicklung/design/zusammenarbeit-v1.html):
 * the same board as in the workbench (TaskBoard). The tasks stay in the project's repo: this project's board is read
 * here, another project's comes as its workbench last reported it. A card moved or made there waits (dashed) until a
 * workbench of the team runs it in the repo. A card opens a small box: where it is, who is on it, a call about it.
 */
export default {
  components: { TaskBoard, Avatar, PlatformError, StateLine, IterationPick, SubTasks, TaskPick, SprintClose },
  props: { id: { type: String, required: true }, name: { type: String, default: '' } },
  setup(props) {
    const st = reactive({ loading: true, error: '', source: '', board: null, tab: '', pid: '', calls: [], open: null, nw: { open: false, title: '', kind: '', flow: '', parent: null, iteration: '' }, busy: '', msg: '', bad: false, what: '', iter: '', pick: '', wmsg: '', link: '' });

    async function load() {
      try {
        const [b, c] = await Promise.all([api.workBoard(props.id), api.workCalls(props.id).catch(() => ({ calls: [] }))]);
        if (b.error) { st.error = b.error; st.board = null; }
        else {
          st.error = ''; st.board = b.board; st.source = b.source;
          if (!b.board.flows.some(f => f.id === st.tab)) st.tab = (b.board.flows[0] || {}).id || '';
        }
        st.calls = c.calls || [];
        st.pid = c.project || st.pid;
      } catch { st.error = 'server'; }
      st.loading = false;
    }
    watch(() => props.id, () => { Object.assign(st, { loading: true, board: null, open: null, msg: '' }); load(); }, { immediate: true });
    let timer = null;
    const later = () => { clearTimeout(timer); timer = setTimeout(load, 400); };
    const off = onPlatformLive(n => { if (st.pid && n.project === st.pid && (n.live === 'board' || n.live === 'call')) later(); });
    onBeforeUnmount(() => { off(); clearTimeout(timer); });

    const flow = computed(() => (st.board ? st.board.flows.find(f => f.id === st.tab) || null : null));

    // ── Unteraufgaben und Iterationen (contract 1.32; design aufgaben-hierarchie-internal.html) ──
    const all = computed(() => (st.board ? st.board.tasks : []));
    const releases = computed(() => (st.board && st.board.iterations) || []);
    const sprints = computed(() => releases.value.flatMap(r => r.sprints.map(s => ({ ...s, release: r.name }))));
    const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    // the sprint of today (the same rule as engine/lib/hierarchy.js current())
    const current = computed(() => { const i = sprints.value.findIndex(s => s.start && s.end && s.start <= day() && day() <= s.end); return i < 0 ? '' : (sprints.value.slice(i).find(s => !s.closed) || {}).id || ''; });
    const iterOf = v => (v === 'aktuell' ? current.value || '#keiner' : v);
    const inIter = (x, v) => (!v ? true : v === '-' ? !x.iteration : x.iteration === iterOf(v));
    const iterCount = v => all.value.filter(x => inIter(x, v)).length;
    const byId = computed(() => new Map(all.value.filter(x => x.id).map(x => [x.id, x])));
    const kidsMap = computed(() => { const m = new Map(); for (const x of all.value) if (x.parent && x.id) { if (!m.has(x.parent)) m.set(x.parent, []); m.get(x.parent).push(x); } return m; });
    const hasTree = computed(() => all.value.some(x => x.parent));
    const lastStep = f => { const fl = st.board && st.board.flows.find(y => y.id === f); return fl ? fl.steps[fl.steps.length - 1].folder : ''; };
    const isDone = x => x.step === lastStep(x.flow);
    const stepNameOf = x => { const fl = st.board && st.board.flows.find(y => y.id === x.flow); return ((fl && fl.steps.find(s => s.folder === x.step)) || {}).name || x.step; };
    const kidRow = x => ({ id: x.id, title: x.title, kind: x.kind, step: stepNameOf(x), done: isDone(x) });
    const chain = x => { const out = []; let at = byId.value.get(x.parent); while (at && !out.includes(at) && at !== x) { out.unshift(at); at = byId.value.get(at.parent); } return out; };
    const cardUp = x => { const p = byId.value.get(x.parent); return p ? { id: p.id, title: p.title } : null; };
    const cardKids = x => (taskPrefs.sub === 'cards' ? [] : (kidsMap.value.get(x.id) || []).map(kidRow));
    const kindsBelow = kindId => { const ks = (st.board && st.board.kinds) || []; const k = ks.find(y => y.id === kindId); return k && (k.contains || []).length ? ks.filter(y => k.contains.includes(y.id)) : ks; };
    const inFlowAll = computed(() => (st.board && flow.value ? all.value.filter(x => x.flow === flow.value.id) : []));
    const cards = computed(() => {
      const shown = inFlowAll.value.filter(x => inIter(x, st.iter));
      if (taskPrefs.sub === 'cards' || !hasTree.value) return shown;
      const here = new Set(shown.map(x => x.id).filter(Boolean));
      return shown.filter(x => !here.has(x.parent));
    });
    const chosenSprint = computed(() => sprints.value.find(s => s.id === iterOf(st.iter)) || null);
    const sprintTasks = computed(() => (chosenSprint.value ? all.value.filter(x => x.iteration === chosenSprint.value.id).map(kidRow) : []));
    const sprintTargets = computed(() => { const i = sprints.value.findIndex(s => s.id === chosenSprint.value?.id); return sprints.value.filter((s, j) => j > i && !s.closed); });
    const sprintName = id => (sprints.value.find(s => s.id === id) || {}).name || id;
    const kindName = x => ((st.board && st.board.kinds.find(k => k.id === x.kind)) || {}).name || x.kind;
    const fields = x => Object.entries(x.fields || {}).map(([id, v]) => (/^(true|ja|yes|1)$/i.test(v) ? { id, type: 'check' } : { id, type: 'text', v }));
    // what waits: a move shows on its card, a new task as a dashed card in the first step of its flow
    const waiting = computed(() => (st.board ? st.board.ops.filter(o => o.state === 'waiting' || o.state === 'running') : []));
    const moving = x => waiting.value.find(o => o.op === 'move' && (o.task === x.id || o.task === x.key));
    const stepName = folder => ((flow.value && flow.value.steps.find(s => s.folder === folder)) || {}).name || folder;
    const newIn = s => (flow.value && flow.value.steps[0] === s ? waiting.value.filter(o => o.op === 'new' && (!o.flow || o.flow === flow.value.id)) : []);
    const failedOps = computed(() => (st.board ? st.board.ops.filter(o => o.state === 'failed') : []));
    const callAt = x => st.calls.find(c => c.task && c.task === x.id);
    const initials = peopleInitials;
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
    const mayChange = computed(() => !!(st.board && st.board.mayChange && (props.id === 'local' || st.source === 'server' || st.source === 'repo')));

    async function move(x, s) {
      st.busy = x.id || x.key; st.msg = ''; st.bad = false; st.what = 'dsp.fail.move';
      try {
        const r = await api.workOp({ id: props.id, op: 'move', task: x.id || x.key, step: props.id === 'local' ? flow.value.id + '/' + s.folder : s.folder });
        if (!r.ok) { st.msg = t('pw.err.' + (r.error || 'server')); st.bad = true; }
        else if (!r.here) st.msg = t('pw.waits', { title: x.title, step: s.name });
        await load();
      } catch { st.msg = t('pw.err.server'); st.bad = true; }
      st.busy = '';
    }
    // a change that failed: try again or throw it away (1.19)
    // F step 3: the changes that wait, written into the repo as one commit (direct or as a pull request)
    const repoWrite = computed(() => (st.source === 'repo' && st.board && st.board.fromRepo && st.board.fromRepo.write !== 'off' ? st.board.fromRepo.write : ''));
    const toWrite = computed(() => (repoWrite.value ? st.board.ops.filter(o => o.state === 'waiting').length : 0));
    const WRITE_ERR = ['write-off', 'moved', 'push-failed', 'pr-failed', 'pr-unsupported', 'not-read', 'not-in-team', 'url', 'unreachable'];
    async function writeRepo() {
      st.busy = 'write'; st.msg = ''; st.bad = false; st.link = ''; st.what = 'pw.write.what';
      const r = await api.platformRepoCommit(props.id, st.wmsg).catch(() => ({ ok: false, error: 'unreachable' }));
      if (!r.ok) { st.msg = t('pw.write.err.' + (WRITE_ERR.includes(r.error) ? r.error : 'other')) + (r.detail ? ' (' + r.detail + ')' : ''); st.bad = true; }
      else if (r.mode === 'pr') { st.msg = t('pw.write.prDone'); st.link = r.url || ''; st.wmsg = ''; }
      else if (r.mode === 'direct') { st.msg = t('pw.write.done', { branch: r.branch, commit: String(r.commit).slice(0, 7) }); st.wmsg = ''; }
      else st.msg = t('pw.write.nothing');
      await load();
      st.busy = '';
    }
    async function again(o, how) {
      st.busy = o.id; st.msg = ''; st.bad = false; st.what = how === 'retry' ? 'dsp.fail.again' : 'dsp.fail.discard';
      const r = await api.workOpAgain({ id: props.id, op: o.id, how }).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('pw.err.' + (r.error || 'server')); st.bad = true; }
      await load();
      st.busy = '';
    }
    function newOpen(under = null) {
      const p = under && under.id ? under : null;
      const ks = p ? kindsBelow(p.kind) : [];
      st.nw = { open: true, title: '', kind: p && ks.length < ((st.board && st.board.kinds) || []).length ? (ks[0] || {}).id || '' : '', flow: st.tab,
        parent: p ? { id: p.id, title: p.title, kind: p.kind } : null, iteration: p ? (p.iteration || '') : (chosenSprint.value ? chosenSprint.value.id : '') };
    }
    const newKinds = computed(() => (st.nw.parent ? kindsBelow(st.nw.parent.kind) : ((st.board && st.board.kinds) || [])));
    // a change of parent, sprint or links (op set), a sub-task (op new with parent), a sprint closed (op sprint):
    // like a move, it waits for a workbench of the team — on this project's own board it runs here at once
    async function change(body, what) {
      st.msg = ''; st.bad = false; st.what = what; st.busy = body.task || body.iteration || 'x';
      const r = await api.workOp({ id: props.id, ...body }).catch(() => ({ ok: false }));
      st.busy = '';
      if (!r.ok) { st.msg = t('pw.err.' + (r.error || 'server')) + (r.detail ? ' ' + r.detail : ''); st.bad = true; return false; }
      st.msg = r.here ? t('hier.op.here') : t('hier.op.waits');
      st.pick = '';
      await load();
      if (st.open) st.open = byId.value.get(st.open.id) || st.open;
      return true;
    }
    const setHier = (x, values) => change({ op: 'set', task: x.id, ...values }, 'hier.fail.set');
    const addSub = (x, { title, kind }) => change({ op: 'new', title, kind, flow: x.flow, parent: x.id, iteration: x.iteration || '' }, 'dsp.fail.new');
    const closeSprint = to => change({ op: 'sprint', iteration: chosenSprint.value.id, to }, 'hier.fail.sprint');
    const linkIds = x => (x.links || []);
    async function newSave() {
      const n = st.nw;
      if (!n.title.trim()) return;
      st.msg = ''; st.bad = false; st.what = 'dsp.fail.new';
      const r = await api.workOp({ id: props.id, op: 'new', title: n.title.trim(), kind: n.kind, flow: n.flow, ...(n.parent ? { parent: n.parent.id } : {}), ...(n.iteration ? { iteration: n.iteration } : {}) }).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('pw.err.' + (r.error || 'server')); st.bad = true; return; }
      st.nw.open = false;
      st.msg = r.here ? t('pw.new.here', { id: r.result || '' }) : t('pw.new.waits', { title: n.title.trim() });
      await load();
    }
    const callAbout = x => { st.open = null; enter({ project: props.id, name: props.name, task: x.id || '' }); };
    const joinCall = c => enter({ project: props.id, name: props.name, id: c.id });
    // who may be the parent of x: not itself, nothing below it, a type that takes x's type
    const below = id => { const out = []; const todo = [...(kidsMap.value.get(id) || [])]; while (todo.length) { const c = todo.shift(); if (!out.includes(c.id)) { out.push(c.id); todo.push(...(kidsMap.value.get(c.id) || [])); } } return out; };
    const parentChoices = x => { const no = new Set([x.id, ...below(x.id)]); const ks = (st.board && st.board.kinds) || []; return all.value.filter(y => y.id && !no.has(y.id) && (() => { const k = ks.find(z => z.id === y.kind); return !k || !(k.contains || []).length || k.contains.includes(x.kind || 'standard'); })()); };
    const backLinks = x => all.value.filter(y => y.id !== x.id && (y.links || []).includes(x.id));
    return { inFlowAll, releases, current, iterCount, sprints, hasTree, cardUp, cardKids, kidsMap, kidRow, chain, kindsBelow, chosenSprint, sprintTasks, sprintTargets, sprintName, newKinds, setHier, addSub, closeSprint, linkIds, parentChoices, backLinks, all, byId, taskPrefs, setSub,
      repoWrite, toWrite, writeRepo, t, st, idOf, flow, cards, kindName, fields, moving, stepName, newIn, failedOps, callAt, initials, when, mayChange, move, again, newOpen, newSave, callAbout, joinCall, call };
  },
  template: `
  <div class="pw">
    <StateLine v-if="st.loading" loading />
    <PlatformError v-else-if="st.error" :what="t('dsp.load.board')" :text="t('pw.err.' + st.error)" :todo="t('pw.board.why')" />
    <template v-else-if="st.board">
      <div class="pw-src">
        <span v-if="st.source === 'local'"><span class="pw-dot"></span>{{ t('pw.src.local') }}</span>
        <span v-else-if="st.source === 'repo' && st.board.fromRepo"><span class="pw-dot"></span>{{ t('pw.src.copy', { branch: st.board.fromRepo.branch, commit: String(st.board.fromRepo.commit).slice(0, 7), when: when(st.board.fromRepo.at) }) }}</span>
        <span v-else-if="st.board.reportedBy"><span class="pw-dot"></span>{{ t('pw.src.repo', { name: st.board.reportedBy.name, when: when(st.board.at) }) }}</span>
        <span v-else>{{ t('pw.src.none') }}</span>
        <span v-if="st.source === 'mock'">{{ t('pw.src.mock') }}</span>
        <span v-else-if="!mayChange">{{ t('pw.src.read') }}</span>
      </div>
      <div class="tv-bar">
        <div class="vtabs" role="tablist">
          <button v-for="f in st.board.flows" :key="f.id" class="vt" type="button" role="tab" :aria-selected="String(st.tab === f.id)" @click="st.tab = f.id">{{ f.name }}</button>
        </div>
        <span v-if="mayChange" class="tv-acts"><button class="btn primary" type="button" :aria-expanded="String(st.nw.open)" @click="st.nw.open ? (st.nw.open = false) : newOpen()">+ {{ t('tasks.new') }}</button></span>
      </div>
      <form v-if="st.nw.open" class="tnew" @submit.prevent="newSave">
        <label class="tnew-t">{{ t('tasks.col.title') }}<input v-model="st.nw.title" class="inp" :placeholder="t('tasks.new.ph')" autocomplete="off" v-focus></label>
        <label>{{ t('tasks.col.kind') }}<select v-model="st.nw.kind" class="inp"><option v-if="!st.nw.parent || newKinds.length === st.board.kinds.length" value="">{{ t('tasks.new.noKind') }}</option><option v-for="k in newKinds" :key="k.id" :value="k.id">{{ k.name }}</option></select></label>
        <label v-if="st.board.flows.length > 1">{{ t('tasks.col.flow') }}<select v-model="st.nw.flow" class="inp"><option v-for="f in st.board.flows" :key="f.id" :value="f.id">{{ f.name }}</option></select></label>
        <div class="hi-nf">{{ t('hier.up') }}
          <span v-if="st.nw.parent" class="hi-chosen"><span class="uid">{{ st.nw.parent.id }}</span> {{ st.nw.parent.title }}<button type="button" class="link hi-x" :aria-label="t('hier.remove')" @click="st.nw.parent = null">×</button></span>
          <TaskPick v-else :tasks="all" :kind-name="kindName" :placeholder="t('hier.new.parent.ph')" @pick="x => (st.nw.parent = { id: x.id, title: x.title, kind: x.kind }, st.nw.kind = newKinds.some(k => k.id === st.nw.kind) ? st.nw.kind : (newKinds[0] || {}).id || '')" />
        </div>
        <label v-if="sprints.length">{{ t('hier.iteration') }}<select v-model="st.nw.iteration" class="inp"><option value="">{{ t('hier.iter.none') }}</option><option v-for="s in sprints" :key="s.id" :value="s.id">{{ s.name }}</option></select></label>
        <span class="tnew-b dsp-acts"><button class="btn" type="button" @click="st.nw.open = false">{{ t('ds.cancel') }}</button><button class="btn primary" type="submit" :disabled="!st.nw.title.trim()">{{ t('tasks.new.go') }}</button></span>
        <small v-if="id !== 'local'" class="hintline tnew-h">{{ t('pw.new.how') }}</small>
      </form>
      <form v-if="repoWrite && toWrite && mayChange" class="pw-write" data-trinity="board.write" @submit.prevent="writeRepo">
        <b>{{ t('pw.write.n', { n: toWrite }) }}</b>
        <input v-model="st.wmsg" class="inp" maxlength="2000" :placeholder="t('pw.write.ph')" :aria-label="t('pw.write.ph')">
        <button class="btn primary" type="submit" :disabled="st.busy === 'write'">{{ t(repoWrite === 'pr' ? 'pw.write.pr' : 'pw.write.direct', { branch: st.board.fromRepo.branch }) }}</button>
      </form>
      <p v-if="st.source === 'repo' && st.board.fromRepo && (st.board.fromRepo.prs || []).length" class="hintline pw-prs">{{ t('pw.write.open') }} <a :href="st.board.fromRepo.prs[0].url" target="_blank" rel="noopener">{{ st.board.fromRepo.prs[0].branch }}</a> · {{ when(st.board.fromRepo.prs[0].at) }}</p>
      <PlatformError v-if="st.msg && st.bad" :what="t(st.what)" :text="st.msg" />
      <p v-else-if="st.msg && st.link" class="share-msg" role="status">{{ st.msg }} <a :href="st.link" target="_blank" rel="noopener">{{ st.link }}</a></p>
      <p v-else-if="st.msg" class="share-msg" role="status">{{ st.msg }}</p>
      <div v-for="o in failedOps" :key="o.id" class="dsp-failed">
        <PlatformError :what="t('dsp.task.failed', { what: o.title || o.task, who: o.runBy ? o.runBy.name : '–' })" :text="o.error || ''" todo="-" />
        <span v-if="mayChange" class="dsp-under"><button type="button" class="btn sm" :disabled="st.busy === o.id" @click="again(o, 'retry')">{{ t('pw.again') }}</button><button type="button" class="link" :disabled="st.busy === o.id" @click="again(o, 'discard')">{{ t('pw.discard') }}</button></span>
      </div>
      <div v-if="!st.board.flows.length" class="nob"><b>{{ t('pw.noflow') }}</b></div>
      <!-- Iteration and „In der Karte / Als Karten“ (contract 1.32) -->
      <div v-if="releases.length || hasTree" class="tv-filters">
        <IterationPick v-if="releases.length" :releases="releases" :current="current" :value="st.iter" :count="iterCount" @pick="v => (st.iter = v)" />
        <span v-if="hasTree" class="hi-seg"><span class="hi-seglab">{{ t('hier.kids') }}</span><span class="seg" role="radiogroup" :aria-label="t('hier.kids')"><button type="button" role="radio" :aria-checked="String(taskPrefs.sub === 'in')" @click="setSub('in')">{{ t('hier.sub.in') }}</button><button type="button" role="radio" :aria-checked="String(taskPrefs.sub === 'cards')" @click="setSub('cards')">{{ t('hier.sub.cards') }}</button></span></span>
      </div>
      <SprintClose v-if="chosenSprint" :key="chosenSprint.id" :sprint="chosenSprint" :tasks="sprintTasks" :targets="sprintTargets" :kind-name="kindName" :can-close="mayChange" :busy="!!st.busy" @close="closeSprint" />

      <div v-if="st.open" class="pw-open hi-open" role="dialog" :aria-label="st.open.title">
        <nav v-if="chain(st.open).length" class="hi-crumb" :aria-label="t('hier.up')"><template v-for="p in chain(st.open)" :key="p.id"><button type="button" class="link" @click="st.open = p; st.pick = ''"><span class="uid">{{ p.id }}</span> {{ p.title }}</button><i aria-hidden="true">›</i></template><span>{{ st.open.kind ? kindName(st.open) : '' }}</span></nav>
        <span class="k"><span class="uid">{{ st.open.id }}</span><span v-if="st.open.kind">{{ kindName(st.open) }}</span><span>{{ stepName(st.open.step) }}</span></span>
        <b>{{ st.open.title }}</b>
        <small v-if="st.open.owner">{{ t('pw.owner', { name: st.open.owner }) }}</small>
        <dl v-if="st.open.id" class="hi-props">
          <dt>{{ t('hier.iteration') }}</dt>
          <dd><select v-if="mayChange && sprints.length" class="inp" :value="st.open.iteration || ''" :disabled="!!st.busy" @change="setHier(st.open, { iteration: $event.target.value })"><option value="">{{ t('hier.iter.none') }}</option><option v-for="s in sprints" :key="s.id" :value="s.id">{{ s.name }}{{ s.release ? ' · ' + s.release : '' }}</option></select>
            <span v-else>{{ st.open.iteration ? sprintName(st.open.iteration) : '–' }}</span></dd>
          <dt>{{ t('hier.up') }}</dt>
          <dd><template v-if="cardUp(st.open)"><button type="button" class="link" @click="st.open = byId.get(st.open.parent)"><span class="uid">{{ st.open.parent }}</span> {{ cardUp(st.open).title }}</button></template><span v-else>–</span>
            <span v-if="mayChange" class="hi-acts"><button type="button" class="link" @click="st.pick = st.pick === 'parent' ? '' : 'parent'">{{ t('hier.change') }}</button><button v-if="st.open.parent" type="button" class="link" :disabled="!!st.busy" @click="setHier(st.open, { parent: '' })">{{ t('hier.remove') }}</button></span>
            <TaskPick v-if="st.pick === 'parent'" :tasks="parentChoices(st.open)" :kind-name="kindName" @pick="x => setHier(st.open, { parent: x.id })" /></dd>
          <dt>{{ t('hier.links') }}</dt>
          <dd><span v-for="l in linkIds(st.open)" :key="l" class="hi-lnk"><button type="button" class="link" :disabled="!byId.get(l)" @click="st.open = byId.get(l)"><span class="uid">{{ l }}</span> {{ (byId.get(l) || {}).title || t('hier.gone') }}</button><button v-if="mayChange" type="button" class="link hi-x" :aria-label="t('hier.remove')" @click="setHier(st.open, { links: linkIds(st.open).filter(y => y !== l).join(', ') })">×</button></span>
            <span v-for="b in backLinks(st.open)" :key="'b' + b.id" class="hi-lnk"><button type="button" class="link" @click="st.open = b"><span class="uid">{{ b.id }}</span> {{ b.title }}</button><small class="hintline">{{ t('hier.back') }}</small></span>
            <button v-if="mayChange" type="button" class="link" @click="st.pick = st.pick === 'link' ? '' : 'link'">+ {{ t('hier.link.add') }}</button>
            <TaskPick v-if="st.pick === 'link'" :tasks="all" :exclude="[st.open.id, ...linkIds(st.open)]" :kind-name="kindName" @pick="x => setHier(st.open, { links: [...linkIds(st.open), x.id].join(', ') })" /></dd>
        </dl>
        <SubTasks v-if="st.open.id && ((kidsMap.get(st.open.id) || []).length || mayChange)" :key="'k' + st.open.id" :kids="(kidsMap.get(st.open.id) || []).map(kidRow)" :kinds="kindsBelow(st.open.kind)" :kind-name="kindName" :can-add="mayChange" :busy="!!st.busy"
          :hint="id === 'local' ? t('hier.kids.hint', { id: st.open.id }) : t('hier.kids.waits', { id: st.open.id })" @open="k => (st.open = byId.get(k) || st.open)" @add="v => addSub(st.open, v)" />
        <span class="pw-open-b">
          <button v-if="callAt(st.open)" type="button" class="btn primary sm" @click="joinCall(callAt(st.open))">{{ t('pw.call.join') }}</button>
          <button v-else-if="mayChange && st.open.id && !call.open" type="button" class="btn sm" @click="callAbout(st.open)">{{ t('pw.call.about') }}</button>
          <button type="button" class="link" @click="st.open = null">{{ t('pw.close') }}</button>
        </span>
      </div>

      <TaskBoard v-if="flow" :flow="flow" :cards="cards" :all-cards="st.iter ? inFlowAll : null" :fields="fields" :kind-name="kindName" :movable="mayChange" :busy="st.busy"
        :up="hasTree ? cardUp : null" :kids="hasTree ? cardKids : null"
        @open="x => (st.open = x, st.pick = '')" @move="move" @open-id="k => (st.open = byId.get(k) || st.open)" @sub="newOpen">
        <template #card="{ x }">
          <span v-if="x.owner || callAt(x)" class="tcard-f">
            <span v-if="x.owner" class="pw-who"><Avatar :name="x.owner" :id="idOf(x.owner)" :size="20" />{{ x.owner }}</span>
            <span v-if="callAt(x)" class="pw-incall"><i></i>{{ t('pw.incall') }}</span>
          </span>
          <span v-if="moving(x)" class="pw-wait">{{ t('pw.moving', { step: stepName(moving(x).step) }) }}</span>
        </template>
        <template #after="{ step }">
          <div v-for="o in newIn(step)" :key="o.id" class="tcard pw-ghost">
            <span class="kind"><span class="uid">{{ t('pw.new.tag') }}</span><span v-if="o.kind">{{ kindName(o) }}</span></span>
            <span class="ttl">{{ o.title }}</span>
            <span class="pw-wait">{{ t(o.state === 'running' ? 'pw.running' : 'pw.waiting', { name: o.by.name }) }}</span>
          </div>
        </template>
      </TaskBoard>
    </template>
  </div>`,
};
