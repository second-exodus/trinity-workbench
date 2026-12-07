// One agent run (task T-QBSY, plan step 3): head with stop / branch / pull request, open approvals, and the tabs
// Bericht, Ablauf (with a message to the running agent) and Artifacts (results and files). Taken out of
// AgentRunsView so Brain › Agents › Läufe and the Trinity page show the same run. It loads itself (GET /run), follows
// the live event `agent-runs` and refreshes every 2 s while the run runs.
//
//   props   id (folder of the run), run (its name), tab (the tab to open with), triggerLabel (optional, a better label
//           than the plain one), backLabel (text of the back link; none: no back link), compact (the Trinity page: no
//           head, no approvals, no message box — the chat frame around it has them)
//   emits   back, changed (something was done: the page around refreshes its lists)
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { t } from '../core/i18n.js';
import { onAgentRuns } from '../core/live.js';
import { mdToHtml } from '../core/markdown.js';
import { arText as tr, arRequest } from '../core/agent-runs.js';
import { app, show } from '../core/store.js';
import { openTask } from '../core/tasks.js';
import AgentResults from './AgentResults.js';
import AiMark from './AiMark.js';
import LiveView from './LiveView.js';
import { ArtifactPreview, PlaybookAnswers, isRunning, num, dollars, duration, when, isHtml, fileUrl, statusText, aiName, markModel, elapsed, runPlace, plainTrigger } from './agent-run-bits.js';

export default {
  name: 'AgentRunPage',
  components: { AgentResults, AiMark, LiveView, ArtifactPreview, PlaybookAnswers },
  props: {
    id: { type: String, required: true },
    run: { type: String, required: true },
    tab: { type: String, default: '' },
    triggerLabel: { type: Function, default: null },
    backLabel: { type: String, default: '' },
    compact: { type: Boolean, default: false },
  },
  emits: ['back', 'changed'],
  setup(props, { emit }) {
    const st = reactive({ run: null, tab: props.tab, text: '', filter: '', preview: null, busy: false, taking: false,
      error: '', detailError: '', notice: '', now: Date.now(), storages: null });
    const label = item => (props.triggerLabel || plainTrigger)(item);
    const running = computed(() => isRunning(st.run));
    const artifacts = computed(() => st.run?.artifacts || []);
    // Ergebnisse von Agents (lib/agent-results.js): the run's results with their buttons, the open ones counted
    const results = computed(() => st.run?.resultItems || []);
    const openResults = computed(() => results.value.filter(r => r.state === 'open').length);
    const kinds = computed(() => [...new Set(artifacts.value.map(a => a.kind))]);
    const visibleArtifacts = computed(() => artifacts.value.filter(a => !st.filter || a.kind === st.filter));
    const missingArtifacts = computed(() => (st.run?.artifactsCheck || []).filter(item => item.required && !item.files.length).map(item => item.name));
    const delivered = computed(() => (st.run?.delivered || []).map(item => item.error
      ? tr('delivered.error', { target: tr('deliver.' + item.to), error: item.error })
      : tr('delivered.' + item.to, item)));
    const storageName = id => { const s = (st.storages?.storages || []).find(x => x.id === id); return s ? (s.name || (s.builtIn ? tr('sp.builtIn.' + s.id) : s.id)) : ['projekt', 'team'].includes(id) ? tr('sp.builtIn.' + id) : id; };
    const stored = computed(() => (st.run?.stored || []).filter(x => x.to !== 'internal-copy').map(x => x.ok
      ? tr('sp.storedOk', { name: storageName(x.to) })
      : tr('sp.storedError', { name: storageName(x.to), error: x.error === 'keys-missing' ? tr('sp.keysMissingList', { list: (x.missing || []).join(', ') }) : x.error })));
    const report = computed(() => mdToHtml(st.run?.report || '', { base: st.run ? st.run.dir + '/report.md' : '' }));
    const runPlaybookEntries = computed(() => st.run?.playbook?.entries || []);
    const hasRunProposals = computed(() => runPlaybookEntries.value.some(entry => entry.state === 'proposed'));
    const previewFrame = ref(null);

    let revision = 0;
    async function refresh() {
      const current = ++revision;
      st.taking = true;
      try {
        const result = await arRequest('/run', { query: { id: props.id, run: props.run } });
        if (current !== revision) return;
        st.run = result.run;
        if (!st.tab) st.tab = isRunning(st.run) ? 'flow' : 'report';
        if (st.run?.stored?.length && !st.storages) {
          try { st.storages = await arRequest('/storages'); } catch { st.storages = { storages: [] }; }
        }
        st.detailError = '';
      } catch (e) {
        if (current === revision) st.detailError = e.message;
      } finally {
        if (current === revision) st.taking = false;
      }
    }
    async function action(route, body, done) {
      if (st.busy) return;
      st.busy = true; st.error = ''; st.notice = '';
      try {
        const result = await arRequest(route, { body });
        emit('changed');
        if (done) done(result);
        await refresh();
      } catch (e) { st.error = e.message; }
      finally { st.busy = false; }
    }
    const runAction = (route, fields = {}, done) => action(route, { id: props.id, run: props.run, ...fields }, done);
    const decide = (item, how) => runAction('/result', { result: item.id, how });
    const answerPlaybook = (agent, entry, answer) => action('/playbook', { agent, entry, answer });
    function toTask(id) { app.homeTab = 'tasks'; show('home'); void openTask(id); }
    async function openPreview(artifact) {
      st.preview = artifact;
      await nextTick();
      previewFrame.value?.scrollIntoView({ block: 'nearest' });
    }
    // the run's branch as a draft pull request — pushes only that branch, because the person clicked
    async function openPr() {
      st.busy = true;
      try { const r = await arRequest('/cloud/pr', { body: { id: props.id, run: st.run.run } }); st.run.pr = { url: r.url }; st.notice = tr('prDone'); emit('changed'); }
      catch (e) { st.notice = e.message; }
      st.busy = false;
    }
    async function copyBranch() {
      try { await navigator.clipboard.writeText(st.run.branch); st.notice = tr('copied'); }
      catch { st.error = tr('copyError'); }
    }

    watch(() => [props.id, props.run], () => { Object.assign(st, { run: null, tab: props.tab, text: '', filter: '', preview: null, error: '', notice: '' }); void refresh(); });
    watch(() => props.tab, v => { if (v) st.tab = v; });
    onAgentRuns(({ id, run }) => { if ((!id || id === props.id) && (!run || run === props.run)) void refresh(); });
    let timer;
    onMounted(() => {
      void refresh();
      timer = setInterval(() => {
        st.now = Date.now();
        if (!st.taking && (running.value || !st.run && st.detailError)) void refresh();
      }, 2000);
    });
    onBeforeUnmount(() => { clearInterval(timer); revision++; });

    return { st, t, tr, label, running, artifacts, results, openResults, kinds, visibleArtifacts, missingArtifacts, delivered, stored, report,
      runPlaybookEntries, hasRunProposals, previewFrame, runAction, decide, answerPlaybook, toTask, openPreview, openPr, copyBranch,
      num, dollars, duration, when, isHtml, fileUrl, statusText, aiName, markModel, elapsed, runPlace };
  },
  template: `
  <div class="ar-run-page">
    <p v-if="st.error || st.detailError" class="err" role="alert">{{ st.error || st.detailError }}</p>
    <p v-if="st.notice" class="hintline" role="status">{{ st.notice }}</p>
    <button v-if="backLabel" class="link ar-back" type="button" :disabled="st.busy" @click="$emit('back')">‹ {{ backLabel }}</button>
    <p v-if="!st.run && st.taking" class="hintline" role="status">{{ t('ds.loading') }}</p>
    <template v-if="st.run">
      <header v-if="!compact" class="ar-head">
        <AiMark :model="markModel(st.run)" :src="st.run.ai" />
        <div class="ar-main">
          <h4>{{ tr('runTitle', { when: when(st.run.start) }) }} <span v-if="st.run.test" class="ag-tag acc">{{ tr('test') }}</span></h4>
          <span class="ar-status" :class="'ar-status-' + st.run.status"><i></i>{{ statusText(st.run.status) }}</span>
          <span class="hintline">{{ [label(st.run), runPlace(st.run), aiName(st.run.ai), st.run.model, running ? tr('soFar', { value: duration(elapsed(st.run, st.now)) }) : duration(st.run.minutes), tr('tokensTotal', { n: num((st.run.tokens?.in || 0) + (st.run.tokens?.out || 0)) }), dollars(st.run.usd)].filter(Boolean).join(' · ') }}</span>
        </div>
        <button v-if="running" class="btn sm" type="button" :disabled="st.busy" @click="runAction('/stop')">{{ tr('stop') }}</button>
        <button v-else-if="st.run.branch" class="btn sm" type="button" :title="st.run.branch" @click="copyBranch">{{ tr('copy') }}</button>
        <a v-if="!running && st.run.pr && st.run.pr.url" class="btn sm" :href="st.run.pr.url" target="_blank" rel="noopener">{{ tr('prOpen') }}</a>
        <button v-else-if="!running && st.run.branch && !st.run.test" class="btn primary sm" type="button" :disabled="st.busy" :title="tr('prHint', { branch: st.run.branch })" @click="openPr">{{ tr('pr') }}</button>
      </header>
      <p v-if="st.run.status === 'incomplete'" class="hintline">{{ tr('incomplete', { list: missingArtifacts.join(', ') }) }}</p>
      <div v-for="approval in (compact ? [] : st.run.approvals)" :key="approval.id" class="ar-approval">
        <div class="ar-column"><b>{{ tr('approval') }} · <code>{{ approval.tool }}</code></b><code class="ar-code">{{ approval.what }}</code><span class="hintline">{{ approval.remote ? tr('askRunner', { name: st.run.remote?.ranOn || '' }) : tr('ownWorktree') }}</span></div>
        <div class="ar-actions">
          <button v-for="answer in (approval.remote ? ['no', 'yes'] : ['no', 'always', 'yes'])" :key="answer" class="btn sm" :class="{ primary: answer === 'yes' }" type="button" :disabled="st.busy" @click="runAction('/approve', { approval: approval.id, answer })">{{ tr('answer.' + answer) }}</button>
        </div>
      </div>
      <div class="vtabs ar-tabs" role="tablist">
        <button v-for="tab in ['report', 'flow', 'artifacts']" :key="tab" class="vt" type="button" role="tab" :data-anleitung="'run.tab.' + tab" :aria-selected="st.tab === tab" @click="st.tab = tab">{{ tr(tab) }} <small v-if="tab === 'artifacts'">{{ openResults ? tr('res.tabOpen', { n: openResults }) : artifacts.length + results.length }}</small></button>
      </div>
      <div v-if="st.tab === 'report'" class="ar-report">
        <div class="ar-column">
          <article v-if="st.run.report" class="ar-markdown markdown" v-html="report"></article>
          <p v-else class="hintline">{{ tr('noReport') }}</p>
          <p v-if="delivered.length" class="hintline">{{ delivered.join(' · ') }}</p>
          <p v-if="stored.length" class="hintline">{{ stored.join(' · ') }}</p>
        </div>
        <div class="ar-report-side">
          <div class="ar-box ar-metrics">
            <div><small>{{ tr('tokens') }}</small><b>{{ num((st.run.tokens?.in || 0) + (st.run.tokens?.out || 0)) }}</b><span>{{ tr('tokenSplit', { input: num(st.run.tokens?.in), output: num(st.run.tokens?.out) }) }}</span></div>
            <div><small>{{ tr('cost') }}</small><b>{{ dollars(st.run.usd) }}</b><span v-if="st.run.limits">{{ tr('limit', { value: dollars(st.run.limits.usd) }) }}</span></div>
            <div><small>{{ tr('duration') }}</small><b>{{ duration(elapsed(st.run, st.now)) }}</b><span v-if="st.run.limits">{{ tr('limit', { value: duration(st.run.limits.minutes) }) }}</span></div>
            <div v-if="st.run.diff"><small>{{ tr('kind.diff') }}</small><b>+{{ num(st.run.diff.plus) }} −{{ num(st.run.diff.minus) }}</b><span>{{ tr(st.run.diff.files === 1 ? 'files.one' : 'files', { n: num(st.run.diff.files) }) }}</span></div>
            <div v-if="['loop', 'time', 'failed', 'stopped'].includes(st.run.status)"><b>{{ statusText(st.run.status) }}</b><span v-if="st.run.reason">{{ st.run.reason }}</span></div>
          </div>
          <section v-if="hasRunProposals" class="ar-box ar-pb-report">
            <h4>{{ tr('pb.report') }}</h4>
            <div v-for="entry in runPlaybookEntries" :key="entry.id" class="ar-pb-report-entry">
              <span class="ar-pb-text">{{ entry.text }}</span>
              <PlaybookAnswers v-if="entry.state === 'proposed'" :busy="st.busy" @answer="answerPlaybook(st.run.agent, entry.id, $event)" />
              <span v-else class="hintline">{{ tr('pb.accepted') }}</span>
            </div>
          </section>
        </div>
      </div>
      <div v-else-if="st.tab === 'flow'" class="ar-flow">
        <LiveView embedded :tree="st.run.ablauf" :tree-running="running" :tree-source="st.run.ai" />
        <form v-if="running && !compact" class="ar-box ar-message" @submit.prevent="runAction('/message', { text: st.text }, () => { st.text = ''; st.notice = tr('messageQueued'); })">
          <label :for="'ar-message-' + id">{{ tr('message') }}</label>
          <span :id="'ar-message-hint-' + id" class="hintline">{{ tr(st.run.ai === 'codex' ? 'messageCodex' : 'messageHint') }}</span>
          <textarea :id="'ar-message-' + id" v-model="st.text" class="ar-input ar-area" rows="2" :aria-describedby="'ar-message-hint-' + id" :disabled="st.busy" required></textarea>
          <button class="btn sm" type="submit" :disabled="st.busy || !st.text.trim()">{{ tr('send') }}</button>
        </form>
      </div>
      <div v-else class="ar-artifacts">
        <AgentResults v-if="results.length" :items="results" :file-url="name => fileUrl(st.run, { name })" :busy="st.busy" @decide="decide" @open-task="item => toTask(item.taskId)" />
        <p v-if="st.run.retried" class="hintline">{{ tr('retried') }}</p>
        <ul v-if="st.run.artifactsCheck?.length" class="ar-box ar-checks">
          <li v-for="(item, i) in st.run.artifactsCheck" :key="i">
            <span aria-hidden="true">{{ item.files.length ? '✓' : '–' }}</span>
            <b class="ar-mono">{{ item.name }}</b>
            <span v-if="item.required" class="ag-tag">{{ tr('required') }}</span>
            <span class="hintline">{{ item.files.length ? item.files.join(', ') : tr('missingArtifact') }}</span>
          </li>
        </ul>
        <section v-if="st.preview" ref="previewFrame" class="ar-preview">
          <div class="ar-heading"><b>{{ st.preview.name }}</b><button type="button" class="btn sm" @click="st.preview = null">{{ tr('closePreview') }}</button></div>
          <iframe sandbox="allow-scripts" :src="fileUrl(st.run, st.preview) + '&view=1'" :title="st.preview.name"></iframe>
        </section>
        <div v-if="artifacts.length" class="me-chips">
          <span class="me-chipset" role="group" :aria-label="tr('artifacts')">
            <button class="chip" type="button" :aria-pressed="!st.filter" @click="st.filter = ''">{{ tr('all') }} <i>{{ artifacts.length }}</i></button>
            <button v-for="kind in kinds" :key="kind" class="chip" type="button" :aria-pressed="st.filter === kind" @click="st.filter = kind">{{ tr('kind.' + kind) }} <i>{{ artifacts.filter(a => a.kind === kind).length }}</i></button>
          </span>
        </div>
        <div v-if="artifacts.length" class="asv-grid">
          <component :is="isHtml(artifact) ? 'button' : 'a'" v-for="artifact in visibleArtifacts" :key="artifact.name" class="asv-tile ar-tile"
            :type="isHtml(artifact) ? 'button' : undefined" :href="isHtml(artifact) ? undefined : fileUrl(st.run, artifact)"
            :target="isHtml(artifact) ? undefined : '_blank'" rel="noopener" @click="isHtml(artifact) && openPreview(artifact)">
            <span class="asv-thumb"><ArtifactPreview :run="st.run" :artifact="artifact" /><span class="asv-ty">{{ tr('kind.' + (isHtml(artifact) ? 'html' : artifact.kind)) }}</span></span>
            <span class="asv-tt"><b>{{ artifact.name }}</b><small>{{ when(artifact.at) }}</small></span>
          </component>
        </div>
        <p v-else-if="!results.length" class="hintline">{{ tr('noArtifacts') }}</p>
        <p class="hintline">{{ tr('artifactDir', { dir: st.run.dir }) }}</p>
      </div>
    </template>
  </div>`,
};
