// An agent run in the chat frame of the Trinity page (task T-QBSY, plan step 4): the run looks like a chat — its task as
// the first message, the messages sent to it, its questions as the chat's card (AiAsk), its report as its answer — and
// the reply box sends a message to the running agent. Bericht, Ablauf and Artifacts open below as the run page in its
// compact form (AgentRunPage). chat.cur stays a chat; this pane shows while chat.run is set (core/chat.js).
//
//   props   id, run (the run's folder and name)
import { computed, onBeforeUnmount, onMounted, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { onAgentRuns } from '../core/live.js';
import { mdToHtml } from '../core/markdown.js';
import { arText as tr, arRequest } from '../core/agent-runs.js';
import { closeRun, openRun } from '../core/chat.js';
import { tools } from '../core/tools.js';
import AiAsk from './AiAsk.js';
import AgentRunPage from './AgentRunPage.js';
import { isRunning, when, statusText, aiName, runPlace } from './agent-run-bits.js';

const FAILED = ['failed', 'loop', 'time', 'incomplete'];

export default {
  name: 'ChatRunPane',
  components: { AiAsk, AgentRunPage },
  props: { id: { type: String, required: true }, run: { type: String, required: true } },
  setup(props) {
    const st = reactive({ run: null, role: null, handoffs: [], error: '', notice: '', text: '', busy: false, detail: '', answered: {}, now: Date.now() });
    const running = computed(() => isRunning(st.run));
    // a team run (lib/agent-team-run.js): its roles; questions and messages go to the role that works now
    const isTeam = computed(() => st.run?.kind === 'team');
    const roles = computed(() => isTeam.value ? (st.run.roles || []) : []);
    const curRole = computed(() => roles.value.find(r => r.state === 'running' && r.id && r.run) || null);
    const target = computed(() => isTeam.value ? (curRole.value ? { id: curRole.value.id, run: curRole.value.run, agent: curRole.value.agent } : null) : { id: props.id, run: props.run, agent: who.value });
    const who = computed(() => st.run ? (st.run.agent || st.run.name || st.run.team || props.id) : props.id);
    const where = computed(() => {
      if (!st.run) return '';
      // a team: what it is, how many roles, where it came from and whether it is shared — the roles show their own place
      if (st.run.kind === 'team') {
        const origin = st.run.job ? t('aic.run.job', { job: st.run.job }) : t('aic.run.byHand');
        return [t('aic.run.teamKind'), t(st.run.mode === 'console' ? 'aic.team.console' : 'aic.team.headless'), origin,
          (st.run.store || []).includes('team') ? t('aic.run.shared.team') : t('aic.run.shared.here')].join(' · ');
      }
      const place = runPlace(st.run) || (st.run.worktree ? t('aic.run.where.worktree') : t('aic.run.where.here'));
      // the job when there is one; else what started it (a job deleted since keeps its trigger, „von Hand“ only when it was)
      const origin = st.run.job ? t('aic.run.job', { job: st.run.job }) : !st.run.trigger || st.run.trigger === 'manual' ? t('aic.run.byHand') : tr('trigger.' + st.run.trigger);
      // shared with the team: one of its storages is the internal's („team“, lib/agent-storages.js) — it shows there after its end
      const shared = (st.run.store || []).includes('team') ? t('aic.run.shared.team') : t('aic.run.shared.here');
      return [aiName(st.run.ai), place, origin, shared].filter(Boolean).join(' · ');
    });
    const report = computed(() => mdToHtml(st.run?.report || '', { base: st.run ? st.run.dir + '/report.md' : '' }));
    // the run's open questions as the chat's card: yes / always (only with a job file to write to) / no
    // every question of the run (or of the team's working role), the answered ones with their answer — they stay in the talk
    const answerOf = a => a.state === 'open' ? '' : a.state === 'gone' ? 'gone' : a.how === 'always' ? 'run_always' : a.state === 'no' || a.how === 'no' ? 'reject_once' : 'allow_once';
    const asks = computed(() => ((isTeam.value ? st.role?.asked : st.run?.asked) || []).map(a => {
      const always = !a.remote && !isTeam.value && !!st.run.job;
      return { id: a.id, title: a.tool, kind: 'run', paths: [], input: a.what, command: true, answer: st.answered[a.id] || answerOf(a), status: '',
        options: [{ id: 'yes', kind: 'allow_once' }, ...(always ? [{ id: 'always', kind: 'allow_always' }] : []), { id: 'no', kind: 'reject_once' }] };
    }));
    const labels = computed(() => ({ allow_always: t('aic.run.always') }));
    const alwaysNote = computed(() => st.run?.jobFile ? t('aic.run.alwaysFile', { file: st.run.jobFile }) : '');

    const handoffCache = new Map();
    const nextOf = agent => { const i = roles.value.findIndex(r => r.agent === agent); return i >= 0 && roles.value[i + 1] ? roles.value[i + 1].agent : ''; };
    // a team with consoles: its roles on the Konsolen-Board (the tool dock of the Trinity page)
    function toBoard() { tools.view = 'board'; tools.shown = true; tools.max = true; closeRun(); }
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      try {
        const r = await arRequest('/run', { query: { id: props.id, run: props.run } });
        if (current !== revision) return;
        st.run = r.run; st.error = '';
        // the role that works now: its questions show here
        const cur = r.run.kind === 'team' ? (r.run.roles || []).find(x => x.state === 'running' && x.id && x.run) : null;
        st.role = cur ? (await arRequest('/run', { query: { id: cur.id, run: cur.run } }).catch(() => ({ run: null }))).run : null;
        // the handoffs: the report of every role that ended, as its message in the talk (ended runs do not change: kept)
        if (r.run.kind === 'team') {
          const ended = (r.run.roles || []).filter(x => x.id && x.run && !['waiting', 'running', 'skipped', 'console'].includes(x.state));
          const out = [];
          for (const x of ended) {
            const key = x.id + '/' + x.run;
            let h = handoffCache.get(key);
            if (!h) {
              const one = (await arRequest('/run', { query: { id: x.id, run: x.run } }).catch(() => ({ run: null }))).run;
              if (!one) continue;
              h = { key, agent: x.agent, state: x.state, html: mdToHtml(one.report || '', { base: one.dir + '/report.md' }) };
              handoffCache.set(key, h);
            }
            out.push(h);
          }
          st.handoffs = out;
        }
        // a failed run that is looked at leaves „Braucht dich“
        if (FAILED.includes(st.run.status)) void arRequest('/seen', { body: { keys: [props.id + '/' + props.run] } }).catch(() => {});
      } catch (e) { if (current === revision) st.error = e.message; }
    }
    async function answer(a, option) {
      if (a.answer || st.busy) return;
      st.busy = true;
      try {
        const to = target.value || { id: props.id, run: props.run };
        await arRequest('/approve', { body: { id: to.id, run: to.run, approval: a.id, answer: option.id } });
        st.answered[a.id] = option.id === 'always' ? 'run_always' : option.kind;
        await refresh();
      } catch (e) { st.error = e.message; }
      st.busy = false;
    }
    async function send() {
      const text = st.text.trim();
      if (!text || st.busy || !target.value) return;
      st.busy = true; st.notice = '';
      try {
        await arRequest('/message', { body: { id: target.value.id, run: target.value.run, text } });
        st.text = ''; st.notice = t(st.run?.ai === 'codex' ? 'aic.run.sentCodex' : 'aic.run.sent');
        await refresh();
      } catch (e) { st.error = e.message; }
      st.busy = false;
    }
    function onKey(e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }
    const toggle = tab => { st.detail = st.detail === tab ? '' : tab; };

    watch(() => [props.id, props.run], () => { Object.assign(st, { run: null, error: '', notice: '', text: '', detail: '', answered: {} }); void refresh(); });
    onAgentRuns(({ id, run }) => { if (!id || id === props.id && (!run || run === props.run) || isTeam.value && roles.value.some(r => r.id === id && r.run === run)) void refresh(); });
    let timer;
    onMounted(() => { void refresh(); timer = setInterval(() => { st.now = Date.now(); if (running.value) void refresh(); }, 2000); });
    onBeforeUnmount(() => { clearInterval(timer); revision++; });

    return { toBoard, nextOf, isTeam, roles, curRole, target, openRun, st, t, tr, who, where, report, asks, labels, alwaysNote, running, answer, send, onKey, toggle, closeRun, when, statusText };
  },
  template: `
  <div class="aic-main aic-runpane">
    <div class="aic-room aic-runhead">
      <span class="aic-runchip"><i class="ar-status" :class="'ar-status-' + (st.run ? st.run.status : '')"><i></i></i><b>{{ who }}</b><span v-if="st.run" class="hintline">{{ statusText(st.run.status) }} · {{ where }}</span></span>
      <span class="aic-sp"></span>
      <button v-if="isTeam && st.run.mode === 'console'" class="aic-rbtn" type="button" @click="toBoard">{{ t('aic.team.board') }}</button>
      <button v-for="tab in ['report', 'flow', 'artifacts']" :key="tab" class="aic-rbtn" type="button" :class="{ on: st.detail === tab }" :aria-pressed="String(st.detail === tab)" @click="toggle(tab)">{{ tr(tab) }}</button>
      <button class="aic-rbtn" type="button" @click="closeRun">{{ t('aic.run.close') }}</button>
    </div>
    <div class="aic-scroll">
      <div class="aic-col">
        <p v-if="st.error" class="aic-err" role="alert">{{ st.error }}</p>
        <template v-if="st.run">
          <div v-if="st.run.task" class="aic-u aic-runtask"><small class="hintline">{{ t('aic.run.task') }} · {{ when(st.run.start) }}</small>{{ st.run.task }}</div>
          <div v-for="(m, i) in st.run.messages || []" :key="'m' + i" class="aic-u"><small class="hintline">{{ when(m.t) }} · {{ m.delivered ? t('aic.run.delivered') : t('aic.run.queued') }}</small>{{ m.text }}</div>
          <div v-for="h in st.handoffs" :key="h.key" class="aic-a plain aic-handoff">
            <div class="aic-body">
              <small class="hintline">{{ nextOf(h.agent) ? t('aic.team.handoff', { agent: h.agent, next: nextOf(h.agent) }) : t('aic.team.last', { agent: h.agent }) }}</small>
              <div v-if="h.html" class="aic-md" v-html="h.html"></div>
              <small v-else class="hintline">{{ tr('noReport') }}</small>
            </div>
          </div>
          <div v-if="asks.length || (st.run.report && !isTeam)" class="aic-a plain">
            <div class="aic-body">
              <small class="hintline">{{ target ? target.agent : who }}</small>
              <AiAsk v-for="a in asks" :key="a.id" :a="a" :live="false" :send="answer" :head="t('aic.run.head', { agent: target ? target.agent : who })" :labels="labels" :note="a.options.length > 2 ? alwaysNote : ''" />
              <div v-if="st.run.report && !isTeam" class="aic-md" v-html="report"></div>
            </div>
          </div>
          <p v-if="running" class="hintline aic-runstate" role="status">{{ asks.length ? t('aic.run.waiting') : t('aic.run.working') }}</p>
          <AgentRunPage v-if="st.detail" :key="st.detail" :id="id" :run="run" :tab="st.detail" compact />
        </template>
        <p v-else-if="!st.error" class="hintline" role="status">{{ t('ds.loading') }}</p>
      </div>
    </div>
    <div class="aic-foot">
      <div class="aic-col">
        <!-- a team's roles sit over the reply box: who works now is who the message goes to -->
        <div v-if="st.run && isTeam" class="aic-roles" role="list" :aria-label="t('aic.team.roles')">
            <template v-for="(r, i) in roles" :key="i">
              <span v-if="i" class="aic-rarrow" aria-hidden="true">→</span>
              <button type="button" role="listitem" class="aic-role" :class="'r-' + r.state" :disabled="!r.run" :title="r.run ? t('aic.team.open', { agent: r.agent }) : ''" @click="r.run && openRun(r.id, r.run)"><span class="aic-hdot" :class="'rs-' + r.state" aria-hidden="true"></span><b>{{ r.agent }}</b><small>{{ t('aic.team.state.' + (['waiting', 'running', 'done', 'skipped'].includes(r.state) ? r.state : 'failed')) }}</small></button>
            </template>
          </div>
        <div class="aic-comp">
          <small v-if="st.notice" class="hintline" role="status">{{ st.notice }}</small>
          <textarea v-model="st.text" rows="1" class="aic-ta" :disabled="!running || !target || st.busy" :placeholder="running && target ? t('aic.run.reply', { agent: target.agent }) : t('aic.run.ended')" :aria-label="t('aic.run.reply', { agent: who })" @keydown="onKey"></textarea>
          <div class="aic-row">
            <small v-if="isTeam && running && target" class="hintline aic-to">{{ t('aic.team.to', { agent: target.agent }) }}</small>
            <small v-if="running && st.run && st.run.ai === 'codex'" class="hintline">{{ t('aic.run.codex') }}</small>
            <span class="aic-sp"></span>
            <button class="btn primary sm" type="button" :disabled="!running || st.busy || !st.text.trim()" @click="send">{{ tr('send') }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>`,
};
