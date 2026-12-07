import { reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/markdown.js';
import { platform } from '../core/platform.js';
import AgentResults from './AgentResults.js';
import { openText, arText } from '../core/agent-runs.js';
import RunTable from './RunTable.js';
import JobList from './JobList.js';
import { plainTrigger } from './agent-run-bits.js';

/**
 * internal: agents and runs of a project (task T-AL6J, design entwicklung/design/agent-laeufe-internal.html parts 1–4,
 * contract 1.52 A16; engine lib/platform-agent-runs.js). In Projekt › Puzzles › Agents of a project of others, to read:
 * its background agents with where they run, the last runs from every place (Runners of the internal and, when the agent
 * stores into „internal · Team“, people's machines), and a run's page with Bericht, Ablauf and Artifacts. An agent on a
 * Runner can be started from here by the project's team. The page „Runner“ opens the same run page (PlatformAgentRun).
 */
const when = v => (v ? new Date(v).toLocaleString(I18n.state.lang || undefined, { dateStyle: 'short', timeStyle: 'short' }) : '');
const minutes = ms => (ms ? (Math.round(ms / 6000) / 10).toLocaleString(I18n.state.lang || undefined) + ' Min' : '');
const dollars = n => (typeof n === 'number' ? n.toLocaleString(I18n.state.lang || undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $' : '');
const OPEN = ['queued', 'running', 'ask'];
// an error of a decision in words (an unknown one as „server“)
const errKey = e => (['not-in-team', 'unreachable', 'server', 'missing', 'result', 'result-closed', 'invalid', 'not-connected'].includes(e) ? e : 'server');
const STATUS_CLASS = { queued: 'queued', running: 'running', ask: 'waiting', done: 'done', incomplete: 'incomplete', failed: 'failed', stopped: 'stopped' };
export function placeText(r) {
  if (r.target && r.target.place) return t('par.onMachine', { name: (r.by && r.by.name) || r.ranOn || '—' });
  if (r.ranOn) return t('par.onRunner', { name: r.ranOn });
  return r.target && r.target.runner ? t('par.waitsRunner', { name: r.target.runner }) : t('par.waitsGroup', { group: (r.target && r.target.group) || '—' });
}
export function runLine(r) {
  return [t('rn.trigger.' + r.trigger.kind) + (r.trigger.kind === 'manual' && r.by ? ' (' + r.by.name + ')' : r.trigger.spec ? ' ' + r.trigger.spec : ''), placeText(r), minutes(r.durationMs), dollars(r.cost)].filter(Boolean).join(' · ');
}

/**
 * T-QBSY: a run of the server as a row of the runs table (RunTable.js), the same columns as in the workbench. „ask“ is the
 * workbench's „waiting“; where: a Runner, or the place of a person's machine (here, github, azure) for a reported run.
 */
export function rowOfServer(r) {
  const tg = r.target || {};
  const start = r.started || r.created || '';
  return { id: r.id, run: r.id, job: r.agent || '', kind: 'agent', agent: r.agent || '', team: '', title: r.summary || '', task: '',
    status: r.status === 'ask' ? 'waiting' : r.status, start, end: r.finished || '', updated: r.finished || start,
    minutes: r.durationMs ? Math.round(r.durationMs / 6000) / 10 : null, usd: typeof r.cost === 'number' ? r.cost : null,
    trigger: (r.trigger && r.trigger.kind) || 'manual', where: tg.place ? (tg.place === 'local' ? 'here' : tg.place) : 'runner',
    branch: '', approvalsOpen: r.status === 'ask' ? 1 : 0, resultsOpen: (r.results && r.results.open) || 0, partOf: '' };
}

/** One run's page: Bericht, Ablauf, Artifacts — from the server. */
export const PlatformAgentRun = {
  components: { AgentResults },
  props: { run: { type: String, required: true }, tab: { type: String, default: 'report' } },
  emits: ['back', 'changed'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', data: null, tab: props.tab, busy: false, msg: '', ask: null, projects: [], target: '', title: '', write: '' });
    async function load() {
      const r = await api.platformAgentRun(props.run).catch(() => ({ ok: false, error: 'unreachable' }));
      st.loading = false;
      if (!r.ok) { st.error = r.error || 'x'; return; }
      st.error = ''; st.data = r;
    }
    let timer;
    onMounted(() => { load(); timer = setInterval(() => { if (st.data && OPEN.includes(st.data.run.status)) load(); }, 10000); });
    onBeforeUnmount(() => clearInterval(timer));
    watch(() => props.run, () => { st.loading = true; st.tab = 'report'; load(); });
    const report = computed(() => (st.data && st.data.report ? mdToHtml(st.data.report) : ''));
    const diff = computed(() => (st.data?.files || []).find(f => f.path === 'diff.patch'));
    const artifacts = computed(() => (st.data?.files || []).filter(f => f.path !== 'diff.patch'));
    const fileUrl = f => api.platformAgentRunFile(props.run, f.name);
    const isImage = f => /\.(png|jpe?g|gif|webp)$/i.test(f.path);
    const size = n => (n > 1024 * 1024 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    // 1.62 Ergebnisse von Agents: the cards on top of the Artifacts, decided on the server
    const results = computed(() => st.data?.resultItems || []);
    const openResults = computed(() => results.value.filter(x => x.state === 'open').length);
    const resultFile = name => api.platformAgentRunFile(props.run, name);
    async function decide(item, how) {
      if (how === 'task') return ask(item);
      st.busy = true; st.msg = '';
      const r = await api.platformAgentResult(props.run, item.id, how).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (!r.ok) { st.msg = t('arl.err.' + errKey(r.error)); return; }
      await load(); emit('changed');
    }
    // „Als Aufgabe anlegen“: which project's board (and repo), the title; where it lands follows Projekt › Repo of that project
    async function ask(item) {
      Object.assign(st, { ask: item, target: st.data.run.project, title: (item.task && item.task.title) || item.title, write: '' });
      try { const r = await api.platformProjects(); st.projects = (r.projects || []).filter(p => !p.local).map(p => ({ id: p.id, name: p.name })); } catch { st.projects = []; }
      if (!st.projects.some(p => p.id === st.target)) st.projects.unshift({ id: st.target, name: st.target });
      await whereTo();
    }
    async function whereTo() {
      st.write = '';
      try { const r = await api.platformRepo(st.target); st.write = r.connected ? (r.repo && r.repo.write) || 'off' : 'none'; } catch { st.write = 'none'; }
    }
    const targetName = computed(() => (st.projects.find(p => p.id === st.target) || {}).name || st.target);
    async function makeTask() {
      const item = st.ask; if (!item) return;
      st.busy = true; st.msg = '';
      const r = await api.platformAgentResultTask(props.run, item.id, { project: st.target, title: st.title }).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (!r.ok) { st.msg = t('arl.err.' + errKey(r.error)); return; }
      st.ask = null;
      st.msg = r.task ? t('arl.ui.res.made', { task: r.task, project: targetName.value }) : t('arl.ui.res.madeWait', { project: targetName.value });
      await load(); emit('changed');
    }
    function openTask(item) { Object.assign(platform, { tab: 'projects', project: item.taskProject || st.data.run.project, projectBack: 'tasks' }); }
    return { st, t, report, diff, artifacts, fileUrl, isImage, size, when, runLine, STATUS_CLASS, results, openResults, resultFile, decide, makeTask, whereTo, targetName, openTask };
  },
  template: `
  <section class="ar-view par-run">
    <button class="link ar-back" type="button" @click="$emit('back')">‹ {{ t('par.back') }}</button>
    <p v-if="st.loading" class="hintline">{{ t('rpx.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('par.err.' + (['missing', 'unreachable'].includes(st.error) ? st.error : 'x')) }}</p>
    <template v-else>
      <header class="ar-head par-head">
        <div class="ar-main">
          <h4>{{ st.data.run.agent }} · {{ when(st.data.run.started || st.data.run.created) }}</h4>
          <span class="ar-status" :class="'ar-status-' + (STATUS_CLASS[st.data.run.status] || 'idle')"><i></i>{{ t('rn.status.' + st.data.run.status) }}</span>
          <span class="hintline">{{ runLine(st.data.run) }}</span>
        </div>
        <a v-if="diff" class="btn sm" :href="fileUrl(diff)" download="diff.patch">{{ t('par.diff') }}</a>
      </header>
      <p v-if="st.data.run.filesGone" class="hintline">{{ t('par.gone.' + st.data.run.filesGone) }}</p>
      <div class="vtabs ar-tabs" role="tablist">
        <button v-for="tab in ['report', 'flow', 'artifacts']" :key="tab" class="vt" type="button" role="tab" :aria-selected="String(st.tab === tab)" @click="st.tab = tab">{{ t('par.tab.' + tab) }} <small v-if="tab === 'artifacts'">{{ openResults ? t('arl.ui.res.tabOpen', { n: openResults }) : artifacts.length + results.length }}</small></button>
      </div>
      <div v-if="st.tab === 'report'">
        <article v-if="report" class="ar-markdown markdown" v-html="report"></article>
        <p v-else class="hintline">{{ st.data.run.summary || t('par.noReport') }}</p>
      </div>
      <ol v-else-if="st.tab === 'flow'" class="par-steps">
        <li v-if="!st.data.steps.length" class="hintline">{{ t('par.noSteps') }}</li>
        <li v-for="(s, i) in st.data.steps" :key="i"><small class="hintline">{{ s.t ? when(s.t) : '' }}</small><b>{{ s.name }}</b><span>{{ s.text }}</span></li>
      </ol>
      <div v-else class="par-files">
        <p v-if="st.msg" class="hintline" role="status">{{ st.msg }}</p>
        <AgentResults v-if="results.length" :items="results" :file-url="resultFile" :busy="st.busy" @decide="decide" @open-task="openTask" />
        <p v-if="!artifacts.length && !results.length" class="hintline">{{ t('par.noArtifacts') }}</p>
        <div v-for="f in artifacts" :key="f.name" class="par-file">
          <img v-if="isImage(f)" :src="fileUrl(f)" :alt="f.path" loading="lazy">
          <span class="par-file-name">{{ f.path }}</span><small class="hintline">{{ size(f.size) }}</small>
          <a class="btn sm" :href="fileUrl(f)" :download="f.path.split('/').pop()">{{ t('par.download') }}</a>
        </div>
      </div>
    </template>
    <div v-if="st.ask" class="dlg-scrim" @click.self="st.ask = null">
      <form class="dlg dlg-md" role="dialog" aria-modal="true" :aria-label="t('arl.ui.res.dlg.title')" @submit.prevent="makeTask">
        <div class="dlg-h"><b>{{ t('arl.ui.res.dlg.title') }}</b><button class="icon-btn" type="button" :aria-label="t('arl.ui.cancel')" @click="st.ask = null">✕</button></div>
        <div class="dlg-b">
          <label class="ar-field"><b>{{ t('arl.ui.res.dlg.project') }}</b><select v-model="st.target" class="ar-input" @change="whereTo"><option v-for="p in st.projects" :key="p.id" :value="p.id">{{ p.name }}</option></select></label>
          <label class="ar-field"><b>{{ t('arl.ui.res.dlg.name') }}</b><input v-model.trim="st.title" class="ar-input" maxlength="300" required></label>
          <div class="ar-field"><b>{{ t('arl.ui.res.dlg.with') }}</b><span class="hintline">{{ t('arl.ui.res.dlg.withText') }}</span></div>
          <div class="ar-field"><b>{{ t('arl.ui.res.dlg.lands') }}</b><span>{{ st.write ? t('arl.ui.res.dlg.lands.' + (st.write === 'pr' || st.write === 'direct' ? st.write : 'wait'), { project: targetName }) : '…' }}</span></div>
          <p v-if="st.msg" class="err" role="alert">{{ st.msg }}</p>
        </div>
        <div class="dlg-f"><button class="btn" type="button" @click="st.ask = null">{{ t('arl.ui.cancel') }}</button><button class="btn primary" type="submit" :disabled="st.busy || !st.title">{{ t('arl.ui.res.dlg.make') }}</button></div>
      </form>
    </div>
  </section>`,
};

export default {
  components: { PlatformAgentRun, RunTable, JobList },
  props: { id: { type: String, required: true } },
  setup(props) {
    const st = reactive({ loading: true, error: '', data: null, run: '', runTab: 'report', busy: '', msg: '', view: 'runs' });
    // the bell (core/notify.js) opens a run on its results: platform.agentRun
    function fromBell() { if (platform.agentRun) { st.runTab = 'artifacts'; st.run = platform.agentRun; platform.agentRun = ''; } }
    onMounted(fromBell);
    watch(() => platform.agentRun, fromBell);
    async function load() {
      const r = await api.platformAgentRuns(props.id).catch(() => ({ ok: false, error: 'unreachable' }));
      st.loading = false;
      if (!r.ok) { st.error = r.error || 'x'; return; }
      st.error = ''; st.data = r;
    }
    let timer;
    onMounted(() => { load(); timer = setInterval(load, 15000); });
    onBeforeUnmount(() => clearInterval(timer));
    const agents = computed(() => st.data?.agents || []);
    const runs = computed(() => (st.data?.runs || []).slice(0, 30));
    // T-QBSY: Läufe · Aufträge like Brain › Agents › Läufe in the workbench, to read
    const tableRows = computed(() => (st.data?.runs || []).map(rowOfServer));
    // 1.68: the jobs the project's workbench sent (also those only on a person's machine), in the workbench's list
    const jobs = computed(() => st.data?.jobs || null);
    const jobDefs = computed(() => (jobs.value?.list || []).map(j => ({ ...j, runsOn: { where: j.where, runner: j.runner, group: j.group },
      trigger: j.triggers?.[0]?.kind || 'manual', status: 'idle' })));
    const jobLabel = x => x.kind === 'schedule' && x.spec ? x.spec : x.spec ? plainTrigger(x) + ' · ' + x.spec : plainTrigger(x);
    // with the jobs there, the list below keeps only the agents on Runners (they start from here)
    const shownAgents = computed(() => jobs.value ? agents.value.filter(a => a.place === 'runner') : agents.value);
    function placeTag(a) {
      if (a.place === 'runner') return a.runner ? t('par.tag.runner', { name: a.runner }) : t('par.tag.group', { group: a.group });
      return t('par.tag.machine', { name: (a.by && a.by.name) || '—' });
    }
    function sub(a) {
      const parts = [...(a.schedules || []), a.webhook ? t('rn.trigger.webhook') : ''].filter(Boolean);
      if (a.place !== 'runner') parts.push(t('par.onlyOpen', { name: (a.by && a.by.name) || '—' }));
      return parts.join(' · ') || t('par.byHand');
    }
    async function start(a) {
      st.busy = a.id; st.msg = '';
      const r = await api.platformAgentStart(props.id, a.id).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = '';
      st.msg = r.ok ? t('par.started', { agent: a.id }) : t('par.err.' + (['not-in-team', 'agent-missing', 'unreachable', 'example'].includes(r.error) ? r.error : 'x'));
      load();
    }
    return { st, t, arText, tableRows, agents, runs, jobs, jobDefs, jobLabel, shownAgents, placeTag, sub, start, when, runLine, STATUS_CLASS, openText, load };
  },
  template: `
  <PlatformAgentRun v-if="st.run" :run="st.run" :tab="st.runTab" @back="st.run = ''; st.runTab = 'report'; load()" @changed="load" />
  <section v-else class="ar-view par-view">
    <p class="hintline">{{ t('par.readOnly') }}</p>
    <p v-if="st.loading" class="hintline">{{ t('rpx.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('par.err.' + (['missing', 'unreachable'].includes(st.error) ? st.error : 'x')) }}</p>
    <template v-else>
      <p v-if="st.data.example" class="hintline">{{ t('rn.example') }}</p>
      <p v-if="st.msg" class="hintline" role="status">{{ st.msg }}</p>
      <div class="seg rt-seg" role="group" :aria-label="arText('runs')">
        <button v-for="v in ['runs', 'jobs']" :key="v" type="button" :aria-pressed="String(st.view === v)" @click="st.view = v">{{ arText('v.' + v) }}</button>
      </div>
      <RunTable v-if="st.view === 'runs'" :rows="tableRows" read-only :agents="agents.map(a => a.id)" @open="r => st.run = r.run" />
      <template v-else>
      <template v-if="jobs">
        <JobList :defs="jobDefs" read-only :trigger-label="jobLabel" />
        <p class="hintline">{{ t('par.jobsFrom', { name: (jobs.by && jobs.by.name) || '—', when: when(jobs.at) }) }}</p>
      </template>
      <template v-if="!jobs || shownAgents.length">
      <div class="ar-heading"><h4>{{ t(jobs ? 'par.runnerAgents' : 'par.agents') }}</h4></div>
      <p v-if="!shownAgents.length" class="hintline">{{ t('par.noAgents') }}</p>
      <div v-else class="ar-box par-agents">
        <div v-for="a in shownAgents" :key="a.id" class="ar-agent-row">
          <span class="ar-agent-link par-static">
            <span class="ar-main"><span class="ag-nm">{{ a.id }} <span v-if="a.webhook" class="ag-tag acc">{{ t('rn.trigger.webhook') }}</span> <span class="ag-tag">{{ placeTag(a) }}</span></span><span class="ag-tx">{{ sub(a) }}</span></span>
            <span v-if="a.last" class="ar-status" :class="'ar-status-' + (STATUS_CLASS[a.last.status] || 'idle')"><i></i>{{ t('rn.status.' + a.last.status) }}</span>
            <span v-else class="ar-status ar-status-idle"><i></i>{{ t('par.never') }}</span>
          </span>
          <div class="ar-next"><button v-if="a.place === 'runner' && !st.data.example" class="btn sm" type="button" :disabled="!!st.busy" @click="start(a)">{{ t('par.start') }}</button></div>
        </div>
      </div>
      </template>
      </template>
    </template>
  </section>`,
};
