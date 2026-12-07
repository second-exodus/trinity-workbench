import { computed, onMounted, reactive, ref } from 'vue';
import { t } from '../core/i18n.js';
import { openSettings, app, show } from '../core/store.js';
import { tools, loadTools, visibleTools, showConsole, narrow as narrowView } from '../core/tools.js';
import { api } from '../core/api.js';
import { onLive, onShow } from '../core/live.js';
import { tasks, activeFlows, loadTasks, openTask, closeTask, moveTask, setField, setWidth, sentence, mdToHtml, effectiveFilter, treeOf, setSub, setTree, withOthers } from '../core/tasks.js';
import BoardOthers from './BoardOthers.js';
import SubTasks from './SubTasks.js';
import TaskPick from './TaskPick.js';
import SprintClose from './SprintClose.js';
import TaskField from './TaskField.js';
import WorkspaceRun from './WorkspaceRun.js';
import TaskBoard from './TaskBoard.js';
import TaskResults from './TaskResults.js';
import TaskFilter from './TaskFilter.js';
import { match as filterMatch, active as filterActive, sortTasks } from '../core/task-filter.js';
import PageHead from './PageHead.js';
import BackLink from './BackLink.js';
import StateLine from './StateLine.js';
import SegButton from './SegButton.js';
import DeleteAsk from './DeleteAsk.js';
import ConfirmRow from './ConfirmRow.js';
import { useDelete, runDelete } from '../core/delete.js';
import PuzzleIconField from './PuzzleIconField.js';
import TaskChecklists from './TaskChecklists.js';

/**
 * Aufgaben: one tab per active flow in front (its board), the list with every task last.
 * Cards can be dragged into another step (that is a task move: folder + commit on the server);
 * the grip between columns makes them wider or narrower — only for this person.
 * A task opens in place with "Detail" and "Roh".
 */

export default {
  components: { TaskChecklists, BoardOthers, PuzzleIconField, TaskField, WorkspaceRun, TaskBoard, TaskResults, TaskFilter, PageHead, BackLink, StateLine, SegButton, DeleteAsk, ConfirmRow, SubTasks, TaskPick, SprintClose },
  setup() {
    // Fresh data every time the tab opens (settings may have changed the flows);
    // the first active flow's board comes first, the list is the fallback.
    let picked = false;   // a tab clicked while loading wins over the default
    const pick = id => { picked = true; tasks.tab = id; };
    // asked from elsewhere (Übersicht › Graph, trinity_show): straight on that task
    onShow('tasks', id => openTask(id));
    // ── Archiv und Löschen (engine/lib/task-archive.js) ──
    const arch = reactive({ list: [], open: null, msg: '', ask: '', busy: false, err: '' });
    async function loadArchive() {
      try { arch.list = (await api.tasksArchived()).tasks || []; } catch { arch.list = []; }
      if (!arch.list.length && tasks.tab === 'archiv') tasks.tab = activeFlows()[0]?.id || 'list';
    }
    onLive(loadArchive);
    const del = useDelete();
    const openId = () => tasks.openData.task.id;
    const delText = computed(() => (tasks.openData ? t('del.task.ask', { name: tasks.openData.task.id + ' ' + tasks.openData.task.title }) : ''));
    async function afterGone(msg) { closeTask(); await loadTasks(); await loadArchive(); arch.msg = msg; }
    function askTask() { del.error = ''; del.open = true; }
    const archiveTask = () => runDelete(del, () => api.taskArchive(openId()), () => afterGone(t('del.task.archived', { id: openId() })));
    const deleteTask = () => runDelete(del, () => api.taskRemove(openId()), () => afterGone(t('del.done', { name: openId() })));
    // into another repo of the company (place.yaml siblings found on this computer): the copy there first, then gone here
    const mvRepo = ref('');
    const repos = computed(() => tasks.data?.repos || []);
    async function moveRepo() {
      const id = openId(), to = mvRepo.value;
      if (!to) return;
      tasks.busy = id; tasks.msg = '';
      try {
        const r = await api.taskMoveRepo(id, to);
        if (!r.ok) { tasks.msg = r.error; return; }
        mvRepo.value = '';
        await afterGone(t('tasks.repo.done', { id, to: r.to }));
      } catch (e) { tasks.msg = e.message; } finally { tasks.busy = ''; }
    }
    // in the archive: one row, or the task opened to read
    const archPassing = computed(() => (filterOn.value ? arch.list.filter(x => filterMatch(x, tasks.filter, { kinds: tasks.data?.kinds || [], me: tasks.data?.me || '' })) : arch.list));
    async function openArchived(x) { arch.err = ''; try { const r = await api.taskArchived(x.id); arch.open = r; arch.msg = ''; } catch (e) { arch.err = e.message; } }
    async function archDo(go, id, msg) {
      arch.busy = true; arch.err = '';
      try { const r = await go(id); if (r && r.ok === false) throw new Error(r.error || ''); arch.open = null; arch.ask = ''; await loadTasks(); await loadArchive(); arch.msg = t(msg, { id, name: id }); }
      catch (e) { arch.err = e.message || t('del.err.todo'); } finally { arch.busy = false; }
    }
    const restore = id => archDo(api.taskRestore, id, 'del.task.restored');
    const removeArchived = id => archDo(api.taskRemove, id, 'del.done');
    onMounted(async () => {
      loadArchive();
      await loadTasks();
      if (!picked) tasks.tab = activeFlows()[0]?.id || 'list';
      // Sources set to "beim Öffnen" fetch now; new tasks show up after a reload.
      api.sourcesDue('open').then(r => { if ((r.results || []).some(x => (x.created || []).length || (x.done || []).length)) loadTasks(); }).catch(() => {});
    });
    // Live: a task moved or changed on disk; an open task stays open with its new content.
    onLive(async () => {
      await loadTasks();
      if (tasks.open) { try { const r = await api.task(tasks.open); if (r.ok) tasks.openData = r; } catch { /* next change */ } }
      // a phase changed elsewhere (the AI, a check): the line beside „Weiter“ would be old
      if (!ph.value.busy) ph.value = { busy: '', msg: '', bad: false };
    });
    const onlyOpen = ref(false);
    const copied = ref('');
    const flow = computed(() => activeFlows().find(f => f.id === tasks.tab) || null);
    // with what others changed and Git has not brought here yet: the board looks the same for everyone
    const all = computed(() => withOthers(tasks.data?.tasks || [], tasks.data?.others, tasks.data?.flows || []));
    const lastStep = computed(() => Object.fromEntries((tasks.data?.flows || []).map(f => [f.id, f.steps[f.steps.length - 1]?.folder])));
    const isDone = x => (x.legacy ? x.step === 'done' : x.flow && lastStep.value[x.flow] === x.step);

    // the filter over board and list (TaskFilter, kept per person): the tasks that pass
    const filterOn = computed(() => filterActive(tasks.filter));
    const filtered = computed(() => (filterOn.value ? all.value.filter(x => filterMatch(x, effectiveFilter(tasks.filter), { kinds: tasks.data?.kinds || [], me: tasks.data?.me || '' })) : all.value));
    // Sortieren (TaskFilter, kept per person): the order inside every column and in the list
    const passing = computed(() => sortTasks(filtered.value, tasks.sort, { kinds: tasks.data?.kinds || [] }));
    // the cards of the open flow; the board itself is TaskBoard (the same on a project of trinity-internal)
    const inFlowAll = computed(() => (flow.value ? all.value.filter(x => x.flow === flow.value.id) : []));
    const inFlowAny = computed(() => (flow.value ? passing.value.filter(x => x.flow === flow.value.id) : []));

    // ── Unteraufgaben und Iterationen (engine/lib/hierarchy.js; design aufgaben-hierarchie.html) ──
    const tree = computed(() => treeOf(all.value));
    const hasTree = computed(() => all.value.some(x => (x.fields || {}).parent));
    // „In der Karte“: a task whose parent is a card of this board lies inside that card, not as its own card
    const inFlow = computed(() => {
      if (tasks.sub === 'cards' || !hasTree.value) return inFlowAny.value;
      const here = new Set(inFlowAny.value.map(x => x.id).filter(Boolean));
      return inFlowAny.value.filter(x => !here.has(tree.value.up(x)));
    });
    const kidRow = x => ({ id: x.id, title: x.title, kind: x.kind, step: x.stepName, done: tree.value.isDone(x) });
    const cardUp = x => { const p = tree.value.parentOf(x); return p ? { id: p.id, title: p.title } : null; };
    const cardKids = x => (tasks.sub === 'cards' ? [] : tree.value.childrenOf(x).map(kidRow));
    // the types that may go below a task of this type (TYPE.md contains:); none named = any
    const kindsBelow = kindId => { const k = kindOf(kindId); const all = tasks.data?.kinds || []; return k && (k.contains || []).length ? all.filter(y => k.contains.includes(y.id)) : all; };
    const sprints = computed(() => (tasks.data?.iterations?.releases || []).flatMap(r => r.sprints.map(s => ({ ...s, release: r.name }))));
    const sprintName = id => (sprints.value.find(s => s.id === id) || {}).name || id;
    // the sprint the filter shows: its line with „Sprint abschließen“ over the board
    const chosenSprint = computed(() => { const id = effectiveFilter(tasks.filter).iteration; return sprints.value.find(s => s.id === id) || null; });
    const sprintTasks = computed(() => (chosenSprint.value ? all.value.filter(x => (x.fields || {}).iteration === chosenSprint.value.id).map(kidRow) : []));
    const sprintTargets = computed(() => { const i = sprints.value.findIndex(s => s.id === chosenSprint.value?.id); return sprints.value.filter((s, j) => j > i && !s.closed); });
    const sp = ref({ busy: false, msg: '', bad: false });
    async function closeSprint(to) {
      sp.value = { busy: true, msg: '', bad: false };
      try {
        const r = await api.sprintClose(chosenSprint.value.id, to);
        if (!r.ok) { sp.value = { busy: false, msg: r.error, bad: true }; return; }
        sp.value = { busy: false, msg: t('hier.sprint.moved', { n: r.moved, to: to ? sprintName(to) : t('hier.iter.none') }), bad: false };
        await loadTasks();
      } catch (e) { sp.value = { busy: false, msg: e.message, bad: true }; }
    }

    const list = computed(() => passing.value.filter(x => !onlyOpen.value || !isDone(x)));
    // the list as a tree: depth first among the tasks that pass, a task whose parent passes too lies under it
    const folded = ref({});
    const treeRows = computed(() => {
      if (!tasks.tree || !hasTree.value) return list.value.map(x => ({ x, depth: 0 }));
      const ids = new Set(list.value.map(x => x.id).filter(Boolean));
      const seen = new Set(), out = [];
      // folded: what lies below is not shown, and not shown again as a root either
      const hide = x => { for (const c of tree.value.childrenOf(x)) if (ids.has(c.id) && !seen.has(c.key)) { seen.add(c.key); hide(c); } };
      const walk = (x, depth) => {
        if (seen.has(x.key)) return;
        seen.add(x.key); out.push({ x, depth });
        if (folded.value[x.key]) return hide(x);
        for (const c of tree.value.childrenOf(x)) if (ids.has(c.id)) walk(c, depth + 1);
      };
      for (const x of list.value) if (!ids.has(tree.value.up(x))) walk(x, 0);
      for (const x of list.value) if (!seen.has(x.key)) walk(x, 0);   // only reachable through a loop
      return out;
    });
    const listKids = x => tree.value.childrenOf(x).filter(c => list.value.includes(c)).length;
    // Umhängen per Ziehen (design aufgaben-hierarchie.html, scene „Liste als Baum“): a row onto another row puts it
    // below that one, onto „Ganz oben“ takes its parent away; the type rule (contains:) and loops are refused here and
    // again on the server
    const drag = ref({ id: '', over: '' });
    const descendantsOf = id => { const out = []; const todo = [...(tree.value.kids.get(id) || [])]; while (todo.length) { const c = todo.shift(); if (!out.includes(c.id)) { out.push(c.id); todo.push(...(tree.value.kids.get(c.id) || [])); } } return out; };
    function mayDrop(target) {
      const d = tree.value.byId.get(drag.value.id);
      if (!d) return false;
      if (!target) return !!tree.value.up(d);
      if (!target.id || target.id === d.id || tree.value.up(d) === target.id || descendantsOf(d.id).includes(target.id)) return false;
      const k = kindOf(target.kind);
      return !k || !(k.contains || []).length || k.contains.includes(d.kind || 'standard');
    }
    function dropOn(target) {
      const id = drag.value.id;
      const ok = mayDrop(target);
      drag.value = { id: '', over: '' };
      if (ok) setOne(id, 'parent', target ? target.id : '');
    }
    const flowLabel = x => (x.legacy ? t('tasks.legacy') : x.flow ? x.flowName + (x.flowOn ? '' : ' (' + t('tasks.off') + ')') : '–');
    const pickedIds = computed(() => all.value.filter(x => tasks.picked[x.key]).map(x => x.id || x.key));
    const allPicked = computed(() => list.value.length > 0 && list.value.every(x => tasks.picked[x.key]));
    function toggleAll() { const v = !allPicked.value; for (const x of list.value) tasks.picked[x.key] = v; }
    async function give() {
      const s = sentence(pickedIds.value, t);
      try { await navigator.clipboard.writeText(s); copied.value = t('tasks.copied'); }
      catch { copied.value = t('copy.fail'); }
      setTimeout(() => { copied.value = ''; }, 1800);
    }
    // a move started the type's workflow: the job waits for the next session, or goes now by copying it
    const auftragCopied = ref('');
    async function copyAuftrag() {
      try { await navigator.clipboard.writeText(tasks.auftrag.text); auftragCopied.value = t('tasks.copied'); }
      catch { auftragCopied.value = t('copy.fail'); }
      setTimeout(() => { auftragCopied.value = ''; }, 1800);
    }

    // The kind decides which fields show on the card, each by its type: a tick, a choice as a chip, a short date.
    const kindOf = id => (tasks.data?.kinds || []).find(y => y.id === id) || null;
    const shortDate = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? `${m[3]}.${m[2]}.` : v; };
    const cardFields = x => {
      const k = kindOf(x.kind);
      if (!k) return [];
      return k.card.map(c => {
        // „Phase“ on the card (Einstellungen › Aufgaben › Typ): the title of the phase the task is in
        if (c === 'phase') {
          const want = String((x.fields || {}).phase || '').toLowerCase();
          const p = want === 'fertig' ? null : (k.parts || []).find(y => y.toLowerCase() === want) || (k.parts || [])[0];
          return { id: t('tph.card'), type: 'text', v: p ? (['brainstorm', 'plan', 'tasks'].includes(p) ? t('tf.part.' + p) : p) : t('tph.card.done') };
        }
        const f = k.fields.find(y => y.id === c) || { id: c };
        const v = (x.fields || {})[c] || '';
        if (f.type === 'check') return /^(true|1|yes|ja)$/i.test(v) ? { id: c, type: 'check', on: true } : null;
        return v ? { id: c, type: f.type || 'text', v: f.type === 'date' ? shortDate(v) : v } : null;
      }).filter(Boolean);
    };
    const kindName = x => ((tasks.data?.kinds || []).find(y => y.id === x.kind) || {}).name || x.kind;
    // The old planned/doing/done and tasks without a flow (made while none was on): offer to move them into a flow,
    // with a preview first (flows.planMigration; without any flow it sets up Kanban)
    const legacyCount = computed(() => all.value.filter(x => x.legacy).length);
    const looseCount = computed(() => all.value.filter(x => !x.legacy && !x.flow && x.id).length);
    const mig = ref({ open: false, plan: null, busy: false, msg: '' });
    async function showMigration() { mig.value = { open: true, plan: null, busy: false, msg: '' }; try { const r = await api.migratePlan(); mig.value.plan = r.ok ? r.plan : null; if (!r.ok) mig.value.msg = r.error; } catch (e) { mig.value.msg = e.message; } }
    async function runMigration() {
      mig.value.busy = true;
      try { const r = await api.migrate(); if (!r.ok) { mig.value.msg = r.error; return; } mig.value = { open: false, plan: null, busy: false, msg: t('tasks.mig.done', { n: r.moved, flow: r.flow.name }) }; await loadTasks(); tasks.tab = activeFlows()[0]?.id || 'list'; }
      catch (e) { mig.value.msg = e.message; } finally { mig.value.busy = false; }
    }
    // a new task: title, type, flow → first step of the flow, "status:" in its text, one commit
    const nw = ref({ open: false, title: '', kind: '', flow: '', parent: null, iteration: '', busy: false, msg: '', bad: false });
    // the sprint the board shows is the new task's sprint at first; under a card: its parent, sprint and allowed type
    const filterSprint = () => (chosenSprint.value ? chosenSprint.value.id : '');
    function newOpen(under = null) {
      const p = under && under.id ? under : null;
      const kinds = p ? kindsBelow(p.kind) : [];
      nw.value = { open: true, title: '', kind: p && kinds.length && kinds.length < (tasks.data?.kinds || []).length ? kinds[0].id : '', flow: flow.value ? flow.value.id : (tasks.data?.defaultFlow || ''),
        parent: p ? { id: p.id, title: p.title, kind: p.kind } : null, iteration: p ? ((p.fields || {}).iteration || filterSprint()) : filterSprint(), busy: false, msg: '', bad: false };
      if (p) window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    // ids that cannot be the parent of a new task of this type
    const newKinds = computed(() => (nw.value.parent ? kindsBelow(nw.value.parent.kind) : (tasks.data?.kinds || [])));
    async function newSave() {
      const n = nw.value;
      if (!n.title.trim()) { n.msg = t('tasks.new.noTitle'); n.bad = true; return; }
      n.busy = true; n.msg = '';
      try {
        const r = await api.taskNew(n.title.trim(), n.kind, n.flow, { parent: n.parent ? n.parent.id : '', iteration: n.iteration || '' });
        if (!r.ok) { n.msg = r.error; n.bad = true; return; }
        await loadTasks();
        if (r.task.flow && activeFlows().some(f => f.id === r.task.flow)) tasks.tab = r.task.flow;
        nw.value = { open: false, title: '', kind: '', flow: '', parent: null, iteration: '', busy: false, bad: false, msg: t('tasks.new.done', { id: r.task.id, step: r.task.stepName || '–' }) };
        setTimeout(() => { if (!nw.value.open) nw.value.msg = ''; }, 4000);
      } catch (e) { n.msg = e.message; n.bad = true; } finally { n.busy = false; }
    }
    // Weiterlaufen lassen: the task keeps working on GitHub (WorkspaceRun.js)
    const wsOpen = ref(false);
    const openFlow = computed(() => (tasks.data?.flows || []).find(f => f.id === tasks.openData?.task.flow) || null);
    const front = computed(() => {
      const f = tasks.openData?.files?.[0];
      const m = f && /^---\r?\n([\s\S]*?)\r?\n---/.exec(f.text);
      if (!m) return [];
      // a value in quotes (flows.headValue: one with „: “) shows as its text
      const unq = v => { const x = String(v).trim(); if (x.length > 1 && x[0] === '"' && x.endsWith('"')) { try { return JSON.parse(x); } catch { return x.slice(1, -1); } } return x.length > 1 && x[0] === "'" && x.endsWith("'") ? x.slice(1, -1).replace(/''/g, "'") : x; };
      return m[1].split(/\r?\n/).map(l => /^([\w-]+):\s*(.*)$/.exec(l)).filter(Boolean).map(x => [x[1], unq(x[2])]);
    });
    // the type's fields can be changed right here, in their type; the rest of the head (status, created …) is shown
    const kindFields = computed(() => (kindOf(tasks.openData?.task.kind)?.fields || []));
    const fieldValue = id => ((front.value.find(([k]) => k === id) || [])[1] || '').replace(/^["']|["']$/g, '');
    // Phasen (engine/lib/phases.js): the sections of the type, in order; the task says in its head where it stands
    const PHASE_KEYS = /^(phase|pruefung-[\w-]+)$/;
    const HIER_KEYS = ['parent', 'iteration', 'links'];
    const fields = computed(() => front.value.filter(([k]) => !kindFields.value.some(f => f.id === k) && !PHASE_KEYS.test(k) && !HIER_KEYS.includes(k) && k !== 'checklist'));
    // a task made from a point of a Checklist (field checklist: <list id> › <point>): shown under Verweise, a click opens the list
    const checkRef = computed(() => { const v = (front.value.find(([k]) => k === 'checklist') || [])[1]; if (!v) return null; const m = /^([a-z0-9-]+)\s*›\s*(.*)$/.exec(String(v)); return m ? { id: m[1], point: m[2] } : null; });
    function openChecklist(id) { closeTask(); tasks.checklistOpen = id; picked = true; tasks.tab = 'checklists'; }

    // ── the open task in the tree: the chain above, its sub-tasks, parent, sprint and links (engine/lib/hierarchy.js) ──
    const hier = computed(() => tasks.openData?.hierarchy || null);
    const openId2 = () => tasks.openData?.task.id;
    const below = id => { const out = []; const todo = [...(tree.value.kids.get(id) || [])]; while (todo.length) { const c = todo.shift(); if (!out.includes(c.id)) { out.push(c.id); todo.push(...(tree.value.kids.get(c.id) || [])); } } return out; };
    // who may be the parent: not itself, nothing below it, and a type that takes this one (contains:)
    const parentChoices = computed(() => {
      const me = tasks.openData?.task;
      if (!me || !me.id) return [];
      const no = new Set([me.id, ...below(me.id)]);
      const mine = me.kind || 'standard';
      return all.value.filter(x => x.id && !no.has(x.id) && (() => { const k = kindOf(x.kind); return !k || !(k.contains || []).length || k.contains.includes(mine); })());
    });
    const linkIds = computed(() => String(fieldValue('links') || '').split(/[\s,;]+/).filter(Boolean));
    const taskTitle = id => (tree.value.byId.get(id) || {}).title || '';
    const hb = ref({ busy: false, msg: '', bad: false, pick: '' });
    const setParent = x => { hb.value.pick = ''; return setOne(openId2(), 'parent', x ? x.id : ''); };
    const addLink = x => { hb.value.pick = ''; return setOne(openId2(), 'links', [...linkIds.value, x.id].join(', ')); };
    const dropLink = id => setOne(openId2(), 'links', linkIds.value.filter(x => x !== id).join(', '));
    async function addSub({ title, kind }) {
      const me = tasks.openData?.task;
      hb.value = { busy: true, msg: '', bad: false, pick: '' };
      try {
        const r = await api.taskNew(title, kind, me.flow || '', { parent: me.id, iteration: (me.fields || {}).iteration || '' });
        if (!r.ok) { hb.value = { busy: false, msg: r.error, bad: true, pick: '' }; return; }
        await loadTasks();
        const o = await api.task(me.id); if (o.ok) tasks.openData = o;
        hb.value = { busy: false, msg: t('tasks.new.done', { id: r.task.id, step: r.task.stepName || '–' }), bad: false, pick: '' };
      } catch (e) { hb.value = { busy: false, msg: e.message, bad: true, pick: '' }; }
    }
    const slugOf = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const BUILTIN = ['brainstorm', 'plan', 'tasks'];
    const partName = p => (BUILTIN.includes(p) ? t('tf.part.' + p) : p);
    const parseCheck = v => {
      const s = String(v || '').trim();
      if (/^ok\b/i.test(s)) return { state: 'ok', at: s.replace(/^ok\s*/i, '').replace(/^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2}).*$/, (m, mo, d, hm) => `${+d}.${+mo}. ${hm}`) };
      const m = /^offen\b\s*(\d+)?\s*(?:·\s*)?(.*)$/i.exec(s);
      if (m) return { state: 'offen', n: Number(m[1] || 1), text: m[2] };
      if (/^ungeprueft\b/i.test(s)) return { state: 'ungeprueft' };
      return null;
    };
    const phases = computed(() => {
      const k = kindOf(tasks.openData?.task.kind || 'standard') || kindOf('standard');
      if (!k || !(k.parts || []).length) return null;
      const list = k.parts.map(p => ({ id: slugOf(p) || p, part: p, title: partName(p), agent: (k.modes || {})[p] || '' }));
      const want = slugOf(fieldValue('phase'));
      let at = want === 'fertig' ? list.length : list.findIndex(p => p.id === want);
      if (at < 0) at = 0;
      const checks = {};
      for (const p of [...list.map(x => x.id), 'abschluss']) { const c = parseCheck(fieldValue('pruefung-' + p)); if (c) checks[p] = c; }
      const cur = list[at];
      const open = cur && checks[cur.id] && checks[cur.id].state === 'offen' ? checks[cur.id] : null;
      return { list, at, cur, checks, open, waits: !!(open && open.n >= 2), done: at >= list.length, abschluss: k.abschluss || '' };
    });
    // „Weiter“: the phase's Modus checks silently (a minute or two through Trinity's KI connection), then the next one starts
    const ph = ref({ busy: '', msg: '', bad: false });
    async function phaseDo(what) {
      const id = tasks.openData?.task.id;
      if (!id || ph.value.busy) return;
      ph.value = { busy: what, msg: what === 'fertig' && phases.value?.cur?.agent ? t('tph.checking', { agent: phases.value.cur.agent }) : '', bad: false };
      try {
        const r = await api.taskPhase(id, what);
        const msg = r.result === 'weiter' ? (r.phase === 'fertig' ? t('tph.r.last') : t('tph.r.next', { phase: (phases.value?.list.find(p => p.id === r.phase) || {}).title || r.phase }) + (r.checked ? ' ' + t('tph.r.by', { by: r.by }) : ''))
          : r.result === 'offen' ? t('tph.r.open') : r.result === 'wartet' ? t('tph.r.waits') : r.result === 'erfuellt' ? t('tph.r.fulfilled')
          : r.result === 'ungeprueft' ? t('tph.r.noai') : r.ok === false ? (r.error || '') : '';
        ph.value = { busy: '', msg, bad: r.ok === false || r.result === 'offen' || r.result === 'wartet', noai: r.result === 'ungeprueft' };
        const fresh = await api.task(id); if (fresh.ok) tasks.openData = fresh;
      } catch (e) { ph.value = { busy: '', msg: e.message, bad: true }; }
    }
    // the main file in its sections: the current phase's section stands out, the others are quieter
    const docParts = computed(() => {
      const f = tasks.openData?.files?.[0], P = phases.value;
      if (!f || !P) return null;
      const body = f.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
      const chunks = body.split(/^(?=## )/m);
      return chunks.map(c => {
        const h = /^## (.+)$/m.exec(c);
        const i = h ? P.list.findIndex(p => p.id === slugOf(h[1]) || slugOf(p.title) === slugOf(h[1])) : -1;
        return { text: c, cls: i < 0 ? '' : i < P.at ? 'ph-past' : i === P.at ? 'ph-on' : 'ph-next', i };
      });
    });

    // a field writes at once (design standard D.1): a short „Gespeichert“ after it
    const fieldSaved = ref(false);
    let savedTimer = 0;
    async function setOne(id, name, v) {
      const ok = await setField(id, name, v);
      if (ok) { fieldSaved.value = true; clearTimeout(savedTimer); savedTimer = setTimeout(() => { fieldSaved.value = false; }, 2400); }
    }
    // Konsolen-Board: the task in its own console (its Arbeitsstand, the task as the first input), or its running console
    if (!tools.ready) loadTools();
    const canConsole = computed(() => tools.dev && tools.pty && visibleTools().some(x => x.kind === 'shell'));
    const consoleOf = id => Object.keys(tools.cards).find(n => tools.cards[n].task === id && tools.running.includes(n)) || '';
    function toConsole(id) {
      const n = consoleOf(id);
      if (n) { if (!narrowView()) { tools.view = 'board'; tools.max = true; } showConsole(n); } else tools.adding = { task: id };
      app.homeTab = 'ai'; if (app.screen !== 'home') show('home');
    }
    return { checkRef, openChecklist, mvRepo, repos, moveRepo, arch, del, delText, askTask, archiveTask, deleteTask, archPassing, openArchived, restore, removeArchived,
      canConsole, consoleOf, toConsole, tools,
      nw, newOpen, newSave, legacyCount, looseCount, mig, showMigration, runMigration, pick, cardFields, kindName, kindFields, fieldValue, setField, t, tasks, activeFlows, flow, inFlow, list, flowLabel, isDone, pickedIds, allPicked, toggleAll, give, copied, copyAuftrag, auftragCopied,
      onlyOpen, filterOn, inFlowAll, all, openTask, closeTask, moveTask, openFlow, wsOpen, fields, mdToHtml, sentence, openSettings, loadTasks,
      phases, ph, phaseDo, docParts, fieldSaved, setOne,
      hasTree, cardUp, cardKids, kindsBelow, sprints, sprintName, chosenSprint, sprintTasks, sprintTargets, sp, closeSprint, treeRows, folded, listKids, tree, newKinds,
      hier, parentChoices, linkIds, taskTitle, hb, setParent, addLink, dropLink, addSub, setSub, setTree, drag, mayDrop, dropOn,
    };
  },
  template: `
  <div class="tasksv">
    <template v-if="tasks.open">
      <BackLink :name="t('home.nav.tasks')" @back="closeTask" />
      <template v-if="!tasks.openData">
        <p v-if="tasks.msg" class="err" role="alert"><b>{{ tasks.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
        <StateLine v-else loading framed />
      </template>
      <template v-else>
        <nav v-if="hier && hier.parents.length" class="hi-crumb" :aria-label="t('hier.up')">
          <template v-for="p in [...hier.parents].reverse()" :key="p.id"><span v-if="p.repo" class="hi-ext" :title="p.path || null"><span class="uid">{{ p.id }}</span> {{ p.title || (p.away ? t('hier.away') : t('hier.gone')) }}</span><button v-else type="button" class="link" :disabled="p.missing" @click="openTask(p.id)"><span class="uid">{{ p.id }}</span> {{ p.title || t('hier.gone') }}</button><i aria-hidden="true">›</i></template>
          <span>{{ tasks.openData.task.kind ? kindName(tasks.openData.task) : tasks.openData.task.title }}</span>
        </nav>
        <div class="td-head">
          <PuzzleIconField v-if="tasks.mode === 'detail' && tasks.openData.task.id" kind="tasks" :id="tasks.openData.task.id" :name="tasks.openData.task.title" />
          <div class="ag-head">
            <span class="uid">{{ tasks.openData.task.id || '–' }}</span>
            <h3 class="h">{{ tasks.openData.task.title }}</h3>
            <span class="hintline">{{ flowLabel(tasks.openData.task) }}<template v-if="tasks.openData.task.stepName"> › {{ tasks.openData.task.stepName }}</template></span>
          </div>
          <div class="td-tools">
            <label v-if="openFlow && tasks.openData.task.id" class="td-move">{{ t('tasks.status') }}
              <select :value="tasks.openData.task.step" :disabled="tasks.busy === tasks.openData.task.id" @change="moveTask(tasks.openData.task.id, openFlow.id + '/' + $event.target.value)">
                <option v-for="s in openFlow.steps" :key="s.key" :value="s.folder">{{ s.n }}. {{ s.name }}</option>
              </select>
            </label>
            <button v-if="tasks.openData.task.id" class="btn" type="button" :aria-expanded="String(wsOpen)" @click="wsOpen = !wsOpen">{{ t('ws.open') }}</button>
            <button v-if="tasks.openData.task.id && canConsole && !consoleOf(tasks.openData.task.id)" class="btn" type="button" @click="toConsole(tasks.openData.task.id)">{{ t('tb.task.start') }}</button>
            <button v-else-if="tasks.openData.task.id && consoleOf(tasks.openData.task.id)" class="link kb-tlink" type="button" @click="toConsole(tasks.openData.task.id)"><i class="kb-st" :class="'s-' + tools.status[consoleOf(tasks.openData.task.id)]"></i>{{ t('tb.task.show', { st: t('tb.st.' + (tools.status[consoleOf(tasks.openData.task.id)] || 'shell')) }) }}</button>
            <label v-if="tasks.openData.task.id && repos.length" class="td-move">{{ t('tasks.repo.move') }}
              <select v-model="mvRepo" :disabled="tasks.busy === tasks.openData.task.id"><option value="">–</option><option v-for="r in repos" :key="r.name" :value="r.name">{{ r.name }}</option></select>
            </label>
            <button v-if="mvRepo" class="btn" type="button" :disabled="tasks.busy === tasks.openData.task.id" @click="moveRepo">{{ t('tasks.repo.go', { repo: mvRepo }) }}</button>
            <SegButton v-if="tasks.openData.task.id" :disabled="del.busy" @click="archiveTask">{{ t('del.archive') }}</SegButton>
            <SegButton v-if="tasks.openData.task.id" :disabled="del.busy" @click="askTask">{{ t('ds.delete') }}</SegButton>
            <span class="seg" role="radiogroup" :aria-label="t('tasks.view')">
              <button type="button" role="radio" :aria-checked="String(tasks.mode === 'detail')" @click="tasks.mode = 'detail'">{{ t('tasks.detail') }}</button>
              <button type="button" role="radio" :aria-checked="String(tasks.mode === 'raw')" @click="tasks.mode = 'raw'">{{ t('tasks.raw') }}</button>
            </span>
          </div>
        </div>
        <DeleteAsk :del="del" :question="delText" :third="t('del.task.instead')" @yes="deleteTask" @third="archiveTask" />
        <p v-if="tasks.msg" class="err" role="alert"><b>{{ tasks.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
        <!-- Phasen (engine/lib/phases.js): the sections of the type in order, the current one coloured -->
        <template v-if="phases && phases.list.length > 1">
          <ol class="tph" :style="{ '--n': phases.list.length }" :aria-label="t('tph.label')">
            <li v-for="(p, i) in phases.list" :key="p.id" class="tph-p" :class="{ past: i < phases.at, on: i === phases.at }" :aria-current="i === phases.at ? 'step' : null">
              <b><span class="tph-n">{{ i + 1 }}</span><span v-if="i < phases.at" class="tph-ok" aria-hidden="true">✓</span><span v-else class="tph-dot" :class="{ on: i === phases.at, wait: i === phases.at && phases.open }" aria-hidden="true"></span>{{ p.title }}</b>
              <small>{{ i < phases.at ? t('tph.done') : i === phases.at ? (phases.open ? t('tph.open') : t('tph.here')) + (p.agent ? ' · ' + t('tph.mode', { agent: p.agent }) : '') : (p.agent ? t('tph.mode', { agent: p.agent }) : t('tph.later')) }}</small>
            </li>
          </ol>
          <div class="tph-bar">
            <button v-if="!phases.done" class="btn primary" type="button" :disabled="!!ph.busy" @click="phaseDo('fertig')">{{ ph.busy === 'fertig' ? t('tph.busy') : phases.list[phases.at + 1] ? t('tph.next', { phase: phases.list[phases.at + 1].title }) : t('tph.finish') }}</button>
            <button v-if="phases.at > 0" class="link" type="button" :disabled="!!ph.busy" @click="phaseDo('zurueck')">{{ t('tph.back') }}</button>
            <span v-if="ph.msg" class="hintline" :class="{ 'tph-bad': ph.bad }" aria-live="polite">{{ ph.msg }}</span>
            <button v-if="ph.noai" class="link" type="button" @click="phaseDo('weiter')">{{ t('tph.unchecked') }}</button>
          </div>
          <p v-if="phases.open" class="tph-res bad"><b>{{ t(phases.waits ? 'tph.res.waits' : 'tph.res.open', { phase: phases.cur.title, agent: phases.cur.agent || '–' }) }}</b> {{ phases.open.text }}</p>
          <p v-else-if="phases.at > 0 && phases.checks[phases.list[phases.at - 1].id] && phases.checks[phases.list[phases.at - 1].id].state === 'ok'" class="tph-res"><span class="tph-ok" aria-hidden="true">✓</span> {{ t('tph.res.ok', { phase: phases.list[phases.at - 1].title, agent: phases.list[phases.at - 1].agent || '–', at: phases.checks[phases.list[phases.at - 1].id].at }) }}</p>
          <p v-else-if="phases.done && phases.checks.abschluss" class="tph-res" :class="{ bad: phases.checks.abschluss.state === 'offen' }"><b>{{ phases.checks.abschluss.state === 'ok' ? t('tph.res.fulfilled', { agent: phases.abschluss }) : t('tph.res.final', { agent: phases.abschluss }) }}</b> {{ phases.checks.abschluss.text || '' }}</p>
        </template>
        <WorkspaceRun v-if="wsOpen && tasks.openData.task.id" :key="tasks.openData.task.id" :task="tasks.openData.task" />
        <div v-if="tasks.mode === 'detail'" class="td-grid">
          <div class="td-body">
            <div v-if="hier && tasks.openData.task.id" class="hi-sec">
              <SubTasks :kids="hier.children" :kinds="kindsBelow(tasks.openData.task.kind)" :kind-name="kindName" :busy="hb.busy" :hint="t('hier.kids.hint', { id: tasks.openData.task.id })"
                @open="openTask" @add="addSub" />
              <p v-if="hier.allDone" class="note hi-alldone" role="status">{{ t('hier.allDone') }}</p>
              <p v-if="hb.msg" :class="hb.bad ? 'err' : 'note'" role="status">{{ hb.msg }}</p>
            </div>
            <div v-for="(f, fi) in tasks.openData.files" :key="f.name" class="td-doc">
              <span class="td-file">{{ f.name }}</span>
              <template v-if="fi === 0 && docParts">
                <div v-for="(c, ci) in docParts" :key="ci" :class="c.cls ? 'tph-sec ' + c.cls : ''" v-html="mdToHtml(c.text, { base: tasks.openData.task.rel.replace(/[^/]*$/, '') })"></div>
              </template>
              <div v-else v-html="mdToHtml(f.text, { base: tasks.openData.task.rel.replace(/[^/]*$/, '') })"></div>
            </div>
            <TaskResults v-if="tasks.openData.ergebnisse" :data="tasks.openData.ergebnisse" :task-id="tasks.openData.task.id" />
          </div>
          <div v-if="kindFields.length || fields.length || (hier && tasks.openData.task.id)" class="td-side">
            <!-- every task has these three, whatever its type -->
            <dl v-if="hier && tasks.openData.task.id" class="td-props td-edit hi-props">
              <dt>{{ t('hier.up') }}</dt>
              <dd>
                <span v-if="hier.parents.length && hier.parents[0].repo" class="hi-lnk hi-ext" :title="hier.parents[0].path || null"><span class="uid">{{ hier.parents[0].id }}</span> {{ hier.parents[0].title || (hier.parents[0].away ? t('hier.away') : t('hier.gone')) }}</span>
                <span v-else-if="hier.parents.length" class="hi-lnk"><button type="button" class="link" @click="openTask(hier.parents[0].id)"><span class="uid">{{ hier.parents[0].id }}</span> {{ hier.parents[0].title || t('hier.gone') }}</button></span>
                <span v-else class="hintline">–</span>
                <span class="hi-acts"><button type="button" class="link" @click="hb.pick = hb.pick === 'parent' ? '' : 'parent'">{{ t('hier.change') }}</button><button v-if="hier.parents.length" type="button" class="link" :disabled="tasks.busy === tasks.openData.task.id" @click="setParent(null)">{{ t('hier.remove') }}</button></span>
                <TaskPick v-if="hb.pick === 'parent'" :tasks="parentChoices" :kind-name="kindName" @pick="setParent" />
              </dd>
              <dt>{{ t('hier.iteration') }}</dt>
              <dd><select class="inp" :value="fieldValue('iteration')" :disabled="tasks.busy === tasks.openData.task.id" @change="setOne(tasks.openData.task.id, 'iteration', $event.target.value)">
                <option value="">{{ t('hier.iter.none') }}</option>
                <option v-if="fieldValue('iteration') && !sprints.some(s => s.id === fieldValue('iteration'))" :value="fieldValue('iteration')">{{ fieldValue('iteration') }}</option>
                <option v-for="s in sprints" :key="s.id" :value="s.id">{{ s.name }}{{ s.release ? ' · ' + s.release : '' }}</option></select>
                <button v-if="!sprints.length" type="button" class="link" @click="openSettings('tasks')">{{ t('hier.set.go') }}</button></dd>
              <dt>{{ t('hier.links') }}</dt>
              <dd>
                <span v-if="checkRef" class="hi-lnk ck-ref"><button type="button" class="link" @click="openChecklist(checkRef.id)">{{ t('cl.ref', { point: checkRef.point }) }} ›</button><small class="hintline">{{ t('cl.ref.rule') }}</small></span>
                <span v-for="l in hier.links" :key="l.id" class="hi-lnk"><span v-if="l.repo" class="hi-ext" :title="l.path || null"><span class="uid">{{ l.id }}</span> {{ l.title || (l.away ? t('hier.away') : t('hier.gone')) }}</span><button v-else type="button" class="link" :disabled="l.missing" @click="openTask(l.id)"><span class="uid">{{ l.id }}</span> {{ l.title || t('hier.gone') }}</button>
                  <button v-if="linkIds.includes(l.id)" type="button" class="link hi-x" :aria-label="t('hier.remove')" @click="dropLink(l.id)">×</button><small v-else class="hintline">{{ t('hier.back') }}</small></span>
                <button type="button" class="link" @click="hb.pick = hb.pick === 'link' ? '' : 'link'">+ {{ t('hier.link.add') }}</button>
                <TaskPick v-if="hb.pick === 'link'" :tasks="all" :exclude="[tasks.openData.task.id, ...linkIds]" :kind-name="kindName" @pick="addLink" />
              </dd>
            </dl>
            <dl v-if="kindFields.length" class="td-props td-edit">
              <template v-for="f in kindFields" :key="f.id"><dt>{{ f.id }}<span v-if="f.required" class="req" :title="t('tf.k.req')">*</span></dt>
                <dd><TaskField :field="f" :value="fieldValue(f.id)" :people="tasks.data?.people || []" :busy="tasks.busy === tasks.openData.task.id" @set="v => setOne(tasks.openData.task.id, f.id, v)" /></dd></template>
            </dl>
            <p v-if="fieldSaved" class="note" role="status">{{ t('me.saved') }}</p>
            <dl v-if="fields.length" class="td-props">
              <template v-for="[k, v] in fields" :key="k"><dt>{{ k }}</dt><dd>{{ v }}</dd></template>
            </dl>
          </div>
        </div>
        <div v-else class="td-body">
          <div v-for="f in tasks.openData.files" :key="f.name" class="td-doc"><span class="td-file">{{ tasks.openData.task.rel.replace(/[^/]*$/, '') + f.name }}</span><pre class="td-raw">{{ f.text }}</pre></div>
        </div>
      </template>
    </template>

    <!-- an archived task, to read -->
    <template v-else-if="arch.open">
      <BackLink :name="t('tasks.archive')" @back="arch.open = null" />
      <div class="td-head">
        <div class="ag-head">
          <span class="uid">{{ arch.open.task.id }}</span>
          <h3 class="h">{{ arch.open.task.title }}</h3>
          <span class="hintline">{{ arch.open.task.flowName || '–' }}<template v-if="arch.open.task.stepName"> › {{ arch.open.task.stepName }}</template></span>
        </div>
        <div class="td-tools">
          <SegButton :disabled="arch.busy" @click="restore(arch.open.task.id)">{{ t('del.restore') }}</SegButton>
          <SegButton :disabled="arch.busy" @click="arch.ask = arch.open.task.id">{{ t('ds.delete') }}</SegButton>
        </div>
      </div>
      <div v-if="arch.ask === arch.open.task.id" class="del-ask"><ConfirmRow :question="t('del.task.ask', { name: arch.open.task.id + ' ' + arch.open.task.title })" :busy="arch.busy" @yes="removeArchived(arch.open.task.id)" @no="arch.ask = ''" /></div>
      <p v-if="arch.err" class="err" role="alert"><b>{{ t('del.err') }}</b> <span>{{ arch.err }}</span></p>
      <div v-for="f in arch.open.files" :key="f.name" class="sk-md" v-html="mdToHtml(f.text, { base: arch.open.task.rel.replace(/[^/]*$/, '') })"></div>
    </template>
    <template v-else>
      <PageHead :title="t('home.nav.tasks')" :text="t('me.tasks.sub')">
        <template #actions>
          <span class="tv-acts"><button class="btn primary" type="button" data-anleitung="tasks.new" :aria-expanded="String(nw.open)" @click="nw.open ? (nw.open = false) : newOpen()">+ {{ t('tasks.new') }}</button>
            <button class="link" type="button" @click="loadTasks">{{ t('tasks.reload') }}</button></span>
        </template>
      </PageHead>
      <div class="tv-bar">
        <div class="vtabs" role="tablist">
          <button v-for="f in activeFlows()" :key="f.id" class="vt" type="button" role="tab" :data-anleitung="'tasks.tab.' + f.id" :aria-selected="String(tasks.tab === f.id)" @click="pick(f.id)">{{ f.name }}</button>
          <button class="vt" type="button" role="tab" data-anleitung="tasks.tab.list" :aria-selected="String(tasks.tab === 'list')" @click="pick('list')">{{ t('tasks.list') }} <small>{{ (tasks.data?.tasks || []).length }}</small></button>
          <button class="vt" type="button" role="tab" data-anleitung="tasks.tab.checklists" :aria-selected="String(tasks.tab === 'checklists')" @click="pick('checklists')">{{ t('tasks.checklists') }}</button>
          <button v-if="arch.list.length" class="vt" type="button" role="tab" :aria-selected="String(tasks.tab === 'archiv')" @click="pick('archiv')">{{ t('tasks.archive') }} <small>{{ arch.list.length }}</small></button>
        </div>
      </div>
      <p v-if="arch.msg" class="note" role="status">{{ arch.msg }}</p>
      <form v-if="nw.open" class="tnew" @submit.prevent="newSave">
        <label class="tnew-t">{{ t('tasks.col.title') }}<input id="tnew-title" v-model="nw.title" class="inp" data-anleitung="tasks.new.title" :placeholder="t('tasks.new.ph')" autocomplete="off" v-focus></label>
        <label>{{ t('tasks.col.kind') }}<select id="tnew-kind" v-model="nw.kind" class="inp"><option v-if="!nw.parent || newKinds.length === (tasks.data?.kinds || []).length" value="">{{ t('tasks.new.noKind') }}</option><option v-for="k in newKinds" :key="k.id" :value="k.id">{{ k.name }}</option></select></label>
        <label v-if="activeFlows().length > 1">{{ t('tasks.col.flow') }}<select id="tnew-flow" v-model="nw.flow" class="inp"><option v-for="f in activeFlows()" :key="f.id" :value="f.id">{{ f.name }}</option></select></label>
        <!-- optional: under a task, in a sprint (engine/lib/hierarchy.js) -->
        <div class="hi-nf">{{ t('hier.up') }}
          <span v-if="nw.parent" class="hi-chosen"><span class="uid">{{ nw.parent.id }}</span> {{ nw.parent.title }}<button type="button" class="link hi-x" :aria-label="t('hier.remove')" @click="nw.parent = null">×</button></span>
          <TaskPick v-else :tasks="all" :kind-name="kindName" :placeholder="t('hier.new.parent.ph')" @pick="x => (nw.parent = { id: x.id, title: x.title, kind: x.kind }, nw.kind = newKinds.some(k => k.id === nw.kind) ? nw.kind : (newKinds[0] || {}).id || '')" />
        </div>
        <label v-if="sprints.length">{{ t('hier.iteration') }}<select v-model="nw.iteration" class="inp"><option value="">{{ t('hier.iter.none') }}</option><option v-for="s in sprints" :key="s.id" :value="s.id">{{ s.name }}</option></select></label>
        <span class="tnew-b"><button class="btn" type="button" @click="nw.open = false">{{ t('tf.remove.no') }}</button><button class="btn primary" type="submit" data-anleitung="tasks.new.go" :disabled="nw.busy">{{ nw.busy ? t('tasks.loading') : t('tasks.new.go') }}</button></span>
        <small class="hintline tnew-h">{{ t('tasks.new.how', { step: ((activeFlows().find(f => f.id === nw.flow) || activeFlows()[0] || {}).steps || [{}])[0].name || '–' }) }}</small>
        <div v-if="nw.msg" class="tnew-msg"><p v-if="nw.bad" class="err" role="alert"><b>{{ nw.msg }}</b></p><p v-else class="note" role="status">{{ nw.msg }}</p></div>
      </form>
      <p v-else-if="nw.msg" class="note" aria-live="polite">{{ nw.msg }}</p>
      <p v-if="tasks.error" class="err" role="alert"><b>{{ tasks.error }}</b> <span>{{ t('me.err.server') }}</span></p>
      <p v-if="tasks.msg" class="err" role="alert"><b>{{ tasks.msg }}</b> <span>{{ t('me.err.retry') }}</span></p>
      <div v-if="tasks.auftrag" class="mig" aria-live="polite"><span>{{ t('tasks.auftrag', { id: tasks.auftrag.aufgabe, workflow: tasks.auftrag.workflowName }) }}</span><button class="btn" type="button" @click="copyAuftrag">{{ auftragCopied || t('tasks.auftrag.copy') }}</button><button class="link" type="button" @click="tasks.auftrag = null">{{ t('tasks.auftrag.close') }}</button></div>
      <div v-if="(legacyCount || looseCount) && !mig.open" class="mig"><span>{{ [legacyCount ? t('tasks.mig.note', { n: legacyCount }) : '', looseCount ? t('tasks.mig.loose', { n: looseCount }) : ''].filter(Boolean).join(' ') }}</span><button class="btn" type="button" @click="showMigration">{{ t('tasks.mig.look') }}</button></div>
      <p v-if="mig.msg && !mig.open" class="note" role="status">{{ mig.msg }}</p>
      <div v-if="mig.open" class="mig-box">
        <b>{{ mig.plan ? t('tasks.mig.title', { n: mig.plan.moves.length, flow: mig.plan.flow.name }) : t('tasks.loading') }}</b>
        <p v-if="mig.plan" class="p">{{ mig.plan.flow.create ? t('tasks.mig.create', { flow: mig.plan.flow.name }) : '' }} {{ mig.plan.moves.some(m => !m.loose) ? t('tasks.mig.how') : '' }} {{ mig.plan.moves.some(m => m.loose) ? t('tasks.mig.how.loose') : '' }}</p>
        <div v-if="mig.plan" class="lw"><table class="tl"><thead><tr><th>{{ t('tasks.col.id') }}</th><th>{{ t('tasks.col.title') }}</th><th>{{ t('tasks.mig.from') }}</th><th>{{ t('tasks.mig.to') }}</th></tr></thead>
          <tbody><tr v-for="m in mig.plan.moves" :key="m.id"><td><span class="uid">{{ m.id }}</span></td><td>{{ m.title }}</td><td>{{ m.loose ? '–' : m.bucket + '/' }}</td><td>{{ m.step }}</td></tr></tbody></table></div>
        <p v-if="mig.msg" class="err" role="alert"><b>{{ mig.msg }}</b></p>
        <div class="share-btns" style="padding:0"><button class="btn primary" type="button" :disabled="!mig.plan || mig.busy" @click="runMigration">{{ mig.busy ? t('tasks.loading') : t('tasks.mig.go') }}</button><button class="link" type="button" @click="mig.open = false">{{ t('tf.remove.no') }}</button></div>
      </div>
      <p v-if="tasks.data && tasks.data.duplicates.length" class="err" role="alert"><b>{{ t('tasks.dup', { ids: tasks.data.duplicates.map(d => d.id).join(', ') }) }}</b></p>
      <StateLine v-if="!tasks.data && !tasks.error" loading framed />

      <div v-if="tasks.data && !activeFlows().length" class="nob">
        <b>{{ t('tasks.noflow.title') }}</b>
        <p class="p">{{ t('tasks.noflow.text') }}</p>
        <button class="btn" type="button" @click="openSettings('tasks')">{{ t('tasks.noflow.go') }}</button>
      </div>

      <TaskFilter v-if="tasks.data && ((all.length && (flow || tasks.tab === 'list')) || (tasks.tab === 'archiv' && arch.list.length))" :shown="tasks.tab === 'archiv' ? archPassing.length : flow ? inFlow.length : list.length" :total="tasks.tab === 'archiv' ? arch.list.length : flow ? inFlowAll.length : all.length">
        <span v-if="tasks.tab === 'list'" class="seg" role="radiogroup" :aria-label="t('tasks.list')"><button type="button" role="radio" :aria-checked="String(!onlyOpen)" @click="onlyOpen = false">{{ t('tasks.all') }}</button><button type="button" role="radio" :aria-checked="String(onlyOpen)" @click="onlyOpen = true">{{ t('tasks.open') }}</button></span>
        <span v-if="tasks.tab === 'list' && hasTree" class="seg" role="radiogroup" :aria-label="t('hier.tree')"><button type="button" role="radio" :aria-checked="String(tasks.tree)" @click="setTree(true)">{{ t('hier.tree') }}</button><button type="button" role="radio" :aria-checked="String(!tasks.tree)" @click="setTree(false)">{{ t('hier.flat') }}</button></span>
        <span v-if="flow && hasTree" class="hi-seg"><span class="hi-seglab">{{ t('hier.kids') }}</span><span class="seg" role="radiogroup" :aria-label="t('hier.kids')"><button type="button" role="radio" :aria-checked="String(tasks.sub === 'in')" @click="setSub('in')">{{ t('hier.sub.in') }}</button><button type="button" role="radio" :aria-checked="String(tasks.sub === 'cards')" @click="setSub('cards')">{{ t('hier.sub.cards') }}</button></span></span>
      </TaskFilter>

      <SprintClose v-if="chosenSprint && (flow || tasks.tab === 'list')" :key="chosenSprint.id" :sprint="chosenSprint" :tasks="sprintTasks" :targets="sprintTargets" :kind-name="kindName" :busy="sp.busy" @close="closeSprint" />
      <p v-if="sp.msg" :class="sp.bad ? 'err' : 'note'" role="status">{{ sp.msg }}</p>

      <BoardOthers v-if="flow || tasks.tab === 'list'" :others="tasks.data?.others" :flows="tasks.data?.flows || []" :cards="all" :me="tasks.data?.me || ''" />
      <TaskBoard v-if="flow" data-anleitung="tasks.board" :flow="flow" :cards="inFlow" :all-cards="filterOn ? inFlowAll : null" :fields="cardFields" :kind-name="kindName" :busy="tasks.busy"
        :up="hasTree ? cardUp : null" :kids="hasTree ? cardKids : null"
        @open="x => openTask(x.key)" @move="(x, s) => x.id && moveTask(x.id, flow.id + '/' + s.folder)" @open-id="openTask" @sub="newOpen" />

      <!-- Checklists (design checklisten-aufgaben.html): what shall be done in the project; a point may become a task -->
      <TaskChecklists v-if="tasks.tab === 'checklists'" />

      <template v-if="tasks.tab === 'archiv'">
        <p v-if="arch.err" class="err" role="alert"><b>{{ t('del.err') }}</b> <span>{{ arch.err }}</span></p>
        <div v-if="archPassing.length" class="lw">
          <table class="tl">
            <thead><tr><th>{{ t('tasks.col.id') }}</th><th>{{ t('tasks.col.title') }}</th><th>{{ t('tasks.col.flow') }}</th><th>{{ t('tasks.col.archived') }}</th><th></th></tr></thead>
            <tbody>
              <template v-for="x in archPassing" :key="x.id">
                <tr>
                  <td><span class="uid">{{ x.id }}</span></td>
                  <td class="tl-t"><button class="link tl-open" type="button" @click="openArchived(x)">{{ x.title }}</button></td>
                  <td>{{ x.flowName || '–' }}</td>
                  <td>{{ x.at ? new Date(x.at).toLocaleDateString() : '–' }}</td>
                  <td class="tl-rowacts"><button class="link" type="button" :disabled="arch.busy" @click="restore(x.id)">{{ t('del.restore') }}</button><button class="link" type="button" :disabled="arch.busy" @click="arch.ask = x.id">{{ t('ds.delete') }}</button></td>
                </tr>
                <tr v-if="arch.ask === x.id" class="tv-archive-q"><td colspan="5"><ConfirmRow :question="t('del.task.ask', { name: x.id + ' ' + x.title })" :busy="arch.busy" @yes="removeArchived(x.id)" @no="arch.ask = ''" /></td></tr>
              </template>
            </tbody>
          </table>
        </div>
        <p v-else class="tf-empty framed">{{ t('me.tasks.none.filter') }}</p>
      </template>

      <template v-if="tasks.tab === 'list'">
        <div v-if="pickedIds.length" class="sel">
          <b>{{ t('tasks.picked', { n: pickedIds.length }) }}</b>
          <code class="say">{{ sentence(pickedIds, t) }}</code>
          <button class="btn primary" type="button" @click="give">{{ copied || t('tasks.give') }}</button>
          <button class="link" type="button" @click="tasks.picked = {}">{{ t('tasks.unpick') }}</button>
        </div>
        <div v-if="list.length" class="lw">
          <table class="tl">
            <thead><tr>
              <th style="width:34px"><button class="cb" type="button" role="checkbox" :aria-checked="String(allPicked)" :aria-label="t('tasks.all')" @click="toggleAll"></button></th>
              <th>{{ t('tasks.col.id') }}</th><th>{{ t('tasks.col.title') }}</th><th>{{ t('tasks.col.flow') }}</th><th>{{ t('tasks.col.status') }}</th><th>{{ t('tasks.col.kind') }}</th>
            </tr></thead>
            <tbody>
              <tr v-if="tasks.tree && hasTree && drag.id" class="hi-droptop" :class="{ over: drag.over === '-' && mayDrop(null) }"
                @dragover.prevent="drag.over = '-'" @dragleave="drag.over = drag.over === '-' ? '' : drag.over" @drop.prevent="dropOn(null)"><td colspan="6">{{ t('hier.drop.top') }}</td></tr>
              <tr v-for="{ x, depth } in treeRows" :key="x.key" :draggable="tasks.tree && hasTree && x.id ? 'true' : 'false'"
                :class="{ 'hi-over': drag.id && drag.over === x.id, 'hi-no': drag.id && drag.over === x.id && !mayDrop(x), 'hi-dragging': drag.id === x.id }"
                @dragstart="drag = { id: x.id, over: '' }" @dragend="drag = { id: '', over: '' }"
                @dragover.prevent="drag.id && (drag.over = x.id)" @drop.prevent="drag.id && dropOn(x)">
                <td><button class="cb" type="button" role="checkbox" :aria-checked="String(!!tasks.picked[x.key])" :aria-label="x.title" @click="tasks.picked[x.key] = !tasks.picked[x.key]"></button></td>
                <td><span class="uid">{{ x.id || '–' }}</span></td>
                <td class="tl-t" :class="{ 'hi-tt': tasks.tree && hasTree }" :style="tasks.tree && hasTree ? { '--d': depth } : null">
                  <button v-if="tasks.tree && hasTree && listKids(x)" type="button" class="hi-fold" :aria-expanded="String(!folded[x.key])" :aria-label="x.title" @click="folded[x.key] = !folded[x.key]">{{ folded[x.key] ? '▸' : '▾' }}</button><span v-else-if="tasks.tree && hasTree" class="hi-fold" aria-hidden="true"></span>
                  <button class="link tl-open" type="button" :class="{ 'ol-gone': x.ol && x.ol.type === 'removed' }" :disabled="x.ol && x.ol.type === 'added'" :title="x.ol && x.ol.type === 'added' ? t('ol.nofile') : null" @click="openTask(x.key)">{{ x.title }}</button>
                  <span v-if="x.ol" class="pw-wait ol-row">{{ x.ol.by.name }}: {{ t('ol.' + x.ol.type) }} · {{ t('ol.wait') }}</span>
                  <span v-if="tasks.tree && hasTree && tree.childrenOf(x).length" class="hi-prog"><span class="hi-bar" aria-hidden="true"><i :style="{ width: Math.round(100 * tree.progress(x).n / tree.progress(x).m) + '%' }"></i></span><span class="hi-of">{{ tree.progress(x).n }}/{{ tree.progress(x).m }}</span></span></td>
                <td>{{ flowLabel(x) }}</td>
                <td><span class="stt" :class="{ done: isDone(x) }">{{ x.stepName || '–' }}</span></td>
                <td>{{ x.kind ? kindName(x) : '–' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="tf-empty framed">{{ filterOn || onlyOpen ? t('me.tasks.none.filter') : t('me.tasks.none') }}</p>
      </template>
    </template>
  </div>`,
  directives: { focus: { mounted: el => el.focus() } },
};
