import { reactive, computed, onMounted, onUnmounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, show } from '../core/store.js';
import { openConnection } from '../core/areas.js';
import { platform, loadHandIns } from '../core/platform.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';

/**
 * trinity-internal › Personen › Team (A6, entwicklung/design/team-compute.html step 4):
 * who is there and which agents run, hand-overs to me and from me, and "Übergeben".
 *
 * Presence is off until the person switches it on here; then the workbench reports every half
 * minute (agent names and task numbers only). The list refreshes while it is open.
 * A hand-over is a request: the other person's agent runs under their own access once they accept.
 * Accepting fetches the branch (not checked out) and puts the task into Aufgaben (platform-handover.js);
 * „Angenommen“ shows what is here of it, „Auf den Branch wechseln“ stays the person's click.
 */
export default {
  components: { Avatar, PlatformError, StateLine },
  props: { connected: { type: Boolean, default: false } },
  setup(props) {
    const st = reactive({ loading: true, error: '', people: [], on: false, me: '', incoming: [], outgoing: [], branch: '', tasks: [], busy: false, msg: '', bad: false, what: '', steps: {} });
    // „Der Server“ is „die Plattform“ everywhere else (R gleiche Wörter)
    const errText = code => t(code === 'server' ? 'pst.err.server' : 'ho.err.' + code);
    const give = reactive({ to: '', task: '', branch: '', note: '' });
    let timer = null;

    async function load() {
      if (!props.connected) { st.loading = false; return; }
      try {
        const [p, h] = await Promise.all([api.presence(), api.handovers()]);
        if (!p.ok) { st.error = p.error; return; }
        Object.assign(st, { people: p.people, on: p.on, me: p.me, error: '' });
        if (h.ok) Object.assign(st, { incoming: h.incoming, outgoing: h.outgoing, branch: h.branch || '' });
      } catch { st.error = 'unreachable'; } finally { st.loading = false; }
    }
    onMounted(async () => {
      await load();
      timer = setInterval(load, 30 * 1000);
      try { st.tasks = ((await api.tasks()).tasks || []).filter(x => x.id); } catch { /* without tasks no hand-over */ }
      // "Aufgabe übergeben" on a profile (PlatformPerson): the form opens for that person
      if (platform.handTo) { const p = st.people.find(x => x.id === platform.handTo); if (p) startGive(p); platform.handTo = ''; }
    });
    onUnmounted(() => clearInterval(timer));

    async function toggle() {
      st.busy = true;
      try { await api.presenceSet(!st.on); st.on = !st.on; await load(); } finally { st.busy = false; }
    }
    function startGive(p) { Object.assign(give, { to: p.id, task: st.tasks[0] ? st.tasks[0].id : '', branch: st.branch, note: '' }); st.msg = ''; }
    async function send() {
      st.busy = true; st.msg = ''; st.bad = false; st.what = 'dsp.fail.handover';
      try {
        const r = await api.handOver({ ...give });
        if (!r.ok) { st.msg = errText(r.error); st.bad = true; return; }
        st.msg = t('ho.sent', { name: r.handover.to.name, id: r.handover.task.id });
        give.to = '';
        await load();
      } catch { st.msg = t('ho.err.unreachable'); st.bad = true; } finally { st.busy = false; }
    }
    async function decide(h, accept) {
      st.busy = true; st.msg = ''; st.bad = false; st.what = accept ? 'dsp.fail.accept' : 'dsp.fail.decline';
      try {
        const r = await api.handoverDecide(h.id, accept);
        if (!r.ok) { st.msg = errText(r.error); st.bad = true; return; }
        if (r.steps) st.steps[h.id] = r.steps;
        await load();
        loadHandIns();
      } catch { st.msg = t('ho.err.unreachable'); st.bad = true; } finally { st.busy = false; }
    }
    // „Angenommen“: per hand-over the steps as they are here now; a failure from the accept itself says why
    function lines(h) {
      const here = h.here || {}, done = st.steps[h.id] || [], of = s => done.find(x => x.step === s) || null;
      const out = [];
      if (h.branch) {
        const b = of('branch');
        if (here.current) out.push({ ok: true, text: t('ho.st.current', { branch: h.branch }) });
        else if (here.branch) out.push({ ok: true, text: t('ho.st.branch', { branch: h.branch }) });
        else out.push({ ok: false, text: t('ho.st.nobranch', { branch: h.branch }) + (b && b.error ? ' ' + t('ho.st.err.' + b.error) : '') });
      }
      const k = of('task');
      if (here.task) out.push({ ok: true, text: t((k && k.how === 'noted' ? 'ho.st.noted' : 'ho.st.task') + (here.task.column ? '' : '.plain'), { column: here.task.column, name: h.from.name }) + (k && k.commitError ? ' ' + t('ho.st.uncommitted') : '') });
      else out.push({ ok: false, text: t('ho.st.notask') + (k && k.error ? ' ' + t('ho.st.err.' + k.error) : '') });
      if (h.branch && here.branch && !here.current) out.push({ ok: false, text: t('ho.st.switch') });
      return out;
    }
    function openTask(h) { show('home'); app.homeTab = 'tasks'; app.showItem = { tab: 'tasks', id: h.task.id }; }
    async function switchTo(h) {
      st.busy = true; st.msg = ''; st.bad = false; st.what = 'dsp.fail.switch';
      try {
        const r = await api.handoverSwitch(h.branch);
        if (!r.ok) { st.msg = t('ho.err.switch') + (r.detail ? ' (' + r.detail + ')' : ''); st.bad = true; return; }
        st.msg = t('ho.switched', { branch: r.branch });
        await load();
      } catch { st.msg = t('ho.err.unreachable'); st.bad = true; } finally { st.busy = false; }
    }
    const open = computed(() => st.incoming.filter(h => h.state === 'open'));
    const accepted = computed(() => st.incoming.filter(h => h.state === 'accepted'));
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
    return { t, props, st, errText, give, toggle, startGive, send, decide, lines, openTask, switchTo, open, accepted, when, openConnection };
  },
  template: `
  <div class="pp">
    <div class="pp-head">
      <div><h3 class="h">{{ t('ppl.team') }}</h3><p class="p">{{ t('pp.desc') }}</p></div>
      <label v-if="props.connected" class="cn-sw"><button class="sw" type="button" role="switch" :aria-checked="String(st.on)" :disabled="st.busy" :aria-label="t('pp.visible')" @click="toggle"></button>{{ t('pp.visible') }}</label>
    </div>
    <small v-if="props.connected" class="hintline">{{ t('pp.visible.desc') }}</small>

    <div v-if="!props.connected" class="mig"><span>{{ t('pp.needServer') }}</span><button type="button" class="link" @click="openConnection('internal')">{{ t('pf.preview.settings') }}</button></div>
    <StateLine v-else-if="st.loading" loading />
    <PlatformError v-else-if="st.error" :what="t('dsp.load.ho')" :text="errText(st.error)" />
    <template v-else>
      <section v-if="open.length" class="pp-box">
        <b>{{ t('ho.incoming') }}</b>
        <div v-for="h in open" :key="h.id" class="pp-row">
          <span class="cn-name"><b><span class="uid">{{ h.task.id }}</span> {{ h.task.title }}</b>
            <small>{{ t('ho.from', { name: h.from.name, when: when(h.at) }) }}<template v-if="h.branch"> · <code>{{ h.branch }}</code></template></small>
            <small v-if="h.note">„{{ h.note }}“</small></span>
          <span class="pp-acts"><button type="button" class="btn" :disabled="st.busy" @click="decide(h, false)">{{ t('ho.decline') }}</button><button type="button" class="btn primary" :disabled="st.busy" @click="decide(h, true)">{{ t('ho.accept') }}</button></span>
        </div>
        <small class="hintline">{{ t('ho.how') }}</small>
      </section>

      <section v-if="accepted.length" class="pp-box">
        <b>{{ t('ho.accepted') }}</b>
        <div v-for="h in accepted" :key="h.id" class="pp-row pp-took">
          <span class="cn-name"><b><span class="uid">{{ h.task.id }}</span> {{ h.task.title }}</b>
            <small>{{ t('ho.from', { name: h.from.name, when: when(h.at) }) }}<template v-if="h.branch"> · <code>{{ h.branch }}</code></template></small></span>
          <span class="pp-acts">
            <button v-if="h.here && h.here.task" type="button" class="btn primary" @click="openTask(h)">{{ t('ho.open') }}</button>
            <button v-if="h.branch && h.here && h.here.branch && !h.here.current" type="button" class="btn" :disabled="st.busy" @click="switchTo(h)">{{ t('ho.switch') }}</button>
          </span>
          <ul class="pp-steps">
            <li v-for="(l, i) in lines(h)" :key="i"><span :class="l.ok ? 'y' : 'n'" aria-hidden="true">{{ l.ok ? '✓' : '–' }}</span><span>{{ l.text }}</span></li>
          </ul>
        </div>
      </section>

      <section class="pp-box">
        <b>{{ t('pp.here', { n: st.people.length }) }}</b>
        <p v-if="!st.people.length" class="p">{{ t('pp.nobody') }}</p>
        <template v-for="p in st.people" :key="p.id">
          <div class="pp-row">
            <span class="cn-name"><b class="dsp-who"><span class="dsp-face"><Avatar :name="p.name" :id="p.id" /><i class="pp-dot" :class="'is-' + p.state"></i></span>{{ p.name }}<small v-if="p.id === st.me" class="cn-role">{{ t('pp.you') }}</small></b>
              <small>{{ p.project || '' }}<template v-for="(a, i) in p.agents" :key="i"><template v-if="p.project || i"> · </template>{{ a.name }}<template v-if="a.task"> · {{ a.task }}</template></template><template v-if="!p.agents.length"> · {{ t('pp.state.here') }}</template></small></span>
            <button v-if="p.id !== st.me" type="button" class="btn" :aria-expanded="String(give.to === p.id)" @click="give.to === p.id ? (give.to = '') : startGive(p)">{{ t('ho.give') }}</button>
          </div>
          <form v-if="give.to === p.id" class="tnew pp-give" @submit.prevent="send">
            <label>{{ t('ho.task') }}<select v-model="give.task" class="inp"><option v-for="x in st.tasks" :key="x.id" :value="x.id">{{ x.id }} · {{ x.title }}</option></select></label>
            <label>{{ t('ho.branch') }}<input v-model="give.branch" class="inp mono" type="text" :placeholder="t('ho.branch.ph')"></label>
            <label style="grid-column:1/-1">{{ t('ho.note') }}<textarea v-model="give.note" class="inp" rows="2" maxlength="2000" :placeholder="t('ho.note.ph')"></textarea></label>
            <small class="hintline tnew-h">{{ t('ho.give.how', { name: p.name }) }}</small>
            <span class="tnew-b dsp-acts" style="grid-column:1/-1"><button class="btn" type="button" @click="give.to = ''">{{ t('ds.cancel') }}</button><button class="btn primary" type="submit" :disabled="st.busy || !give.task">{{ t('ho.send') }}</button></span>
          </form>
        </template>
      </section>

      <section v-if="st.outgoing.length" class="pp-box">
        <b>{{ t('ho.outgoing') }}</b>
        <div v-for="h in st.outgoing" :key="h.id" class="pp-row">
          <span class="cn-name"><b><span class="uid">{{ h.task.id }}</span> {{ h.task.title }}</b><small>{{ t('ho.to', { name: h.to.name, when: when(h.at) }) }}</small></span>
          <small class="hintline">{{ t('ho.state.' + h.state) }}</small>
        </div>
      </section>
      <PlatformError v-if="st.msg && st.bad" :what="t(st.what)" :text="st.msg" />
      <p v-else-if="st.msg" class="share-msg" style="padding:0" aria-live="polite">{{ st.msg }}</p>
    </template>
  </div>`,
};
