import { computed, onBeforeUnmount, onMounted, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { onAgentRuns } from '../core/live.js';
import { arText as tr, arRequest, artifactKinds, formatId, kindLabel } from '../core/agent-runs.js';
import { app } from '../core/store.js';
import { leaveOk } from '../core/leave.js';
import { api } from '../core/api.js';
import { formatFields } from './AgentFormatsView.js';
import AiMark from './AiMark.js';
import AgentRunPage from './AgentRunPage.js';
import RunTable from './RunTable.js';
import JobList from './JobList.js';
import { RunRows, PlaybookAnswers, isRunning, locale, num, dollars, duration, playbookDate, when, localDateTime, fileUrl, statusText, aiName, markModel, elapsed, runPlace } from './agent-run-bits.js';

const triggers = ['schedule', 'source', 'event', 'webhook', 'message'];
const artifactPresets = ['format', 'own', 'html', 'files'];
// „Branch mit Commit“ is a setting of the storage „Dieses Projekt“ now (Brain › Agents › Speicher, lib/agent-storages.js)
const deliveryTargets = ['reply', 'channel', 'notify'];
const reportMarker = '<!-- trinity:laufbericht -->';
const schedules = { daily: '07:00', weekdays: '07:00', every: '60', once: '', cron: '0 7 * * 1-5' };
const capabilities = ['read', 'write', 'commands', 'network'];
const permissions = ['on', 'ask', 'off'];
// where a run runs — here, a Runner of the internal, GitHub Actions, Azure Pipelines (lib/agent-cloud.js)
const places = ['here', 'runner', 'github', 'azure'];
const cloudPlaces = ['github', 'azure'];
const cloudAccess = { github: 'GH_TOKEN', azure: 'AZDO_TOKEN' };
const statusOf = def => isRunning(def) ? def.status : def.on ? 'idle' : 'off';

function newDef() {
  return { id: '', agent: '', team: '', ai: 'claude', model: '', on: true, triggers: [],
    mcp: [], mcpMay: {}, skills: [], keys: [], deliver: ['branch'], artifacts: [], perDay: 0, may: { read: 'on', write: 'on', commands: 'ask', network: 'off' },
    minutes: 30, usd: 1.5, loopGuard: true, memory: true, always: [], task: '', runsOn: { where: 'here', group: '', runner: '', pool: '' }, store: [], notifyOn: 'results' };
}

export default {
  components: { AiMark, AgentRunPage, RunTable, JobList, RunRows, PlaybookAnswers, FormatFields: formatFields },
  props: { overview: { type: Object, required: true } },
  setup(props) {
    const st = reactive({ page: 'list', view: 'runs', id: '', runId: '', tab: '', draft: null, creating: false,
      runs: [], run: null, taking: false, busy: false, error: '', detailError: '', notice: '', removing: false,
      text: '', filter: '', preview: null, triggerEdit: -1, artifactEdit: -1, formatDraft: null,
      skillsOnly: false, taskTypes: [], reportEdit: false, reportText: '', playbook: null, removingEntry: '', now: Date.now(),
      runners: null, pools: [], storages: null, cloud: null, cloudBusy: '', cloudSay: '', secretNames: [] });
    const data = computed(() => props.overview.data);
    const saved = computed(() => data.value.defs.find(def => def.id === st.id));
    const playbookEntries = computed(() => {
      const entries = st.playbook?.entries || [];
      return [...entries.filter(entry => entry.state === 'proposed'), ...entries.filter(entry => entry.state === 'accepted')];
    });
    const playbookCount = computed(() => st.tab === 'playbook' && st.playbook
      ? playbookEntries.value.length : (saved.value?.playbook?.proposed || 0) + (saved.value?.playbook?.accepted || 0));
    const missed = computed(() => data.value.missed.flatMap(entry => entry.times).sort((a, b) => a - b));
    const taskDelivery = computed(() => st.draft?.deliver.find(item => item.split(':')[0] === 'task')?.split(':').slice(1).join(':'));
    // Speicher: where the result lies (its names), the way there from where it runs, and what a run stored
    const storageName = id => { const s = (st.storages?.storages || []).find(x => x.id === id); return s ? (s.name || (s.builtIn ? tr('sp.builtIn.' + s.id) : s.id)) : ['projekt', 'team'].includes(id) ? tr('sp.builtIn.' + id) : id; };
    const way = computed(() => {
      if (!st.draft || !st.storages) return '';
      const ids = st.draft.store || [];
      const list = ids.map(storageName).join(', ') || '—';
      const on = st.draft.runsOn || {};
      if (cloudPlaces.includes(on.where)) return tr('sp.wayCloud', { place: tr('where.' + on.where), list });
      if (on.where !== 'runner') return tr('sp.wayHere', { list });
      const team = ids.some(id => (st.storages.storages.find(x => x.id === id) || {}).kind === 'internal');
      return tr('sp.wayRunner', { target: on.runner || tr('rt.group', { id: on.group || '—' }), list }) + (team ? '' : ' ' + tr('sp.wayOnlyVia'));
    });
    function toggleStore(id) {
      const list = st.draft.store;
      const i = list.indexOf(id);
      if (i < 0) list.push(id); else if (list.length > 1) list.splice(i, 1);
    }
    // an agent written before the storages: what it did (its folder; on a runner also the internal); a new one: the project's default
    function useStores() {
      if (!st.draft || !st.storages) return;
      if (!Array.isArray(st.draft.store)) st.draft.store = [];
      if (st.draft.store.length) return;
      st.draft.store = st.creating ? [...(st.storages.default || ['projekt'])] : st.draft.runsOn?.where === 'runner' ? ['projekt', 'team'] : ['projekt'];
    }

    // S7 „Läuft auf“: the runners of the chosen group (or the one runner) and what the agent needs of them
    const targetRunners = computed(() => {
      const on = st.draft?.runsOn;
      if (!on || on.where !== 'runner' || !st.runners) return [];
      return st.runners.runners.filter(r => (on.runner ? r.name === on.runner : r.group === on.group));
    });
    const needs = computed(() => {
      if (!st.draft) return [];
      const list = [['programs', st.draft.ai, aiName(st.draft.ai)], ...st.draft.mcp.filter(x => x !== 'trinity').map(x => ['mcp', x, x]), ...st.draft.keys.map(x => ['keys', x, x])];
      return list.map(([kind, id, label]) => {
        const missing = targetRunners.value.filter(r => !(r.can[kind] || []).includes(id)).map(r => r.name);
        return { id: kind + ':' + id, label, ok: targetRunners.value.length > 0 && !missing.length, missing };
      });
    });
    const webhookUrl = computed(() => st.runners?.webhooks?.[st.id] || '');
    function groupLabel(g) {
      const free = (st.runners?.runners || []).filter(r => r.group === g.id && r.state === 'free').length;
      return tr('where.groupOpt', { id: g.id, n: g.runners, free });
    }
    function setPlace(where) {
      const on = st.draft.runsOn;
      on.where = where;
      if (where === 'runner' && !on.group && !on.runner) on.group = st.runners?.groups?.[0]?.id || '';
      if (cloudPlaces.includes(where) && (!on.access || Object.values(cloudAccess).includes(on.access))) on.access = cloudAccess[where];
      if (where === 'azure') on.pool = '';
      if (where === 'here') on.pool = '';
      st.cloud = null; st.cloudSay = '';
      if (cloudPlaces.includes(where)) cloudCheck();
    }
    // GitHub Actions / Azure Pipelines: what is there, what is missing (POST /api/agent-runs/cloud/check)
    const isCloud = computed(() => cloudPlaces.includes(st.draft?.runsOn?.where));
    let cloudTimer = null;
    async function cloudCheck() {
      if (!st.draft || !cloudPlaces.includes(st.draft.runsOn.where)) return;
      try { st.cloud = await arRequest('/cloud/check', { body: { def: JSON.parse(JSON.stringify(st.draft)), place: st.draft.runsOn.where } }); }
      catch (e) { st.cloud = null; st.cloudSay = e.message; }
    }
    async function cloudSetup() {
      st.cloudBusy = 'setup'; st.cloudSay = '';
      try { const r = await arRequest('/cloud/setup', { body: { place: st.draft.runsOn.where } }); st.cloudSay = r.unchanged ? '' : tr('where.fileCommitted', { file: r.file }); }
      catch (e) { st.cloudSay = e.message; }
      st.cloudBusy = '';
      await cloudCheck();
    }
    async function cloudTransfer(name) {
      st.cloudBusy = 'transfer:' + name; st.cloudSay = '';
      try { await arRequest('/cloud/transfer', { body: { place: st.draft.runsOn.where, name } }); st.cloudSay = tr('where.transferred', { name, place: tr('where.' + st.draft.runsOn.where) }); }
      catch (e) { st.cloudSay = e.message; }
      st.cloudBusy = '';
      await cloudCheck();
    }
    const has = p => (st.cloud?.problems || []).includes(p);
    // the secrets of the project to pick the access from (Memory › Secrets; names only)
    async function loadSecretNames() {
      try { const r = await fetch('/api/secrets').then(x => x.json()); st.secretNames = (r.secrets || []).map(x => x.name); } catch { st.secretNames = []; }
    }
    function setTarget(value) {
      const on = st.draft.runsOn;
      if (value.startsWith('@')) { on.runner = value.slice(1); on.group = ''; } else { on.group = value; on.runner = ''; }
    }
    // a new agent runs where the project's default says (Brain › Agents › Runner)
    function useDefault() {
      if (st.creating && st.draft && st.runners?.default && st.draft.runsOn.where === 'here') st.draft.runsOn = { ...st.runners.default };
    }
    async function loadRunners() {
      try { st.runners = await arRequest('/runners'); } catch { st.runners = { connected: false, groups: [], runners: [], agents: [], webhooks: {} }; }
      useDefault();
      try { st.storages = await arRequest('/storages'); } catch { st.storages = { storages: [], default: ['projekt'], soon: [] }; }
      useStores();
      try { const p = await api.pools(); st.pools = p.ok ? (p.pools || []).map(x => x.name || x.id).filter(Boolean) : []; } catch { st.pools = []; }
    }
    async function copyText(text) {
      try { await navigator.clipboard.writeText(text); st.notice = tr('where.copied'); }
      catch { st.error = tr('copyError'); }
    }

    function splitSpec(spec) {
      const space = spec.indexOf(' ');
      return space < 0 ? [spec, ''] : [spec.slice(0, space), spec.slice(space + 1)];
    }
    function eventLabel(id) {
      const label = data.value.events.find(event => event.id === id)?.label;
      return Array.isArray(label) ? label[locale() === 'de' ? 0 : 1] : label || id;
    }
    function triggerLabel(item) {
      const trigger = item.kind || item.trigger;
      if (trigger === 'test') return t('arl.trig.test');
      if (trigger === 'schedule' && (item.spec || item.schedule)) {
        const [kind, value] = splitSpec(item.spec || item.schedule);
        return Object.hasOwn(schedules, kind) ? tr('schedule.' + kind, { value: kind === 'once' ? when(value) : value }) : item.spec || item.schedule;
      }
      if (trigger === 'event' && (item.spec || item.event)) {
        const [id, count] = splitSpec(item.spec || item.event);
        return [eventLabel(id), count && tr('times', { n: count })].filter(Boolean).join(' · ');
      }
      if (trigger === 'source' && item.spec) return data.value.sources.find(source => source.hook === item.spec)?.name || item.spec;
      return item.spec || (trigger ? tr('trigger.' + trigger) : '—');
    }
    function summary(def) {
      return def.trigger === 'manual' ? (def.task.split(/\r?\n/)[0] || '').replace(/`([^`]*)`/g, '$1').slice(0, 160) : triggerLabel(def.triggers?.[0] || def);
    }
    // a webhook comes through the internal: it works with a Runner; a message to the agent is still to come
    function internalTrigger(item) { return item.kind === 'message' || (item.kind === 'webhook' && !['runner', ...cloudPlaces].includes(st.draft?.runsOn?.where)); }
    // a webhook on GitHub/Azure: the address from the internal once the access lies in the team vault
    const cloudHookHint = computed(() => !isCloud.value ? '' : webhookUrl.value ? tr('webhook.cloud', { place: tr('where.' + st.draft.runsOn.where) }) : tr('webhook.cloudNeeds', { name: st.draft.runsOn.access || cloudAccess[st.draft.runsOn.where] }));
    async function toTeam() {
      st.cloudBusy = 'team'; st.cloudSay = '';
      try { const r = await fetch('/api/secrets/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: st.draft.runsOn.access, to: 'team' }) }).then(x => x.json()); st.cloudSay = r.ok ? tr('where.movedTeam', { name: st.draft.runsOn.access }) : (r.message || r.error); }
      catch (e) { st.cloudSay = e.message; }
      st.cloudBusy = '';
      await cloudCheck();
    }
    function scheduleType(item) {
      return { once: 'datetime-local', every: 'number', cron: 'text' }[splitSpec(item.spec)[0]] || 'time';
    }
    function scheduleValue(item) {
      const [kind, value] = splitSpec(item.spec);
      return kind === 'once' ? localDateTime(value) : value;
    }
    function setSchedule(item, kind, value) { item.spec = kind + ' ' + value; }
    function setEvent(item, id, count) { item.spec = id ? [id, count].filter(Boolean).join(' ') : ''; }
    function addTrigger(kind) {
      const spec = kind === 'schedule' ? 'daily ' + schedules.daily : '';
      st.triggerEdit = st.draft.triggers.push({ kind, spec, when: '' }) - 1;
    }
    function removeRow(list, index, i) {
      const [item] = st.draft[list].splice(i, 1);
      if (st.formatDraft?.item === item) st.formatDraft = null;
      if (st[index] === i) st[index] = -1;
      else if (st[index] > i) st[index]--;
    }
    function picks(options, selected) {
      return [...options, ...selected.filter(id => !options.some(item => item.id === id)).map(id => ({ id }))];
    }
    function toggle(list, id) {
      const index = list.indexOf(id);
      if (index === -1) list.push(id);
      else list.splice(index, 1);
    }
    function setSkills(only) {
      st.skillsOnly = only;
      if (!only) st.draft.skills = [];
    }
    async function openMcp() {
      if (!(await leaveOk())) return;
      app.homeTab = 'mcp';
      app.from = null;
    }
    function cycle(values, key, fallback) {
      const index = permissions.indexOf(Object.hasOwn(values, key) ? values[key] : fallback);
      values[key] = permissions[(index + 1) % permissions.length];
    }
    function toggleTask() {
      setTask(taskDelivery.value === undefined ? st.taskTypes[0]?.id || '' : null);
    }
    function setTask(kind) {
      st.draft.deliver = st.draft.deliver.filter(item => item.split(':')[0] !== 'task');
      if (kind !== null) st.draft.deliver.push(kind ? 'task:' + kind : 'task');
    }
    function findFormat(id) { return data.value.formats.find(item => item.id === id); }
    function formatUsers(id) { return (findFormat(id)?.usedBy || []).filter(agent => agent !== st.id).join(', '); }
    function formatName(id) {
      const format = findFormat(id);
      return format?.builtin && id === 'laufbericht' ? tr('format.report') : format?.name || id;
    }
    function addArtifact(preset) {
      const kind = preset === 'html' || preset === 'files' ? preset : 'markdown';
      const how = { html: 'own', files: 'asis' }[preset] || preset;
      st.artifactEdit = st.draft.artifacts.push({ name: '', kind, how, format: '', text: '', required: false }) - 1;
    }
    function applyFormat(item) {
      const format = findFormat(item.format);
      if (format) item.kind = format.kind;
    }
    function editReport() { st.reportEdit = !st.reportEdit; }
    function startFormat(item) {
      const name = item.name || tr('format.new');
      const id = formatId(name);
      st.formatDraft = { item, format: { id, name: name.slice(0, 80), kind: item.kind, description: '', text: item.text } };
    }
    function saveFormat(event) {
      const fields = [...event.currentTarget.closest('.ar-edit-row').querySelectorAll('input,select,textarea')];
      if (!fields.every(field => field.reportValidity())) return;
      const { item, format } = st.formatDraft;
      return action('/format', { format }, ({ id }) => {
        Object.assign(item, { how: 'format', format: id, kind: format.kind, text: '' });
        st.formatDraft = null;
      });
    }

    let detailRevision = 0;
    function reset(page) {
      detailRevision++;
      Object.assign(st, { page, error: '', detailError: '', notice: '', removing: false, taking: false });
    }
    function backToList() { reset('list'); }
    function openAgent(def, tab = 'settings') {
      reset('agent');
      st.id = def?.id || '';
      st.creating = !def;
      st.draft = def ? JSON.parse(JSON.stringify(def)) : newDef();
      if (!st.draft.runsOn) st.draft.runsOn = { where: 'here', group: '', runner: '', pool: '' };
      if (!st.runners) void loadRunners(); else { useDefault(); useStores(); }
      st.cloud = null; st.cloudSay = ''; void loadSecretNames(); if (cloudPlaces.includes(st.draft.runsOn.where)) void cloudCheck();
      // The engine passes the task to the AI verbatim. Preserve the report instructions in its own section.
      const marker = reportMarker + '\n';
      const reportAt = st.draft.task.lastIndexOf(marker);
      st.reportText = reportAt < 0 ? '' : st.draft.task.slice(reportAt + marker.length).replace(/^## bericht\.md\n\n/, '');
      if (reportAt >= 0) st.draft.task = st.draft.task.slice(0, reportAt).trimEnd();
      Object.assign(st, { triggerEdit: -1, artifactEdit: -1, formatDraft: null, reportEdit: false, skillsOnly: !!st.draft.skills.length });
      st.tab = tab;
      st.runs = [];
      st.playbook = null;
      st.removingEntry = '';
      if (def) void refreshDetail();
    }
    function openPlaybook() {
      st.tab = 'playbook';
      st.removingEntry = '';
      void refreshDetail();
    }
    function openRun(run) {
      reset('run');
      st.id = run.id;
      st.runId = run.run;
      st.tab = run.status ? (isRunning(run) ? 'flow' : 'report') : '';
    }
    function backFromRun() {
      if (!saved.value) return backToList();
      openAgent(saved.value);
      st.tab = 'runs';
    }
    async function refreshDetail() {
      // the run page (AgentRunPage) loads itself
      if (st.page === 'list' || st.page === 'run' || st.creating && st.page === 'agent') return;
      const current = ++detailRevision;
      st.taking = true;
      try {
        {
          const agent = saved.value?.agent || st.draft.agent;
          const [result, playbook] = await Promise.all([
            arRequest('/runs', { query: { id: st.id } }),
            st.tab === 'playbook' ? arRequest('/playbook', { query: { agent } }) : null,
          ]);
          if (current !== detailRevision) return;
          st.runs = result.runs;
          if (playbook) st.playbook = playbook;
        }
        st.detailError = '';
      } catch (e) {
        if (current === detailRevision) st.detailError = e.message;
      } finally {
        if (current === detailRevision) st.taking = false;
      }
    }
    onAgentRuns(({ id, run }) => {
      const showingPlaybook = st.page === 'agent' && st.tab === 'playbook';
      if (showingPlaybook || (!id || id === st.id) && (st.page !== 'run' || !run || run === st.runId)) void refreshDetail();
    });
    let timer;
    onMounted(() => {
      void api.kinds().then(result => { st.taskTypes = result.kinds || []; }).catch(e => { st.notice = e.message; });
      timer = setInterval(() => {
        st.now = Date.now();
        if (st.taking) return;
        if (st.page !== 'run' && data.value.defs.some(isRunning)) void props.overview.refresh();
        if (st.page === 'agent' && st.tab === 'runs' && st.runs.some(isRunning)) void refreshDetail();
      }, 2000);
    });
    onBeforeUnmount(() => { clearInterval(timer); detailRevision++; });
    // the bell (core/notify.js) opens a run on its results: '<agent>/<run>' in app.agentRunOpen
    function jumpToRun() {
      const v = app.agentRunOpen;
      if (!v) return;
      app.agentRunOpen = '';
      const [id, run] = v.split('/');
      openRun({ id, run });
      st.tab = 'artifacts';
    }
    onMounted(jumpToRun);
    watch(() => app.agentRunOpen, jumpToRun);
    // Merge permissions from an approval while keeping removals made in the form.
    watch(saved, (def, previous) => {
      if (st.page !== 'agent' || !def || def.id !== previous?.id) return;
      const removed = new Set(previous.always.filter(item => !st.draft.always.includes(item)));
      st.draft.always = def.always.filter(item => !removed.has(item));
    });

    async function action(route, body, done) {
      if (st.busy) return;
      st.busy = true;
      st.error = '';
      st.notice = '';
      try {
        const result = await arRequest(route, { body });
        await props.overview.refresh();
        if (done) done(result);
        if (result.started?.some(item => !item.ok)) st.error = result.started.filter(item => !item.ok).map(item => item.message || tr('error')).join(' · ');
        if (route === '/playbook') await refreshDetail();
        else if (st.page !== 'list') void refreshDetail();
      } catch (e) { st.error = e.message; }
      finally { st.busy = false; }
    }
    function answerPlaybook(agent, entry, answer) {
      return action('/playbook', { agent, entry, answer }, () => { st.removingEntry = ''; });
    }
    // T-QBSY: Läufe · Aufträge — on/off of a job from the list: the job as it is in its file, only `on` flipped
    async function toggleJob(def) {
      try { const r = await arRequest('/def', { query: { id: def.id } }); await action('/def', { was: def.id, def: { ...r.def, on: !r.def.on } }); }
      catch (e) { st.error = e.message; }
    }
    const agentNames = computed(() => (data.value.agents || []).map(a => (typeof a === 'string' ? a : a.name)).filter(Boolean));
    // another page asked for a view (Trinity › „Braucht dich“ › missed runs: the jobs)
    function takeView() { if (app.agentRunsView) { st.view = app.agentRunsView; app.agentRunsView = ''; if (st.page !== 'list') backToList(); } }
    onMounted(takeView);
    watch(() => app.agentRunsView, takeView);
    // T-QBSY: who a job starts — one agent, or an agent team ('team:<id>', its roles one after the other)
    const roleValue = computed(() => st.draft?.team ? 'team:' + st.draft.team : st.draft?.agent || '');
    function setRole(v) { if (v.startsWith('team:')) { st.draft.team = v.slice(5); st.draft.agent = ''; st.draft.runsOn = { ...st.draft.runsOn, where: 'here' }; } else { st.draft.team = ''; st.draft.agent = v; } }
    function save() {
      if (st.formatDraft) return;
      const { id, agent, team, ai, model, on, triggers, mcp, mcpMay, skills, keys, deliver, artifacts,
        may, minutes, usd, perDay, loopGuard, memory, always, runsOn, store, notifyOn } = st.draft;
      const badTrigger = triggers.findIndex(item => ['schedule', 'event', 'source'].includes(item.kind) && !item.spec.trim());
      const badArtifact = artifacts.findIndex(item => !item.name.trim() || (item.how === 'format' && !item.format));
      if (badTrigger >= 0 || badArtifact >= 0) {
        st.triggerEdit = badTrigger;
        st.artifactEdit = badArtifact;
        st.error = tr('completeFields');
        return;
      }
      if (st.skillsOnly && !skills.length) {
        st.error = tr('pickSkill');
        return;
      }
      if (runsOn.where === 'runner' && !runsOn.group && !runsOn.runner) {
        st.error = t('arl.err.runs-on');
        return;
      }
      const task = st.draft.task + (st.reportText.trim() ? '\n\n' + reportMarker + '\n## report.md\n\n' + st.reportText.trim() : '');
      const def = { id, agent, team, ai, model, on, triggers, mcp, mcpMay, skills, keys, deliver, artifacts,
        may, minutes, usd, perDay, loopGuard, memory, always, task, runsOn, store, notifyOn };
      return action('/def', { was: st.creating ? null : st.id, def }, result => {
        st.creating = false;
        st.id = result.id;
        st.draft.file = result.file;
        st.notice = tr('saved');
        // on a Runner: registered on the internal (or why not); a new webhook address comes only now
        if (result.runner && !result.runner.ok && result.runner.message) st.error = result.runner.message;
        if (result.runner?.webhookUrl && st.runners) st.runners.webhooks = { ...st.runners.webhooks, [result.id]: result.runner.webhookUrl };
        if (result.runner) void loadRunners();
      });
    }

    return { roleValue, setRole, toggleJob, agentNames, cloudPlaces, st, data, missed, taskDelivery, storageName, way, toggleStore,
      triggers, schedules, capabilities, artifactKinds, artifactPresets, deliveryTargets, tr, kindLabel, t, num, dollars, duration, elapsed, when, localDateTime, fileUrl,
      statusOf, statusText, aiName, markModel, eventLabel, triggerLabel, summary, splitSpec, setSchedule, setEvent, scheduleType, scheduleValue, internalTrigger, addTrigger, removeRow,
      picks, toggle, setSkills, openMcp, cycle, toggleTask, setTask, formatName, formatUsers, findFormat, addArtifact, applyFormat, editReport, startFormat, saveFormat,
      backToList, openAgent, openRun, backFromRun, action, save,
      openPlaybook, answerPlaybook, playbookEntries, playbookCount, playbookDate,
      runPlace, places, targetRunners, needs, webhookUrl, groupLabel, setPlace, setTarget, copyText, isCloud, cloudCheck, cloudSetup, cloudTransfer, has, cloudHookHint, toTeam };
  },
  template: `
  <section class="ar-view">
    <p v-if="st.error || st.detailError || overview.error" class="err" role="alert">{{ st.error || st.detailError || overview.error }}</p>
    <p v-if="st.notice" class="hintline" role="status">{{ st.notice }}</p>
    <template v-if="st.page === 'list'">
      <div class="seg rt-seg" role="group" :aria-label="tr('runs')">
        <button v-for="v in ['runs', 'jobs']" :key="v" type="button" :aria-pressed="String(st.view === v)" @click="st.view = v">{{ tr('v.' + v) }}</button>
      </div>
      <div v-if="missed.length" class="ar-missed">
        <span><b>{{ tr(missed.length === 1 ? 'missed.one' : 'missed', { n: missed.length }) }}</b> · {{ missed.map(when).join(', ') }}</span>
        <span class="ar-actions">
          <button class="btn sm" type="button" :disabled="st.busy" @click="action('/skip', {})">{{ tr('skip') }}</button>
          <button class="btn primary sm" type="button" :disabled="st.busy" @click="action('/catchup', {})">{{ tr('catchup') }}</button>
        </span>
      </div>
      <p v-if="overview.loading" class="hintline" role="status">{{ t('ds.loading') }}</p>
      <RunTable v-else-if="st.view === 'runs'" :agents="agentNames" />
      <JobList v-else :defs="data.defs" :missed="data.missed" :busy="st.busy" :trigger-label="triggerLabel"
        @open="def => openAgent(def)" @new="openAgent()" @start="def => action('/start', { id: def.id })" @toggle="toggleJob" />
    </template>

    <template v-else-if="st.page === 'agent'">
      <button class="link ar-back" type="button" data-anleitung="runs.back" :disabled="st.busy" @click="backToList">‹ {{ tr('runs') }}</button>
      <header class="ar-head">
        <AiMark :model="markModel(st.draft)" :src="st.draft.ai" />
        <div class="ar-main">
          <h4>{{ st.creating ? tr('newTitle') : st.id }}</h4>
          <span v-if="st.tab === 'playbook'" class="hintline ar-pb-file">{{ st.playbook?.file ? tr('pb.file', { file: st.playbook.file }) : '' }}</span>
          <span v-else class="hintline">{{ [st.draft.file, aiName(st.draft.ai), st.draft.model || tr('defaultModel')].filter(Boolean).join(' · ') }}</span>
        </div>
        <span class="ar-toggle"><button class="sw" type="button" role="switch" :aria-label="tr('active')" :aria-checked="st.draft.on" :disabled="st.busy || st.tab !== 'settings'" @click="st.draft.on = !st.draft.on"></button> {{ tr('active') }}</span>
      </header>
      <div class="vtabs ar-tabs" role="tablist">
        <button type="button" class="vt" role="tab" :aria-selected="st.tab === 'settings'" :disabled="st.busy" @click="st.tab = 'settings'">{{ tr('settings') }}</button>
        <button v-if="!st.creating" type="button" class="vt" role="tab" :aria-selected="st.tab === 'runs'" :disabled="st.busy" @click="st.tab = 'runs'">{{ tr('runs') }} <small>{{ st.runs.length }}</small></button>
      </div>
      <RunRows v-if="st.tab === 'runs'" :runs="st.runs" :now="st.now" :trigger-label="triggerLabel" @open="openRun" />
      <form v-else id="ar-settings" @submit.prevent="save">
        <fieldset class="ar-form ar-settings" :disabled="st.busy">
          <section class="ar-config-section">
            <header><h4>{{ tr('who') }}</h4></header>
            <label v-if="st.creating" class="ar-field"><b>{{ tr('name') }}</b><input v-model.trim="st.draft.id" class="ar-input" data-anleitung="runs.form.name" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxlength="64" required></label>
            <div class="ar-field"><label for="ar-role">{{ tr('role') }}</label><div class="ar-column">
              <select id="ar-role" :value="roleValue" class="ar-input" data-anleitung="runs.form.agent" required @change="setRole($event.target.value)">
                <option value="">{{ tr('role') }}</option>
                <option v-if="st.draft.agent && !data.agents.some(a => a.name === st.draft.agent)" :value="st.draft.agent">{{ st.draft.agent }}</option>
                <option v-for="agent in data.agents" :key="agent.name" :value="agent.name">{{ agent.name }}</option>
                <optgroup v-if="(data.teams || []).length" :label="tr('teamsGroup')"><option v-for="w in data.teams" :key="w.id" :value="'team:' + w.id">{{ w.name }}</option></optgroup>
              </select>
              <span v-if="st.draft.team" class="hintline">{{ tr('teamHint') }}</span>
              <span class="hintline">{{ tr('roleHint') }}</span>
            </div></div>
            <div class="ar-field"><b>{{ tr('aiModel') }}</b><div class="ar-column">
              <div class="ar-actions">
                <select v-model="st.draft.ai" class="ar-input" :aria-label="tr('ai')"><option value="claude">Claude</option><option value="codex">Codex</option></select>
                <input v-model="st.draft.model" class="ar-input" :aria-label="tr('model')" :placeholder="tr('defaultModel')" maxlength="80">
              </div>
              <span v-if="data.programs[st.draft.ai] === false && st.draft.runsOn.where === 'here'" class="hintline">{{ t('arl.err.program', { ai: aiName(st.draft.ai) }) }}</span>
            </div></div>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('where.title') }}</h4></header>
            <div class="ar-config-section-body ar-where">
              <div class="ar-where-head">
                <select class="ar-input ar-where-sel" :aria-label="tr('where.title')" :value="st.draft.runsOn.where" @change="setPlace($event.target.value)">
                  <option v-for="place in places" :key="place" :value="place" :disabled="place === 'runner' && st.runners && !st.runners.connected && st.draft.runsOn.where !== 'runner'">{{ tr('where.' + place) }}</option>
                </select>
                <span class="hintline">{{ tr('where.' + st.draft.runsOn.where + 'Hint') }}</span>
              </div>
              <div class="ar-where-module">
                <template v-if="st.draft.runsOn.where === 'here'">
                  <span class="ar-where-row"><span class="ar-cell-label">{{ tr('where.ki') }}</span><span class="hintline">{{ tr('where.hereKi') }}</span></span>
                  <span class="hintline">{{ tr('where.hereFoot') }}</span>
                </template>
                <template v-if="st.draft.runsOn.where === 'runner'">
                <span v-if="st.runners && !st.runners.connected" class="hintline">{{ tr('where.notConnected') }}</span>
                <span v-else-if="st.runners && !st.runners.groups.length" class="hintline">{{ tr('where.noRunner') }}</span>
                <template v-else-if="st.runners">
                <span class="ar-where-row"><span class="ar-cell-label">{{ tr('where.target') }}</span><span class="ar-where-val">
                  <select class="ar-input" :aria-label="tr('where.target')" :value="st.draft.runsOn.runner ? '@' + st.draft.runsOn.runner : st.draft.runsOn.group" @change="setTarget($event.target.value)">
                    <optgroup :label="tr('where.groups')">
                      <option v-for="g in st.runners.groups" :key="g.id" :value="g.id">{{ groupLabel(g) }}</option>
                    </optgroup>
                    <optgroup :label="tr('where.oneRunner')">
                      <option v-for="r in st.runners.runners" :key="r.id" :value="'@' + r.name">{{ r.name }} · {{ tr('runnerState.' + r.state) }}</option>
                    </optgroup>
                  </select>
                </span></span>
                <span class="ar-where-row"><span class="ar-cell-label">{{ tr('where.ki') }}</span><span class="ar-where-val">
                  <select v-model="st.draft.runsOn.pool" class="ar-input" :aria-label="tr('where.pool')">
                    <option value="">{{ tr('where.poolOwn') }}</option>
                    <option v-if="st.draft.runsOn.pool && !st.pools.includes(st.draft.runsOn.pool)" :value="st.draft.runsOn.pool">{{ tr('where.poolOpt', { name: st.draft.runsOn.pool }) }}</option>
                    <option v-for="p in st.pools" :key="p" :value="p">{{ tr('where.poolOpt', { name: p }) }}</option>
                  </select>
                </span></span>
                </template>
                <span v-if="st.runners && st.runners.connected && needs.length" class="ar-where-row"><span class="ar-cell-label">{{ tr('where.needs').replace(/[:：]\s*$/, '') }}</span><span class="ar-where-val">
                  <span v-for="n in needs" :key="n.id" class="chip ar-need" :class="n.ok ? 'ar-need-ok' : 'ar-need-miss'" :title="n.ok ? '' : tr('where.missingOn', { list: n.missing.join(', ') || '—' })">{{ n.ok ? '✓' : '!' }} {{ n.label }}</span>
                  <span class="hintline">{{ !targetRunners.length ? tr('where.noneInGroup') : needs.every(n => n.ok) ? tr('where.allHave') : tr('where.someMiss') }}</span>
                </span></span>
                </template>
                <template v-if="isCloud">
                  <span class="ar-where-row"><span class="ar-cell-label">{{ tr(st.draft.runsOn.where === 'github' ? 'where.repo' : 'where.project') }}</span>
                    <span v-if="st.cloud && st.cloud.repo" class="ar-where-val"><code>{{ st.cloud.repo.full }}</code><span class="hintline">{{ tr('where.fromOrigin') }}</span></span>
                    <span v-else-if="st.cloud" class="hintline">{{ tr('where.noRepo.' + st.draft.runsOn.where) }}</span>
                  </span>
                  <span class="ar-where-row"><span class="ar-cell-label">{{ tr('where.access') }}</span>
                    <span class="ar-where-val">
                      <select v-model="st.draft.runsOn.access" class="ar-input ar-where-pick1" :aria-label="tr('where.access')" @change="cloudCheck">
                        <option v-for="n in [...new Set([st.draft.runsOn.access, ...st.secretNames].filter(Boolean))]" :key="n" :value="n">{{ n }}</option>
                      </select>
                      <span v-if="st.cloud && st.cloud.accessSet && !has('access-denied') && st.cloud.accessVault === 'team'" class="ar-status ar-status-done"><i></i>{{ st.cloud.webhook ? tr('where.accessTeamHook') : tr('where.accessTeam') }}</span>
                      <span v-else-if="st.cloud && st.cloud.accessSet && !has('access-denied')" class="ar-status ar-status-done"><i></i>{{ tr('where.accessHere') }}</span>
                      <span v-else-if="st.cloud && has('access-denied')" class="ar-status ar-status-failed"><i></i>{{ tr('where.accessDenied.' + st.draft.runsOn.where) }}</span>
                      <span v-else-if="st.cloud" class="ar-status ar-status-failed"><i></i>{{ tr('where.accessMissing') }}</span>
                    </span>
                  </span>
                  <span v-if="st.cloud && has('access-not-team')" class="ar-where-row"><span></span><span class="ar-where-val">
                    <button class="btn sm primary" type="button" :disabled="!!st.cloudBusy || !st.cloud.accessSet" @click="toTeam">{{ tr('where.toTeam') }}</button>
                    <span class="hintline" style="flex-basis:100%">{{ tr('where.toTeamHint') }}</span>
                  </span></span>
                  <span class="ar-where-row"><span class="ar-cell-label">{{ tr('where.ki') }}</span>
                    <span v-if="st.draft.runsOn.where === 'github'" class="ar-where-val ar-column">
                      <select v-model="st.draft.runsOn.pool" class="ar-input ar-where-pick1" :aria-label="tr('where.ki')">
                        <option value="">{{ tr('where.kiOwn') }}</option>
                        <option v-if="st.draft.runsOn.pool && !st.pools.includes(st.draft.runsOn.pool)" :value="st.draft.runsOn.pool">{{ tr('where.kiPool', { name: st.draft.runsOn.pool }) }}</option>
                        <option v-for="p in st.pools" :key="p" :value="p">{{ tr('where.kiPool', { name: p }) }}</option>
                      </select>
                      <span class="hintline">{{ st.draft.runsOn.pool ? tr('where.kiPoolHint') : tr('where.kiOwnHint') }}</span>
                      <span v-if="st.draft.runsOn.pool && has('not-connected')" class="hintline">{{ tr('where.notConnected') }}</span>
                    </span>
                    <span v-else class="hintline">{{ tr('where.kiAzure') }}</span>
                  </span>
                  <span class="ar-where-row"><span class="ar-cell-label">{{ tr('where.file') }}</span>
                    <span v-if="st.cloud" class="ar-where-val ar-column">
                      <span class="ar-where-val"><code>{{ st.cloud.file }}</code>
                        <span v-if="st.cloud.current && st.cloud.committed && st.cloud.remote" class="ar-status ar-status-done"><i></i>{{ tr('where.fileThere', { place: tr('where.' + st.draft.runsOn.where) }) }}</span>
                        <span v-else-if="st.cloud.current && st.cloud.committed" class="ar-status ar-status-waiting"><i></i>{{ tr('where.filePush') }}</span>
                        <button v-if="!st.cloud.current || !st.cloud.committed" class="btn sm" type="button" :disabled="!!st.cloudBusy || has('engine')" @click="cloudSetup">{{ st.cloud.local ? tr('where.fileRewrite') : tr('where.fileWrite') }}</button>
                      </span>
                      <span v-if="has('engine')" class="hintline">{{ tr('where.engineMissing') }}</span>
                      <span v-if="st.draft.triggers.some(x => x.kind === 'schedule')" class="hintline">{{ tr('where.schedHint', { place: tr('where.' + st.draft.runsOn.where) }) }}</span>
                    </span>
                  </span>
                  <span class="ar-where-row"><span></span><span class="ar-where-val"><button class="link" type="button" @click="cloudCheck">{{ tr('where.check') }}</button><span v-if="st.cloudSay" class="hintline">{{ st.cloudSay }}</span></span></span>
                </template>
              </div>
            </div>
            <p v-if="st.draft.runsOn.where === 'runner'" class="hintline ar-config-section-body">{{ tr('where.foot') }}</p>
          </section>
          <section class="ar-config-section">
            <header><h4><label for="ar-task">{{ tr('task') }}</label></h4></header>
            <div class="ar-config-section-body"><textarea id="ar-task" v-model="st.draft.task" class="ar-input ar-area" data-anleitung="runs.form.task" rows="3"></textarea></div>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('when') }}</h4><span class="hintline">{{ tr('multiple') }}</span></header>
            <div class="ar-config-section-body ar-config-list">
              <div v-for="(item, i) in st.draft.triggers" :key="i" class="ar-trigger-row">
                <b class="ar-cell-label">{{ tr('trigger.' + item.kind) }}</b>
                <template v-if="st.triggerEdit === i">
                  <div class="ar-actions">
                    <template v-if="item.kind === 'schedule'">
                      <select class="ar-input" data-anleitung="runs.form.schedule.kind" :aria-label="tr('pick.schedule')" :value="splitSpec(item.spec)[0]" @change="setSchedule(item, $event.target.value, schedules[$event.target.value])">
                        <option v-for="(_, kind) in schedules" :key="kind" :value="kind">{{ tr('pick.' + kind) }}</option>
                      </select>
                      <input :key="splitSpec(item.spec)[0]" class="ar-input" data-anleitung="runs.form.schedule.value" :aria-label="tr('pick.' + splitSpec(item.spec)[0])"
                        :type="scheduleType(item)" :min="scheduleType(item) === 'number' ? 5 : undefined" :max="scheduleType(item) === 'number' ? 10080 : undefined"
                        :value="scheduleValue(item)" required @input="setSchedule(item, splitSpec(item.spec)[0], $event.target.value)">
                    </template>
                    <template v-else-if="item.kind === 'event'">
                      <select class="ar-input" :aria-label="tr('pick.event')" :value="splitSpec(item.spec)[0]" required @change="setEvent(item, $event.target.value, splitSpec(item.spec)[1])">
                        <option value="">{{ tr('pick.event') }}</option>
                        <option v-if="item.spec && !data.events.some(e => e.id === splitSpec(item.spec)[0])" :value="splitSpec(item.spec)[0]">{{ splitSpec(item.spec)[0] }}</option>
                        <option v-for="event in data.events" :key="event.id" :value="event.id">{{ eventLabel(event.id) }}</option>
                      </select>
                      <label>{{ tr('count') }} <input class="ar-input ar-number" type="number" min="1" :value="splitSpec(item.spec)[1]" @input="setEvent(item, splitSpec(item.spec)[0], $event.target.value)"></label>
                    </template>
                    <select v-else-if="item.kind === 'source'" v-model="item.spec" class="ar-input" :aria-label="tr('trigger.source')" required>
                      <option value="">{{ tr('trigger.source') }}</option>
                      <option v-if="item.spec && !data.sources.some(s => s.hook === item.spec)" :value="item.spec">{{ item.spec }}</option>
                      <option v-for="source in data.sources" :key="source.id" :value="source.hook">{{ source.name || source.id }}</option>
                    </select>
                    <input v-else-if="item.kind !== 'webhook'" v-model="item.spec" class="ar-input" :aria-label="tr('trigger.' + item.kind)" maxlength="120">
                    <span v-if="internalTrigger(item)" class="hintline">{{ item.kind === 'webhook' ? tr('webhook.needsRunner') : tr('internal') }}</span>
                    <span v-else-if="item.kind === 'webhook'" class="hintline">{{ cloudHookHint || (webhookUrl ? tr('webhook.secret') : tr('webhook.afterSave')) }}</span>
                  </div>
                  <label v-if="item.kind === 'source'" class="ar-column"><span class="hintline">{{ tr('onlyWhen') }}</span><input v-model="item.when" class="ar-input ar-mono" maxlength="2000" placeholder="neu.some(m => /Fehler/.test(m.betreff))"></label>
                  <span v-else></span>
                </template>
                <template v-else>
                  <div class="ar-main"><b>{{ triggerLabel(item) }}</b><span v-if="internalTrigger(item)" class="hintline">{{ item.kind === 'webhook' ? tr('webhook.needsRunner') : tr('internal') }}</span>
                    <template v-else-if="item.kind === 'webhook'">
                      <span v-if="webhookUrl" class="ar-webhook"><code class="ar-mono">{{ webhookUrl }}</code><button class="btn sm" type="button" @click="copyText(webhookUrl)">{{ tr('webhook.copy') }}</button></span>
                      <span class="hintline">{{ cloudHookHint ? cloudHookHint + (webhookUrl ? ' ' + tr('webhook.secret') : '') : webhookUrl ? tr('webhook.secret') : tr('webhook.afterSave') }}</span>
                    </template>
                  </div>
                  <div><template v-if="item.kind === 'source' && item.when"><span class="hintline">{{ tr('onlyWhen') }}</span> <code>{{ item.when }}</code></template></div>
                </template>
                <div class="ar-actions">
                  <button class="btn sm" type="button" :data-anleitung="st.triggerEdit === i ? 'runs.form.trigger.done' : null" @click="st.triggerEdit = st.triggerEdit === i ? -1 : i">{{ tr(st.triggerEdit === i ? 'done' : 'edit') }}</button>
                  <button class="btn sm" type="button" @click="removeRow('triggers', 'triggerEdit', i)">{{ tr('remove') }}</button>
                </div>
              </div>
              <div class="ar-trigger-row"><b class="ar-cell-label">{{ tr('pick.manual') }}</b><div class="ar-main"><b>{{ tr('manualStart') }}</b><span class="hintline">{{ tr('manualAlways') }}</span></div></div>
            </div>
            <div class="ar-config-section-body ar-actions"><span class="hintline">{{ tr('addTrigger') }}</span>
              <button v-for="kind in triggers" :key="kind" class="chip" type="button" :data-anleitung="'runs.form.add.' + kind" :disabled="st.draft.triggers.length >= 20" @click="addTrigger(kind)">{{ tr('pick.' + kind) }}</button>
            </div>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('with') }}</h4></header>
            <div class="ar-field"><b>{{ t('mcp.title') }}</b><div class="ar-column">
              <div class="ar-actions">
                <button v-for="item in picks(data.mcp.filter(s => s.id !== 'trinity'), st.draft.mcp)" :key="item.id" class="chip" type="button" :aria-pressed="st.draft.mcp.includes(item.id)" @click="toggle(st.draft.mcp, item.id)">{{ st.draft.mcp.includes(item.id) ? '✓ ' : '' }}{{ item.id }}{{ item.name && item.name !== item.id ? ' · ' + item.name : '' }}</button>
                <span class="chip ar-fixed">✓ {{ tr('mcpAlways') }}</span>
              </div>
              <span class="hintline">{{ tr('mcpHint') }} <a href="#" class="link" @click.prevent="openMcp">{{ tr('mcpNew') }}</a></span>
            </div></div>
            <div class="ar-field"><b>{{ tr('skills') }}</b><div class="ar-column">
              <div class="seg" role="radiogroup" :aria-label="tr('skills')">
                <button type="button" role="radio" :aria-checked="!st.skillsOnly" @click="setSkills(false)">{{ tr('skillsAll') }}</button>
                <button type="button" role="radio" :aria-checked="st.skillsOnly" @click="setSkills(true)">{{ tr('skillsOnly') }}</button>
              </div>
              <div v-if="st.skillsOnly" class="ar-actions">
                <button v-for="item in picks(data.skills, st.draft.skills)" :key="item.id" type="button" class="chip" :title="item.description" :aria-pressed="st.draft.skills.includes(item.id)" @click="toggle(st.draft.skills, item.id)">{{ st.draft.skills.includes(item.id) ? '✓ ' : '' }}{{ item.id }}</button>
              </div>
            </div></div>
            <div class="ar-field"><b>{{ tr('keys') }}</b><div class="ar-column">
              <div class="ar-actions">
                <button v-for="item in picks(data.keys.map(k => ({ id: k.name })), st.draft.keys)" :key="item.id" class="chip ar-mono" type="button" :aria-pressed="st.draft.keys.includes(item.id)" @click="toggle(st.draft.keys, item.id)">{{ st.draft.keys.includes(item.id) ? '✓ ' : '' }}{{ item.id }}</button>
              </div>
              <span class="hintline">{{ tr('keysHint') }}</span>
              <span v-if="isCloud && st.cloud && (st.cloud.missing.length || st.cloud.notAllowed.length)" class="ar-where-val ar-where-secrets">
                <span class="hintline">{{ tr('where.secretsFor', { place: tr('where.' + st.draft.runsOn.where) }) }}</span>
                <template v-for="n in st.cloud.missing" :key="n">
                  <span class="chip ar-need ar-need-miss">! {{ tr('where.secretMissing', { name: n, place: tr('where.' + st.draft.runsOn.where) }) }}</span>
                  <button class="btn sm primary" type="button" :disabled="!!st.cloudBusy" @click="cloudTransfer(n)">{{ tr('where.transfer', { place: tr('where.' + st.draft.runsOn.where) }) }}</button>
                </template>
                <span v-if="st.cloud.notAllowed.length" class="hintline">{{ tr('where.notAllowed', { place: tr('where.' + st.draft.runsOn.where), list: st.cloud.notAllowed.join(', ') }) }}</span>
              </span>
            </div></div>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('artifacts') }}</h4></header>
            <div class="ar-config-section-body ar-config-list">
              <div class="ar-art-row ar-art-head ar-cell-label"><span>{{ tr('name') }}</span><span>{{ tr('format.kind') }}</span><span>{{ tr('artifact.how') }}</span><span>{{ tr('required') }}</span><span></span></div>
              <div class="ar-art-row">
                <b class="ar-mono">report.md</b><span class="chip">{{ tr('kind.markdown') }}</span>
                <span><span class="ag-tag">{{ tr('artifact.format') }}</span> {{ formatName('laufbericht') }} <span class="hintline">· {{ tr('format.builtin') }}</span></span>
                <span>{{ tr('alwaysShort') }}</span>
                <button class="btn sm" type="button" :aria-expanded="st.reportEdit" @click="editReport">{{ tr('adapt') }}</button>
                <div v-if="st.reportEdit" class="ar-edit-row ar-column">
                  <label class="ar-column">{{ tr('format.text') }}<textarea v-model="st.reportText" :placeholder="findFormat('laufbericht')?.text" class="ar-input ar-area" rows="5"></textarea></label>
                </div>
              </div>
              <div v-for="(item, i) in st.draft.artifacts" :key="i" class="ar-art-row" :class="{ 'ar-art-html': item.kind === 'html' }">
                <b class="ar-mono">{{ item.name || '—' }}</b>
                <span class="chip">{{ kindLabel(item.kind) }}</span>
                <span><span class="ag-tag">{{ tr('artifact.' + item.how) }}</span> {{ item.how === 'format' ? formatName(item.format) : item.how === 'own' ? item.text : '' }}
                  <span v-if="item.how === 'format' && formatUsers(item.format)" class="hintline">
                    · {{ tr('format.used', { list: formatUsers(item.format) }) }}
                  </span>
                  <a v-if="item.how === 'own' && item.text.trim()" class="link" href="#" @click.prevent="startFormat(item)">{{ tr('format.fromOwn') }}</a>
                </span>
                <button type="button" class="sw" role="switch" :aria-label="tr('required') + ' · ' + item.name" :aria-checked="item.required" @click="item.required = !item.required"></button>
                <div class="ar-actions">
                  <button class="btn sm" type="button" @click="st.artifactEdit = st.artifactEdit === i ? -1 : i">{{ tr(st.artifactEdit === i ? 'done' : 'edit') }}</button>
                  <button class="btn sm" type="button" @click="removeRow('artifacts', 'artifactEdit', i)">{{ tr('remove') }}</button>
                </div>
                <div v-if="st.artifactEdit === i" class="ar-edit-row ar-column">
                  <div class="ar-actions">
                    <input v-model.trim="item.name" class="ar-input ar-mono" :aria-label="tr('name')" maxlength="120" required>
                    <select v-model="item.kind" class="ar-input" :aria-label="tr('format.kind')"><option v-if="!artifactKinds.includes(item.kind)" :value="item.kind">{{ kindLabel(item.kind) }}</option><option v-for="kind in artifactKinds" :key="kind" :value="kind">{{ tr('kind.' + kind) }}</option></select>
                    <select v-model="item.how" class="ar-input" :aria-label="tr('artifact.how')"><option v-for="how in ['format', 'own', 'asis']" :key="how" :value="how">{{ tr('artifact.' + how) }}</option></select>
                  </div>
                  <select v-if="item.how === 'format'" v-model="item.format" class="ar-input" :aria-label="tr('artifact.format')" required @change="applyFormat(item)">
                    <option value="">{{ tr('artifact.format') }}</option>
                    <option v-for="format in data.formats" :key="format.id" :value="format.id">{{ formatName(format.id) }}</option>
                  </select>
                  <input v-if="item.how === 'own'" v-model="item.text" class="ar-input ar-area" :aria-label="tr('artifact.own')" maxlength="2000">
                </div>
                <div v-if="st.formatDraft?.item === item" class="ar-edit-row">
                  <FormatFields :draft="st.formatDraft.format" :no-files="true" />
                  <div class="ar-actions ar-config-section-body">
                    <button class="btn primary sm" type="button" @click="saveFormat($event)">{{ tr('save') }}</button>
                    <button class="btn sm" type="button" @click="st.formatDraft = null">{{ tr('cancel') }}</button>
                  </div>
                </div>
              </div>
            </div>
            <div class="ar-config-section-body ar-actions"><span class="hintline">{{ tr('artifact.add') }}</span>
              <button v-for="preset in artifactPresets" :key="preset" type="button" class="chip" :disabled="st.draft.artifacts.length >= 30" @click="addArtifact(preset)">{{ tr('artifact.' + preset) }}</button>
            </div>
            <p class="hintline ar-config-section-body">{{ tr('artifact.hint') }}</p>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('may') }}</h4></header>
            <div class="ar-config-section-body ar-actions">
              <button v-for="key in capabilities" :key="key" class="chip" :class="'ar-permission-' + st.draft.may[key]" type="button" @click="cycle(st.draft.may, key, 'off')">{{ tr('cap.' + key) }} · {{ tr('perm.' + st.draft.may[key]) }}</button>
              <span class="chip ar-permission-off">{{ tr('cap.push') }} · {{ tr('never') }}</span>
            </div>
            <div v-if="st.draft.mcp.length" class="ar-config-section-body ar-actions">
              <span class="hintline">{{ tr('mcpPermissions') }}</span>
              <button v-for="id in st.draft.mcp" :key="id" class="chip" :class="'ar-permission-' + (st.draft.mcpMay[id] || 'on')" type="button" @click="cycle(st.draft.mcpMay, id, 'on')">{{ id }} · {{ tr('perm.' + (st.draft.mcpMay[id] || 'on')) }}</button>
            </div>
            <p v-if="st.draft.ai === 'codex'" class="hintline ar-config-section-body">{{ tr('codex') }}</p>
            <div v-if="st.draft.always.length" class="ar-field"><b>{{ tr('always') }}</b>
              <ul class="ar-always">
                <li v-for="(item, i) in st.draft.always" :key="item"><code class="ar-code">{{ item }}</code><button class="btn sm" type="button" @click="st.draft.always.splice(i, 1)">{{ tr('remove') }}</button></li>
              </ul>
            </div>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('deliver') }}</h4></header>
            <div class="ar-config-section-body ar-deliver-row">
              <b class="ar-deliver-label">{{ tr('sp.storeIn') }}</b>
              <div class="ar-actions">
                <button v-for="s in (st.storages?.storages || [])" :key="s.id" type="button" class="chip" :aria-pressed="String(st.draft.store.includes(s.id))" @click="toggleStore(s.id)">{{ st.draft.store.includes(s.id) ? '✓ ' : '' }}{{ storageName(s.id) }}</button>
                <span v-if="(st.storages?.soon || []).includes('github')" class="chip ar-chip-off" aria-disabled="true">GitHub · {{ tr('where.soon') }}</span>
              </div>
              <span class="hintline ar-deliver-wide">{{ tr('sp.storeHint') }}</span>
            </div>
            <div class="ar-config-section-body ar-deliver-row">
              <b class="ar-deliver-label">{{ tr('sp.passOn') }}</b>
              <div class="ar-actions">
              <button type="button" class="chip" :aria-pressed="taskDelivery !== undefined" @click="toggleTask">{{ taskDelivery !== undefined ? '✓ ' : '' }}{{ tr('deliver.task') }}</button>
              <select v-if="taskDelivery !== undefined" class="ar-input" :aria-label="tr('deliver.taskType')" :value="taskDelivery" @change="setTask($event.target.value)">
                <option value="">{{ tr('defaultType') }}</option>
                <option v-if="taskDelivery && !st.taskTypes.some(kind => kind.id === taskDelivery)" :value="taskDelivery">{{ taskDelivery }}</option>
                <option v-for="kind in st.taskTypes" :key="kind.id" :value="kind.id">{{ kind.name }}</option>
              </select>
              <button v-for="target in deliveryTargets" :key="target" type="button" class="chip" :aria-pressed="st.draft.deliver.includes(target)" @click="toggle(st.draft.deliver, target)">{{ st.draft.deliver.includes(target) ? '✓ ' : '' }}{{ tr('deliver.' + target) }}<template v-if="target === 'channel'"> · {{ tr('later') }}</template></button>
              </div>
            </div>
            <p v-if="way" class="hintline ar-config-section-body">{{ way }}</p>
            <p class="hintline ar-config-section-body">{{ tr('deliverHint') }}</p>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('res.notifyOn') }}</h4></header>
            <div class="ar-config-section-body ar-actions" role="group" :aria-label="tr('res.notifyOn')">
              <button v-for="when in ['results', 'always', 'never']" :key="when" type="button" class="chip" :data-anleitung="'runs.form.notify.' + when" :aria-pressed="(st.draft.notifyOn || 'results') === when" @click="st.draft.notifyOn = when">{{ (st.draft.notifyOn || 'results') === when ? '✓ ' : '' }}{{ tr('res.notifyOn.' + when) }}</button>
            </div>
            <p class="hintline ar-config-section-body">{{ tr('res.notifyOnHint') }}</p>
          </section>
          <section class="ar-config-section">
            <header><h4>{{ tr('limitsMemory') }}</h4></header>
            <div class="ar-config-section-body ar-actions">
              <label><input v-model.number="st.draft.minutes" class="ar-input ar-number" type="number" min="1" max="600" step="any" required> {{ tr('minuteUnit') }}</label>
              <label><input v-model.number="st.draft.usd" class="ar-input ar-number" type="number" min="0.01" max="1000" step="any" required> {{ tr('perRun') }}</label>
              <label><input v-model.number="st.draft.perDay" class="ar-input ar-number" type="number" min="0" max="1000" required> {{ tr('perDay') }}</label>
              <span class="ar-toggle"><button class="sw" type="button" role="switch" aria-label="Loop-Guard" :aria-checked="st.draft.loopGuard" @click="st.draft.loopGuard = !st.draft.loopGuard"></button> Loop-Guard</span>
              <span class="ar-toggle"><button class="sw" type="button" role="switch" :aria-label="tr('memory')" :aria-checked="st.draft.memory" @click="st.draft.memory = !st.draft.memory"></button> {{ tr('memory') }}</span>
            </div>
          </section>
          <div class="ar-actions">
            <button class="btn primary" type="submit" data-anleitung="runs.form.save" :disabled="!!st.formatDraft">{{ tr('save') }}</button>
            <button class="btn" type="button" :disabled="st.creating" @click="action('/test', { id: st.id }, openRun)">{{ tr('testNow') }}</button>
            <button v-if="!st.creating && !st.removing" class="btn" type="button" @click="st.removing = true">{{ tr('delete') }}</button>
          </div>
          <div v-if="st.removing" class="ar-missed">
            <span>{{ tr('deleteQuestion', { agent: st.id }) }}</span>
            <div class="ar-actions">
              <button class="btn sm" type="button" @click="st.removing = false">{{ tr('cancel') }}</button>
              <button class="btn sm" type="button" @click="action('/def/remove', { id: st.id }, backToList)">{{ tr('delete') }}</button>
            </div>
          </div>
        </fieldset>
      </form>
    </template>

    <AgentRunPage v-else :key="st.id + '/' + st.runId" :id="st.id" :run="st.runId" :tab="st.tab" :trigger-label="triggerLabel"
      :back-label="st.id + ' · ' + tr('runs')" @back="backFromRun" @changed="overview.refresh()" />
  </section>`,
};
