import { computed, onMounted, ref } from 'vue';
import { t } from '../core/i18n.js';
import { openSettings } from '../core/store.js';
import { api } from '../core/api.js';
import { mdToHtml } from '../core/tasks.js';
import StateLine from './StateLine.js';

/**
 * Weiterlaufen lassen: the open task keeps working on GitHub overnight (engine/lib/workspaces.js).
 * First what is missing (workflow file, on GitHub, token), then the form, then the last run
 * and its pull request. Pushing happens only on "Pushen und starten" and only to the task's branch.
 */
export default {
  components: { StateLine },
  props: { task: { type: Object, required: true } },
  setup(props) {
    const data = ref(null);
    const agents = ref([]);
    const f = ref({ agent: '', auftrag: '', hours: 6, turns: 60 });
    const busy = ref(false);
    const msg = ref('');
    const bad = ref(false);

    async function load() {
      try {
        const r = await api.workspace(props.task.id);
        if (!r.ok) { msg.value = r.error; bad.value = true; return; }
        data.value = r;
        f.value.hours = r.check.hours; f.value.turns = r.check.turns;
      } catch (e) { msg.value = e.message; bad.value = true; }
    }
    onMounted(async () => {
      await load();
      try { agents.value = ((await api.agents()).agents || []).filter(a => !a.off); } catch { /* without agent */ }
    });

    const problems = computed(() => data.value?.check.problems || []);
    const branch = computed(() => (data.value?.check.prefix || '') + props.task.id);
    const last = computed(() => { const l = data.value?.state?.laeufe || []; return l[l.length - 1] || null; });
    const runText = computed(() => {
      const r = data.value?.run;
      if (!r) return '';
      return r.status === 'completed' ? t('ws.run.' + (r.conclusion === 'success' ? 'ok' : 'failed')) : t('ws.run.' + (r.status === 'in_progress' ? 'running' : 'queued'));
    });
    const when = iso => { try { return new Date(iso).toLocaleString(); } catch { return iso; } };

    async function setup() {
      busy.value = true; msg.value = '';
      try { const r = await api.workspaceSetup(); if (!r.ok) { msg.value = r.error; bad.value = true; } else { msg.value = t('ws.setup.done', { file: r.file }); bad.value = false; await load(); } }
      catch (e) { msg.value = e.message; bad.value = true; } finally { busy.value = false; }
    }
    async function start() {
      if (!f.value.auftrag.trim()) { msg.value = t('ws.noBrief'); bad.value = true; return; }
      busy.value = true; msg.value = '';
      try {
        const r = await api.workspaceStart({ id: props.task.id, ...f.value });
        if (!r.ok) { msg.value = r.error; bad.value = true; return; }
        msg.value = t(r.pushed ? 'ws.started.pushed' : 'ws.started', { branch: r.branch }); bad.value = false;
        f.value.auftrag = '';
        await load();
      } catch (e) { msg.value = e.message; bad.value = true; } finally { busy.value = false; }
    }
    // Review: what the night brought (fetched, nothing checked out), handed to the chat or back to the workspace
    const rv = ref(null);
    const rvBusy = ref(false);
    const copied = ref('');
    const brief = ref(null);
    const added = computed(() => (rv.value?.files || []).reduce((n, x) => n + (x.add || 0), 0));
    const removed = computed(() => (rv.value?.files || []).reduce((n, x) => n + (x.del || 0), 0));
    async function review() {
      rvBusy.value = true; msg.value = '';
      try { const r = await api.workspaceReview(props.task.id); if (!r.ok) { msg.value = r.error; bad.value = true; } else rv.value = r; }
      catch (e) { msg.value = e.message; bad.value = true; } finally { rvBusy.value = false; }
    }
    async function copyReview() {
      const s = t('ws.review.say', { id: props.task.id, branch: rv.value.branch, base: rv.value.base });
      try { await navigator.clipboard.writeText(s); copied.value = t('tasks.copied'); } catch { copied.value = t('copy.fail'); }
      setTimeout(() => { copied.value = ''; }, 1800);
    }
    const need = ref(null);
    function fix() {
      // the form is hidden while something above is missing: say so and show it, instead of filling a hidden field
      if (problems.value.length) {
        msg.value = t('ws.review.fixFirst', { need: t('ws.need') }); bad.value = true;
        requestAnimationFrame(() => { if (need.value) need.value.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
        return;
      }
      f.value.auftrag = t('ws.review.fixBrief');
      requestAnimationFrame(() => { const el = brief.value; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
    }
    return { t, data, agents, f, busy, msg, bad, problems, branch, last, runText, when, load, setup, start, openSettings,
      rv, rvBusy, copied, brief, added, removed, review, copyReview, fix, need, mdToHtml };
  },
  template: `
  <section class="locks">
    <h4>{{ t('ws.title') }} <span>{{ t('ws.sub') }}</span></h4>
    <StateLine v-if="!data && !msg" loading />
    <div v-if="data" class="ws-body">
        <div v-if="data.state" class="ws-state">
          <span><b>{{ runText || t('ws.run.none') }}</b><template v-if="data.run"> · {{ when(data.run.updated || data.run.started) }} · <a class="md-a" :href="data.run.url" target="_blank" rel="noopener noreferrer">{{ t('ws.run.open') }}</a></template></span>
          <span v-if="data.pr" class="hintline"><a class="md-a" :href="data.pr.url" target="_blank" rel="noopener noreferrer">{{ t('ws.pr', { n: data.pr.number }) }}</a> · {{ t('ws.pr.' + (data.pr.state === 'open' && data.pr.draft ? 'draft' : data.pr.state)) }}</span>
          <span v-if="last" class="hintline">{{ t(data.state.laeufe.length === 1 ? 'ws.last.one' : 'ws.last', { n: data.state.laeufe.length, who: last.von || '–', when: when(last.gestartet) }) }} · <code>{{ data.state.branch }}</code></span>
          <span class="ws-acts"><button class="btn" type="button" :disabled="rvBusy" @click="review">{{ rvBusy ? t('tasks.loading') : t('ws.review') }}</button><button class="link" type="button" @click="load">{{ t('tasks.reload') }}</button></span>
        </div>

        <div v-if="rv" class="ws-review">
          <b>{{ t('ws.review.counts', { c: rv.commits.length, f: rv.files.length, add: added, del: removed }) }}</b>
          <div v-if="rv.summary" class="td-doc"><span class="td-file">{{ rv.summary.file }}</span><div v-html="mdToHtml(rv.summary.text)"></div></div>
          <p v-else class="p ws-small">{{ t('ws.review.none') }}</p>
          <details v-if="rv.commits.length"><summary>{{ t('ws.review.commits') }} · {{ rv.commits.length }}</summary>
            <div v-for="c in rv.commits" :key="c.hash" class="hintline"><code>{{ c.hash }}</code> {{ c.subject }} · {{ c.author }}</div></details>
          <details v-if="rv.files.length"><summary>{{ t('ws.review.files') }} · {{ rv.files.length }}</summary>
            <div v-for="x in rv.files" :key="x.path" class="hintline"><code>{{ x.path }}</code> <template v-if="x.add !== null">+{{ x.add }} −{{ x.del }}</template></div></details>
          <span class="ws-acts">
            <button class="btn primary" type="button" @click="copyReview">{{ copied || t('ws.review.copy') }}</button>
            <button class="btn" type="button" @click="fix">{{ t('ws.review.fix') }}</button>
            <a v-if="data.pr" class="btn" :href="data.pr.url" target="_blank" rel="noopener noreferrer">{{ t('ws.review.take') }}</a>
          </span>
          <small class="hintline">{{ t('ws.review.how') }}</small>
        </div>

    </div>
    <div v-if="data && problems.length" ref="need" class="ws-need">
      <div v-for="p in problems" :key="p" class="srow">
        <b>{{ t('ws.need') }}</b>
        <small>{{ t('ws.need.' + p, { file: '.github/workflows/' + data.check.workflow, var: data.check.tokenVar }) }}</small>
        <button v-if="p === 'workflow'" class="btn" type="button" :disabled="busy" @click="setup">{{ t('ws.setup') }}</button>
        <button v-else-if="p === 'pushed'" class="btn" type="button" @click="openSettings('sharing')">{{ t('ws.toSharing') }}</button>
      </div>
    </div>
    <div v-if="data && !problems.length" class="ws-body">
        <form class="tnew ws-form" @submit.prevent="start">
          <label>{{ t('ws.agent') }}<select v-model="f.agent" class="inp"><option value="">{{ t('ws.agent.none') }}</option><option v-for="a in agents" :key="a.name" :value="a.file">{{ a.name }}</option></select></label>
          <label>{{ t('ws.hours') }}<select v-model.number="f.hours" class="inp"><option v-for="h in [1, 2, 3, 4, 5, 6]" :key="h" :value="h">{{ t('ws.hours.n', { n: h }) }}</option></select></label>
          <label>{{ t('ws.turns') }}<input v-model.number="f.turns" class="inp" type="number" min="1" max="500"></label>
          <label class="ws-wide">{{ t('ws.brief') }}<textarea ref="brief" v-model="f.auftrag" class="inp" rows="3" maxlength="4000" :placeholder="t('ws.brief.ph')"></textarea></label>
          <small class="hintline tnew-h">{{ t('ws.how', { branch, secret: data.check.secret }) }}</small>
          <span class="tnew-b ws-wide"><button class="btn primary" type="submit" :disabled="busy">{{ busy ? t('tasks.loading') : t('ws.go') }}</button></span>
        </form>
    </div>
    <div v-if="msg" class="ws-msg">
      <p v-if="bad" class="err" role="alert"><b>{{ msg }}</b> <span>{{ t('me.err.github') }}</span></p>
      <p v-else class="note" role="status" aria-live="polite">{{ msg }}</p>
    </div>
  </section>`,
};
