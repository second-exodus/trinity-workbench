import { reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import { t, I18n, back } from '../core/i18n.js';
import { api } from '../core/api.js';
import { exampleRunners } from '../core/runner-example.js';
import { PlatformAgentRun } from './PlatformAgentRuns.js';
import { Icon } from './Icon.js';
import RunnerCard, { ago, programName } from './RunnerCard.js';
import RunnerJoin from './RunnerJoin.js';

/**
 * 1.51 A16: the page „Runner“ in trinity-internal — the team's machines that run agent runs (task T-AL6J S7). Built
 * after the design trinity-design/runner-seite, version 4 (A, decided 2026-11-25; docs/agent-laeufe.md › Runner):
 *   - per group its runners as calm cards (RunnerCard.js): state, name, owner, what it is at, what it can
 *   - while no runner is signed up: „So sieht ein Runner aus“ with three made-up ones (core/runner-example.js)
 *   - „Runner anmelden“ (admins) opens the guided dialog (RunnerJoin.js): Wohin?, Auf dem Rechner (the Runner-Paket),
 *     Warten, Fertig
 *   - a card opens the detail of the runner, a group's name the detail of the group: Kann, Jetzt, Wartet, Zuletzt;
 *     „Abmelden“ (admins) stands there
 *   - the queue of the runs of the projects one sees (why one waits); a run opens its page (PlatformAgentRuns.js);
 *     Anhalten, a run's question answered here
 * „alle passenden Runner arbeiten“ when every one of them is off says „sind aus“ (the server knows only busy).
 * Without a connection: the made-up example of engine/lib/platform-mock.js. The AI does the same with trinity_internal.
 */
const when = v => (v ? new Date(v).toLocaleString(I18n.state.lang || undefined, { dateStyle: 'short', timeStyle: 'short' }) : '');
const OPEN = ['queued', 'running', 'ask'];

// one run of the queue (the page, the detail): status, agent, where, why it waits, Anhalten, its question
const RunRow = {
  props: { r: { type: Object, required: true }, runners: { type: Array, default: () => [] }, busy: Boolean, example: Boolean },
  emits: ['open', 'stop', 'answer'],
  setup(props) {
    const triggerText = r => (r.trigger ? t('rn.trigger.' + r.trigger.kind) + (r.trigger.spec ? ' ' + r.trigger.spec : '') : '');
    function where(r) {
      if (r.ranOn) return t('rn.on', { name: r.ranOn });
      return r.target && r.target.runner ? t('rn.forRunner', { name: r.target.runner }) : t('rn.forGroup', { group: (r.target && r.target.group) || '' });
    }
    // the server says busy also when every fitting runner is off
    function waitWhy(r) {
      if (r.waiting !== 'busy') return r.waiting;
      const fit = props.runners.filter(x => (r.target && r.target.runner ? x.name === r.target.runner : x.group === (r.target && r.target.group)));
      return fit.length && fit.every(x => x.state === 'off') ? 'off' : 'busy';
    }
    function right(r) {
      if (r.status === 'queued') return r.waiting ? t('rn.wait.' + waitWhy(r)) : t('rn.wait.next');
      if (r.status === 'running' || r.status === 'ask') return t('rn.since', { time: ago(r.started) });
      return when(r.finished);
    }
    const open = OPEN;
    return { t, triggerText, where, right, open };
  },
  template: `<div class="pf-rn-q pf-rn-click" role="button" tabindex="0" :aria-label="t('rn.openRun', { agent: r.agent })" @click="!$event.target.closest('button') && $emit('open', r.id)" @keydown.enter.self="$emit('open', r.id)">
    <span class="pf-rn-st" :class="'pf-rn-run-' + r.status"><i></i>{{ t('rn.status.' + r.status) }}</span>
    <b class="pf-rn-agent">{{ r.agent }}</b>
    <span class="hintline pf-rn-what">{{ [t('rn.project', { name: r.project }), triggerText(r), where(r), r.summary].filter(Boolean).join(' · ') }}</span>
    <span class="pf-rn-right">
      <span class="hintline">{{ right(r) }}</span>
      <button v-if="open.includes(r.status) && !example" type="button" class="btn sm" :disabled="busy" @click="$emit('stop', r)">{{ t('rn.stop') }}</button>
    </span>
    <div v-if="r.ask" class="pf-rn-ask">
      <span><b>{{ t('rn.asks') }}</b> <code>{{ r.ask.what }}</code> <span class="hintline">{{ r.ask.detail }}</span></span>
      <span class="pf-rn-acts">
        <button type="button" class="btn sm" :disabled="busy" @click="$emit('answer', r, false)">{{ t('rn.no') }}</button>
        <button type="button" class="btn primary sm" :disabled="busy" @click="$emit('answer', r, true)">{{ t('rn.yes') }}</button>
      </span>
    </div>
  </div>`,
};

export default {
  components: { PlatformAgentRun, RunnerCard, RunnerJoin, RunRow, Icon },
  setup() {
    const st = reactive({ loading: true, error: '', data: null, busy: false, msg: '', run: '', view: '', join: false, removing: '' });
    async function load() {
      const r = await api.platformRunners().catch(() => ({ ok: false, error: 'unreachable' }));
      st.loading = false;
      if (!r.ok) { st.error = r.error || 'x'; return; }
      st.error = ''; st.data = r;
    }
    let timer;
    onMounted(() => { load(); timer = setInterval(load, 15000); });
    onBeforeUnmount(() => clearInterval(timer));

    const runners = computed(() => (st.data && st.data.runners) || []);
    const runs = computed(() => (st.data && st.data.runs) || []);
    const admin = computed(() => !!(st.data && st.data.admin));
    const example = exampleRunners();
    const groupIds = computed(() => [...new Set([...((st.data && st.data.groups) || []).map(g => g.id), ...runners.value.map(r => r.group)])]);
    const groups = computed(() => groupIds.value.map(id => ({ id, runners: runners.value.filter(r => r.group === id) })).filter(g => g.runners.length));
    const count = n => t(n === 1 ? 'rn.count.one' : 'rn.count', { n });
    const queue = computed(() => [...runs.value.filter(r => OPEN.includes(r.status)), ...runs.value.filter(r => !OPEN.includes(r.status)).slice(0, 10)]);

    // the detail: „r:<id>“ a runner, „g:<group>“ a group
    const runner = computed(() => (st.view.startsWith('r:') ? runners.value.find(r => r.id === st.view.slice(2)) || null : null));
    const group = computed(() => (st.view.startsWith('g:') ? st.view.slice(2) : runner.value ? runner.value.group : ''));
    const inGroup = r => (r.target && r.target.runner ? runners.value.some(x => x.name === r.target.runner && x.group === group.value) : r.target && r.target.group === group.value);
    const detail = computed(() => {
      if (!st.view) return null;
      const mine = r => (runner.value ? r.ranOn === runner.value.name : runners.value.some(x => x.group === group.value && x.name === r.ranOn));
      return {
        runners: runners.value.filter(r => r.group === group.value),
        now: runs.value.filter(r => ['running', 'ask'].includes(r.status) && mine(r)),
        waits: runs.value.filter(r => r.status === 'queued' && inGroup(r)),
        last: runs.value.filter(r => !OPEN.includes(r.status) && mine(r)).slice(0, 10),
      };
    });
    const openRunner = id => { st.view = 'r:' + id; st.removing = ''; window.scrollTo?.(0, 0); };
    const openGroup = id => { st.view = 'g:' + id; st.removing = ''; };
    const usedBy = r => (r.usedBy || []).map(u => u.agent + ' (' + u.project + ')').join(', ');

    async function act(fn, ok) {
      st.busy = true; st.msg = '';
      const r = await fn().catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (!r.ok) { st.msg = t('rn.err.' + (['not-admin', 'not-in-team', 'group', 'unreachable'].includes(r.error) ? r.error : 'x')); return; }
      if (ok) ok(r);
      load();
    }
    const remove = id => act(() => api.platformRunnerRemove(id), () => { st.removing = ''; st.view = ''; });
    const stop = r => act(() => api.platformRunnerStop(r.id));
    const answer = (r, allow) => act(() => api.platformRunnerAnswer(r.id, r.ask.id, allow));
    function joined() { load(); }
    function fromJoin(id) { st.join = false; load().then(() => openRunner(id)); }

    return { st, t, back, when, ago, programName, runners, runs, admin, example, groupIds, groups, count, queue, runner, group, detail, openRunner, openGroup, usedBy, remove, stop, answer, joined, fromJoin };
  },
  template: `
  <PlatformAgentRun v-if="st.run" :run="st.run" @back="st.run = ''" />

  <!-- the detail of a runner or a group -->
  <div v-else-if="st.view && detail && (runner || st.view.startsWith('g:'))" class="pf-rn rn-det">
    <button type="button" class="btn sm rn-back" @click="st.view = ''">{{ back() }} {{ t('pf.tab.runners') }}</button>
    <p v-if="st.msg" class="err" role="alert">{{ st.msg }}</p>
    <template v-if="runner">
      <div class="rn-det-head">
        <span class="ppl-av sq rn-av rn-av-big"><Icon name="runners" /><i class="rn-dot" :class="'rn-dot-' + runner.state"></i></span>
        <div><h3>{{ runner.name }}</h3><span class="hintline">{{ t('rn.d.head', { group: runner.group, owner: runner.owner || '—', date: when(runner.created), seen: ago(runner.seen) }) }}</span></div>
        <span class="pf-rn-st" :class="'pf-rn-' + runner.state"><i></i>{{ t('rn.state.' + runner.state) }}</span>
      </div>
      <h4 class="pf-rn-h">{{ t('rn.d.can') }}</h4>
      <section class="pf-rn-box rn-kv">
        <span>{{ t('rn.d.programs') }}</span><span class="pf-rn-can"><span v-for="p in runner.can.programs" :key="p" class="chip pf-rn-chip">{{ programName(p) }}</span><span v-if="!runner.can.programs.length" class="hintline">{{ t('rn.d.none') }}</span></span>
        <span>{{ t('rn.d.mcp') }}</span><span class="pf-rn-can"><span v-for="p in runner.can.mcp" :key="p" class="chip pf-rn-chip">{{ p }}</span><span v-if="!runner.can.mcp.length" class="hintline">{{ t('rn.d.none') }}</span></span>
        <span>{{ t('rn.d.keys') }}</span><span class="pf-rn-can"><span v-for="p in runner.can.keys" :key="p" class="chip pf-rn-chip">{{ p }}</span><span v-if="!runner.can.keys.length" class="hintline">{{ t('rn.d.none') }}</span></span>
        <span>{{ t('rn.d.usedBy') }}</span><span>{{ usedBy(runner) || '—' }}</span>
      </section>
    </template>
    <template v-else>
      <div class="rn-det-head"><div><h3>{{ group }}</h3><span class="hintline">{{ count(detail.runners.length) }}</span></div></div>
      <div class="ppl-grid"><RunnerCard v-for="r in detail.runners" :key="r.id" :runner="r" :runs="runs" @open="openRunner" /></div>
    </template>

    <h4 class="pf-rn-h">{{ t('rn.d.now') }}</h4>
    <section v-if="detail.now.length" class="pf-rn-box"><RunRow v-for="r in detail.now" :key="r.id" :r="r" :runners="runners" :busy="st.busy" @open="id => st.run = id" @stop="stop" @answer="answer" /></section>
    <p v-else class="hintline">{{ runner && runner.state === 'off' ? t('rn.d.offNow', { time: ago(runner.seen) }) : t('rn.d.free', { group }) }}</p>

    <h4 class="pf-rn-h">{{ t('rn.d.wait', { group }) }}</h4>
    <section v-if="detail.waits.length" class="pf-rn-box"><RunRow v-for="r in detail.waits" :key="r.id" :r="r" :runners="runners" :busy="st.busy" @open="id => st.run = id" @stop="stop" @answer="answer" /></section>
    <p v-else class="hintline">{{ t('rn.d.waitNone') }}</p>

    <h4 class="pf-rn-h">{{ t(runner ? 'rn.d.last' : 'rn.d.lastGroup') }}</h4>
    <section v-if="detail.last.length" class="pf-rn-box"><RunRow v-for="r in detail.last" :key="r.id" :r="r" :runners="runners" :busy="st.busy" @open="id => st.run = id" /></section>
    <p v-else class="hintline">{{ t('rn.d.lastNone') }}</p>

    <span v-if="runner && admin" class="pf-rn-acts rn-det-acts">
      <button v-if="st.removing !== runner.id" type="button" class="btn sm" :disabled="st.busy" @click="st.removing = runner.id">{{ t('rn.remove') }}</button>
      <span v-else class="pf-rn-confirm" role="group" :aria-label="t('rn.removeQ', { name: runner.name })">
        <span>{{ t('rn.removeQ', { name: runner.name }) }}</span>
        <button type="button" class="btn sm" :disabled="st.busy" @click="st.removing = ''">{{ t('rn.cancel') }}</button>
        <button type="button" class="btn sm" :disabled="st.busy" @click="remove(runner.id)">{{ t('rn.remove') }}</button>
      </span>
    </span>
  </div>

  <div v-else class="pf-rn">
    <p v-if="st.loading" class="hintline">{{ t('rpx.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('rn.err.load') }}</p>
    <template v-else>
      <p v-if="st.data.example" class="hintline">{{ t('rn.example') }}</p>
      <p v-if="st.msg" class="err" role="alert">{{ st.msg }}</p>

      <div class="pf-rn-h rn-top" data-anleitung="runner.groups"><span>{{ t('rn.groups') }}</span><button v-if="admin && runners.length" type="button" class="btn sm" data-anleitung="runner.add" @click="st.join = true">{{ t('rn.join') }}</button></div>
      <template v-if="!runners.length">
        <p class="hintline">{{ t('rn.none') }}</p>
        <section class="rn-ex">
          <header><b>{{ t('rn.ex.title') }}</b><span class="rn-tag">{{ t('rn.ex.tag') }}</span>
            <button v-if="admin" type="button" class="btn primary sm" data-anleitung="runner.add" @click="st.join = true">{{ t('rn.join') }}</button>
            <span v-else class="hintline">{{ t('rn.join.admin') }}</span>
          </header>
          <div class="ppl-grid"><RunnerCard v-for="r in example.runners" :key="r.id" :data-anleitung="r === example.runners[0] ? 'runner.card' : null" :runner="r" :runs="example.runs" static /></div>
        </section>
      </template>
      <template v-for="g in groups" :key="g.id">
        <button type="button" class="rn-gh" :aria-label="t('rn.openGroup', { group: g.id })" @click="openGroup(g.id)"><b>{{ g.id }}</b><span class="hintline">{{ count(g.runners.length) }}</span></button>
        <div class="ppl-grid"><RunnerCard v-for="r in g.runners" :key="r.id" :data-anleitung="g === groups[0] && r === g.runners[0] ? 'runner.card' : null" :runner="r" :runs="runs" @open="openRunner" /></div>
      </template>
      <p v-if="runners.length && !admin && !st.data.example" class="hintline">{{ t('rn.join.admin') }}</p>

      <h4 class="pf-rn-h" data-anleitung="runner.queue">{{ t('rn.queue') }}</h4>
      <p v-if="!queue.length" class="hintline">{{ t('rn.queue.empty') }}</p>
      <section v-else class="pf-rn-box"><RunRow v-for="r in queue" :key="r.id" :r="r" :runners="runners" :busy="st.busy" :example="!!st.data.example" @open="id => st.run = id" @stop="stop" @answer="answer" /></section>
    </template>
    <RunnerJoin v-if="st.join" :groups="groupIds" @close="st.join = false" @joined="joined" @open="fromJoin" />
  </div>`,
};
