import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onPlatformLive } from '../core/platform-live.js';
import { tools, loadTools, openBoard, visibleTools, isAgent } from '../core/tools.js';
import DialogShell from './DialogShell.js';
import Avatar from './Avatar.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';
import WorkroomTalk from './WorkroomTalk.js';
import { example } from '../core/workroom-glance.js';
import { platform, inBrowser } from '../core/platform.js';
import { tone } from '../core/people.js';
import { initials as peopleInitials } from '../core/people.js';

/**
 * Werkraum on a project of trinity-internal (A11, contract 1.19; design entwicklung/design/werkraum-v1.html,
 * docs/werkraum.md): several people and their agents in one repo at the same time.
 * Not open: the form „Werkraum starten“ with its rules (Danger-Zone hart | weich, Bereich Dateien | Funktionen, where
 * agents run, when an area is free, whether a person may assign). Open: who works on what, the areas in the repo,
 * the Verlauf — and per Danger-Zone a thread to clarify it. A Server-Workspace starts from here and lands as a card
 * on this workbench's Konsolen-Board.
 */
const PC = ['var(--wire-1)', 'var(--wire-3)', 'var(--wire-2)', 'var(--wire-6)', 'var(--accent-text)'];

export default {
  components: { Avatar, PlatformError, StateLine, WorkroomTalk, DialogShell },
  props: { id: { type: String, required: true }, name: { type: String, default: '' }, talkOnly: { type: Boolean, default: false } },   // talkOnly: only the Absprache (the chat channel „Werkraum“)
  setup(props) {
    const st = reactive({ loading: true, error: '', s: null, form: { name: '', base: '', dangerZone: 'hart', area: 'datei', where: 'beide', ttlMin: 2, humansResolve: true, live: true, approvals: true },
      busy: false, msg: '', bad: false, confirmClose: false, zone: '', text: '', parts: {}, ws: { open: false, name: '', tool: 'claude', task: '', areas: '', prompt: '' }, collab: { agent: null, tool: '', task: '', tasks: [], busy: false, err: '', waiting: '' } });

    // trinity-internal in the browser: looking, the Absprache and the Danger-Zones work; what needs the consoles of a
    // computer (Mitverfolgen, Mitarbeiten, Server-Workspaces) does not and is not offered (docs/internal-im-browser.md)
    const browser = inBrowser();
    async function load() {
      try {
        const r = await api.werkraum(props.id);
        // the preview (no server, or this project not on it): the example Werkraum, read-only (core/workroom-glance.js)
        if (!r.ok && platform.preview) { st.error = ''; st.s = example(); }
        else if (!r.ok) { st.error = r.error || 'server'; st.s = null; }
        else { st.error = ''; st.s = r; if (!st.form.name) st.form.name = ''; }
      } catch { st.error = 'server'; }
      st.loading = false;
    }
    watch(() => props.id, () => { Object.assign(st, { loading: true, s: null, zone: '', msg: '' }); load(); }, { immediate: true });
    let timer = null;
    const later = () => { clearTimeout(timer); timer = setTimeout(load, 300); };
    const off = onPlatformLive(n => { if (st.s && n.project === st.s.project && n.live === 'werkraum') later(); });
    onBeforeUnmount(() => { off(); clearTimeout(timer); clearTimeout(collabT); });

    const w = computed(() => (st.s && st.s.werkraum) || null);
    const rules = computed(() => (w.value ? w.value.rules : null));
    const people = computed(() => {
      const by = new Map();
      for (const a of (st.s ? st.s.agents : [])) { if (!by.has(a.person.id)) by.set(a.person.id, { ...a.person, agents: [] }); by.get(a.person.id).agents.push(a); }
      return [...by.values()];
    });
    // the tone of a person comes from the id (design standard C, core/people.js): the same as under Personen, and the
    // area chips take it with them (--pc from the person's --ca)
    const toneCls = pid => 'pfx-k' + tone(pid);
    const colorOf = pid => { const ids = people.value.map(p => p.id); const i = ids.indexOf(pid); return PC[(i < 0 ? ids.length : i) % PC.length]; };
    const agent = id => (st.s ? st.s.agents.find(a => a.id === id) : null);
    const who = id => { const a = agent(id); return a ? a.person.name + ' · ' + a.name : t('wr.gone'); };
    const initials = peopleInitials;
    const openZones = computed(() => (st.s ? st.s.zones.filter(z => z.state === 'open') : []));
    const inZone = a => openZones.value.find(z => z.agents.includes(a.id));
    const mine = id => !!(st.s && st.s.mine && st.s.mine.includes(id));
    const myAgent = z => z.agents.find(mine);
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };

    // the areas in the repo: every held area with who holds it, Danger-Zones on top
    const areas = computed(() => {
      if (!st.s) return [];
      const rows = new Map();
      for (const a of st.s.agents) for (const x of a.areas) { if (!rows.has(x)) rows.set(x, { area: x, holders: [] }); rows.get(x).holders.push(a); }
      for (const z of openZones.value) { if (!rows.has(z.area)) rows.set(z.area, { area: z.area, holders: [] }); rows.get(z.area).zone = z; }
      return [...rows.values()].sort((a, b) => (b.zone ? 1 : 0) - (a.zone ? 1 : 0) || a.area.localeCompare(b.area));
    });

    // the Verlauf in words
    function line(e) {
      const p = e.person ? e.person.name : '';
      // an agent no longer there: its person and the name the event kept
      const a = e.agent ? (agent(e.agent) ? who(e.agent) : [p, e.text].filter(Boolean).join(' · ') || t('wr.gone')) : p;
      const list = (e.areas || []).join(', ');
      return t('wr.ev.' + e.kind, { who: a, person: p, areas: list, path: e.path || '', text: e.text || '', agents: (e.agents || []).map(who).join(' · ') });
    }

    async function start() {
      st.busy = true; st.msg = ''; st.bad = false; st.what = 'dsp.wr.start';
      const r = await api.werkraumPost('start', { id: props.id, ...st.form, name: st.form.name.trim() }).catch(() => ({ ok: false }));
      st.busy = false;
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; return; }
      await load();
    }
    async function close() {
      const r = await api.werkraumPost('close', { id: props.id }).catch(() => ({ ok: false }));
      st.what = 'dsp.wr.close';
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; return; }
      st.confirmClose = false; await load();
    }

    // ── the thread of one Danger-Zone ──
    const zone = computed(() => (st.s && st.zone ? st.s.zones.find(z => z.id === st.zone) : null));
    function openZone(z) {
      st.zone = z.id; st.text = '';
      st.parts = Object.fromEntries(z.agents.map(a => [a, ((z.proposal && z.proposal.parts.find(p => p.agent === a)) || { areas: [z.area] }).areas.join('\n')]));
    }
    const mayAct = z => z.agents.some(a => { const x = agent(a); return x && st.s && x.person.id === st.s.me; });
    const voted = z => !!(z.proposal && z.agents.filter(mine).every(a => z.proposal.votes.includes(a)));
    async function zoneCall(kind, body) {
      st.msg = ''; st.bad = false; st.what = 'dsp.wr.zone';
      const r = await api.werkraumPost(kind, { id: props.id, zone: st.zone, ...body }).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; return false; }
      await load(); return true;
    }
    async function say() { const text = st.text.trim(); if (text && await zoneCall('message', { text })) st.text = ''; }
    const propose = () => zoneCall('propose', { parts: zone.value.agents.map(a => ({ agent: a, areas: String(st.parts[a] || '').split(/[\n,]+/).map(x => x.trim()).filter(Boolean) })) });
    const decide = (action, to) => zoneCall('decide', { action, ...(to ? { to } : {}) });
    // Annehmen / Ablehnen right in the Absprache (components/WorkroomTalk.js)
    async function decideIn(z, action) { st.zone = z.id; await decide(action); st.zone = ''; }

    // ── Server-Workspaces ──
    const wsOn = computed(() => !!(st.s && st.s.workspaces && st.s.workspaces.on && rules.value && rules.value.where !== 'lokal'));
    async function startWs() {
      const f = st.ws; st.msg = ''; st.bad = false; st.what = 'dsp.wr.ws';
      if (!tools.key) await loadTools();
      const r = await api.toolPost('workroom/workspace', { name: f.name.trim() || f.task || 'Workspace', tool: f.tool, task: f.task.trim(), prompt: f.prompt.trim(),
        areas: f.areas.split(/[\n,]+/).map(x => x.trim()).filter(Boolean) }, tools.key).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; return; }
      Object.assign(st.ws, { open: false, name: '', task: '', areas: '', prompt: '' });
      st.msg = t('wr.ws.started', { branch: r.workspace.branch });
      await loadTools();
      await load();
    }
    const toBoard = () => openBoard();
    // Mitverfolgen: another person's agent as a read-only card on the Konsolen-Board
    async function follow(a) {
      st.what = 'wr.f.live'; st.msg = ''; st.bad = false;
      const r = await api.werkraumPost('follow', { agent: a.id }).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; return; }
      await loadTools(); toBoard();
    }

    // Mitarbeiten: my agent in its own Arbeitsstand on another person's branch, matched live through the server
    const agentTools = computed(() => visibleTools().filter(isAgent));
    async function openCollab(a) {
      if (!tools.key) await loadTools();
      Object.assign(st.collab, { agent: a, tool: (agentTools.value[0] || {}).id || '', task: '', tasks: [], busy: false, err: '', waiting: '' });
      try { const r = await api.tasks(); st.collab.tasks = (r.tasks || []).filter(x => x.id || x.key); } catch { /* without tasks */ }
    }
    async function collab() {
      const c = st.collab;
      if (!c.agent || !c.tool || c.busy) return;
      c.busy = true; c.err = '';
      const r = await api.toolPost('workroom/collaborate', { agent: c.agent.id, tool: c.tool, task: c.task }, tools.key).catch(() => ({ ok: false }));
      c.busy = false;
      if (!r.ok) { c.err = t('wr.err.' + (r.error || 'server')); return; }
      c.busy = true; c.waiting = r.request;
      collabT = setTimeout(() => waitCollab(r.request), 1200);
    }
    // nothing starts before the other person said yes; the workbench waits, this only shows how it stands
    let collabT = 0;
    async function waitCollab(id) {
      const c = st.collab;
      const r = await api.toolPost('workroom/collaborate', { request: id }, tools.key).catch(() => ({ ok: false }));
      if (c.waiting !== id) return;
      if (r.ok && r.state === 'started') { c.waiting = ''; c.busy = false; c.agent = null; await loadTools(); toBoard(); return; }
      if (r.ok && (r.state === 'open' || r.state === 'starting')) { collabT = setTimeout(() => waitCollab(id), 1200); return; }
      c.waiting = ''; c.busy = false;
      c.err = t('wr.err.' + (r.error || r.state || 'server'));
    }
    function closeCollab() {
      const c = st.collab;
      clearTimeout(collabT);
      if (c.waiting) api.toolPost('workroom/collaborate', { request: c.waiting, cancel: true }, tools.key).catch(() => {});
      Object.assign(c, { agent: null, waiting: '', busy: false });
    }

    // Zustimmung: the question to me about my agent, and who works along with it
    const joinsOf = a => (st.s ? (st.s.joins || []).filter(q => q.agent === a.id) : []);
    const alongOf = a => (a.along || []).filter(g => g.branch === a.branch);
    async function answerJoin(q, value) {
      st.what = 'wr.along.title'; st.msg = ''; st.bad = false;
      const r = await api.werkraumPost('answer-join', { id: props.id, join: q.id, answer: value }).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; }
      await load();
    }
    async function endAlong(a, g) {
      st.what = 'wr.along.title'; st.msg = ''; st.bad = false;
      const r = await api.werkraumPost('end-along', { id: props.id, agent: a.id, person: g.id }).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; }
      await load();
    }

    // Freigaben: the open questions of other people's agents, one answer for exactly one action
    const asksOf = a => (st.s && !mine(a.id) ? (st.s.approvals || []).filter(q => q.agent === a.id) : []);
    async function answer(q, value) {
      st.what = 'wr.ask.title'; st.msg = ''; st.bad = false;
      const r = await api.werkraumPost('answer', { id: props.id, approval: q.id, answer: value }).catch(() => ({ ok: false }));
      if (!r.ok) { st.msg = t('wr.err.' + (r.error || 'server')); st.bad = true; }
      await load();
    }

    return { browser, closeCollab, joinsOf, alongOf, answerJoin, endAlong, agentTools, openCollab, collab, asksOf, answer, t, st, w, rules, people, colorOf, toneCls, who, initials, openZones, inZone, mine, myAgent, when, areas, line, start, close, zone, openZone, mayAct, voted, say, propose, decide, wsOn, startWs, toBoard, follow, agent, decideIn, load };
  },
  template: `
  <div class="wr">
    <StateLine v-if="st.loading" loading />
    <PlatformError v-else-if="st.error" :what="t('dsp.load.wr')" :text="t('wr.err.' + st.error)" :todo="browser ? '-' : t('wr.why')" />

    <!-- not open: start it -->
    <div v-else-if="!w" class="wr-start">
      <div class="wr-intro">
        <h3>{{ t('wr.title', { name }) }}</h3>
        <p class="p">{{ t('wr.none') }}</p>
      </div>
      <form v-if="st.s.mayStart" class="wr-form" @submit.prevent="start">
        <h4>{{ t('wr.start') }}</h4>
        <div class="wr-f2">
          <label class="wr-f"><span>{{ t('wr.f.name') }}</span><input v-model="st.form.name" class="inp" required maxlength="120"></label>
          <label class="wr-f"><span>{{ t('wr.f.base') }}</span><input v-model="st.form.base" class="inp" placeholder="main" maxlength="200"></label>
        </div>
        <fieldset class="wr-f"><legend>{{ t('wr.f.dz') }}</legend>
          <label class="wr-opt"><input v-model="st.form.dangerZone" type="radio" value="hart"><b>{{ t('wr.dz.hart') }}</b><span>{{ t('wr.dz.hart.say') }}</span></label>
          <label class="wr-opt"><input v-model="st.form.dangerZone" type="radio" value="weich"><b>{{ t('wr.dz.weich') }}</b><span>{{ t('wr.dz.weich.say') }}</span></label>
        </fieldset>
        <fieldset class="wr-f"><legend>{{ t('wr.f.area') }}</legend>
          <label class="wr-opt"><input v-model="st.form.area" type="radio" value="datei"><b>{{ t('wr.area.datei') }}</b><span>{{ t('wr.area.datei.say') }}</span></label>
          <label class="wr-opt"><input v-model="st.form.area" type="radio" value="symbol"><b>{{ t('wr.area.symbol') }}</b><span>{{ t('wr.area.symbol.say') }}</span></label>
        </fieldset>
        <fieldset class="wr-f"><legend>{{ t('wr.f.live') }}</legend>
          <label class="wr-opt"><input v-model="st.form.live" type="radio" :value="true"><b>{{ t('wr.live.on') }}</b><span>{{ t('wr.live.on.say') }}</span></label>
          <label class="wr-opt"><input v-model="st.form.live" type="radio" :value="false"><b>{{ t('wr.live.off') }}</b><span>{{ t('wr.live.off.say') }}</span></label>
        </fieldset>
        <div class="wr-f2">
          <label class="wr-f"><span>{{ t('wr.f.where') }}</span>
            <select v-model="st.form.where" class="inp"><option value="beide">{{ t('wr.where.beide') }}</option><option value="lokal">{{ t('wr.where.lokal') }}</option><option value="server">{{ t('wr.where.server') }}</option></select>
            <small class="hintline">{{ t('wr.f.where.say') }}</small></label>
          <label class="wr-f"><span>{{ t('wr.f.ttl') }}</span>
            <select v-model.number="st.form.ttlMin" class="inp"><option :value="2">2 min</option><option :value="5">5 min</option><option :value="15">15 min</option></select>
            <small class="hintline">{{ t('wr.f.ttl.say') }}</small></label>
        </div>
        <label class="wr-chk"><input v-model="st.form.approvals" type="checkbox"> {{ t('wr.f.approvals') }}</label>
        <label class="wr-chk"><input v-model="st.form.humansResolve" type="checkbox"> {{ t('wr.f.humans') }}</label>
        <PlatformError v-if="st.msg && st.bad" :what="t(st.what)" :text="st.msg" todo="-" />
        <p v-else-if="st.msg" class="share-msg" role="status">{{ st.msg }}</p>
        <div class="wr-acts"><button class="btn primary" type="submit" :disabled="st.busy || !st.form.name.trim()">{{ t('wr.start.go') }}</button></div>
      </form>
      <p v-else class="hintline">{{ t('wr.start.no') }}</p>
    </div>

    <!-- open -->
    <div v-else-if="talkOnly" class="wr-talkonly"><WorkroomTalk :s="st.s" :pid="id" :line="line" :who="who" :may-act="mayAct" :voted="voted" @zone="openZone" @decide="decideIn" @said="load" /></div>
    <template v-else>
      <div class="wr-head" data-anleitung="projekt-werkraum.kopf">
        <div class="wr-hn"><h3>{{ w.name }}</h3><small>{{ t('wr.head', { base: w.base, by: w.by.name, at: when(w.at) }) }}</small></div>
        <span class="wr-sp"></span>
        <span class="wr-faces" :aria-label="t('wr.people', { n: people.length })"><Avatar v-for="p in people" :key="p.id" class="wr-av" :name="p.name" :id="p.id" /></span>
        <span class="wr-rules">
          <span class="wr-rule">{{ t('wr.f.dz') }} <b>{{ t('wr.dz.' + rules.dangerZone) }}</b></span>
          <span class="wr-rule">{{ t('wr.f.area') }} <b>{{ t('wr.area.' + rules.area) }}</b></span>
          <span class="wr-rule">{{ t('wr.free.after') }} <b>{{ rules.ttlMin }} min</b></span>
          <span class="wr-rule">{{ t('wr.f.live') }} <b>{{ t(rules.live ? 'wr.live.on' : 'wr.live.off') }}</b></span>
          <span class="wr-rule">{{ t('wr.approvals') }} <b>{{ t(rules.approvals ? 'wr.live.on' : 'wr.live.off') }}</b></span>
        </span>
        <button v-if="wsOn && st.s.local" class="btn sm" type="button" :aria-expanded="String(st.ws.open)" @click="st.ws.open = !st.ws.open">+ {{ t('wr.ws.new') }}</button>
        <button v-if="st.s.mayClose" class="link" type="button" @click="st.confirmClose = !st.confirmClose">{{ t('wr.close') }}</button>
      </div>
      <p v-if="st.s.example" class="hintline">{{ t('wr.ex.note') }}</p>
      <p v-else-if="browser" class="hintline">{{ t('wr.browser') }}</p>
      <div v-if="st.confirmClose" class="wr-confirm" role="alertdialog"><span>{{ t('wr.close.ask') }}</span><button class="btn sm" type="button" @click="close">{{ t('wr.close.yes') }}</button><button class="link" type="button" @click="st.confirmClose = false">{{ t('tf.remove.no') }}</button></div>
      <form v-if="st.ws.open" class="wr-form wr-wsform" @submit.prevent="startWs">
        <h4>{{ t('wr.ws.new') }}</h4>
        <p class="hintline">{{ t('wr.ws.say', { adapter: st.s.workspaces.adapter, cpus: st.s.workspaces.limits.cpus, mem: st.s.workspaces.limits.memoryMb, hours: st.s.workspaces.limits.hours }) }}</p>
        <div class="wr-f2">
          <label class="wr-f"><span>{{ t('wr.f.name') }}</span><input v-model="st.ws.name" class="inp" maxlength="120"></label>
          <label class="wr-f"><span>{{ t('wr.ws.tool') }}</span><select v-model="st.ws.tool" class="inp"><option value="claude">Claude</option><option value="copilot">Copilot</option><option value="shell">{{ t('wr.ws.shell') }}</option></select></label>
        </div>
        <div class="wr-f2">
          <label class="wr-f"><span>{{ t('wr.ws.task') }}</span><input v-model="st.ws.task" class="inp" placeholder="T-…" maxlength="40"></label>
          <label class="wr-f"><span>{{ t('wr.ws.areas') }}</span><input v-model="st.ws.areas" class="inp" placeholder="src/druck/**" spellcheck="false"></label>
        </div>
        <label class="wr-f"><span>{{ t('wr.ws.prompt') }}</span><textarea v-model="st.ws.prompt" class="inp" rows="2"></textarea></label>
        <div class="wr-acts"><button class="link" type="button" @click="st.ws.open = false">{{ t('tf.remove.no') }}</button><button class="btn primary" type="submit">{{ t('wr.ws.go') }}</button></div>
      </form>
      <PlatformError v-if="st.msg && st.bad" :what="t(st.what)" :text="st.msg" todo="-" />
      <p v-else-if="st.msg" class="share-msg" role="status">{{ st.msg }} <button v-if="!st.bad && st.ws" class="link" type="button" @click="toBoard">{{ t('wr.ws.board') }}</button></p>

      <div class="wr-cols">
        <section class="wr-col" data-anleitung="projekt-werkraum.wer">
          <h5>{{ t('wr.who') }}<small>{{ t('wr.agents', { n: st.s.agents.length }) }}</small></h5>
          <p v-if="!st.s.agents.length" class="tf-empty">{{ t('wr.who.none') }}</p>
          <div v-for="p in people" :key="p.id" class="wr-person">
            <b><Avatar class="wr-av" :name="p.name" :id="p.id" />{{ p.name }}</b>
            <div v-for="a in p.agents" :key="a.id" class="wr-agent" :class="{ dz: inZone(a), soft: inZone(a) && inZone(a).mode === 'weich' }">
              <i class="kb-st" :class="inZone(a) ? 's-dz' : 's-' + (a.status || 'shell')"></i>
              <span class="wr-an"><b>{{ a.name }}</b><small v-if="a.task">{{ a.task }}</small></span>
              <span class="wr-chips"><code v-for="x in a.areas" :key="x" class="wr-zone" :class="toneCls(p.id)" style="--pc: var(--ca)">{{ x }}</code></span>
              <small class="wr-where">{{ a.where === 'server' ? '☁ ' + t('wr.where.server.one') : t('wr.where.lokal.one') }}<template v-if="a.branch"> · ⑂ {{ a.branch }}</template></small>
              <small v-if="a.watchers && a.watchers.length" class="wr-where" style="grid-column: 1 / -1">{{ t('tb.watch', { names: a.watchers.map(x => x.name).join(', ') }) }}</small>
              <span v-if="rules.live && !mine(a.id) && a.where !== 'server' && !st.s.example && !browser" class="kb-askb" style="grid-column: 1 / -1">
                <button class="btn sm" type="button" @click="follow(a)">{{ t('wr.f.live') }}</button>
                <button v-if="a.branch" class="btn sm" type="button" @click="openCollab(a)">{{ t('wr.collab') }}</button>
              </span>
              <small v-if="a.sync" class="wr-where" style="grid-column: 1 / -1">{{ t('wr.collab.sync') }}</small>
              <small v-for="g in alongOf(a)" :key="g.id" class="wr-where" style="grid-column: 1 / -1">{{ t('tb.sync', { names: g.name }) }} <button v-if="mine(a.id)" class="link" type="button" @click="endAlong(a, g)">{{ t('wr.along.end') }}</button></small>
              <div v-for="q in joinsOf(a)" :key="q.id" class="wr-ask" role="group" :aria-label="t('wr.along.title')">
                <b>{{ t('wr.along.ask', { name: q.by.name }) }}</b>
                <small>{{ t('wr.along.say', { name: q.by.name }) }}</small>
                <span class="kb-askb"><button class="btn primary sm" type="button" @click="answerJoin(q, 'allow')">{{ t('wr.along.allow') }}</button><button class="btn sm" type="button" @click="answerJoin(q, 'deny')">{{ t('wr.along.deny') }}</button></span>
              </div>
              <div v-for="q in asksOf(a)" :key="q.id" class="wr-ask" role="group" :aria-label="t('wr.ask.title')">
                <b>{{ t('wr.ask.title') }}</b>
                <code>{{ q.tool }} · {{ q.what }}</code>
                <small>{{ t('wr.ask.say', { name: p.name }) }}</small>
                <span class="kb-askb"><button class="btn primary sm" type="button" @click="answer(q, 'allow')">{{ t('wr.ask.allow') }}</button><button class="btn sm" type="button" @click="answer(q, 'deny')">{{ t('wr.ask.deny') }}</button></span>
              </div>
            </div>
          </div>
        </section>
        <section class="wr-col" data-anleitung="projekt-werkraum.bereiche">
          <h5>{{ t('wr.areas') }}<small>{{ w.base }}</small></h5>
          <p v-if="!areas.length" class="tf-empty">{{ t('wr.areas.none') }}</p>
          <div v-else class="wr-tree">
            <div v-for="r in areas" :key="r.area" class="wr-row" :class="{ dz: r.zone, soft: r.zone && r.zone.mode === 'weich' }">
              <code>{{ r.area }}</code>
              <span v-if="r.zone" class="wr-dztag">{{ t('wr.dz') }}</span>
              <span class="wr-sp"></span>
              <Avatar v-for="a in r.holders" :key="a.id" class="wr-av s" :size="20" :name="a.person.name" :id="a.person.id" :title="a.person.name + ' · ' + a.name" />
              <button v-if="r.zone" class="btn sm" type="button" @click="openZone(r.zone)">{{ t('wr.clarify') }}</button>
            </div>
          </div>
          <template v-if="st.s.overlaps.length">
            <h5>{{ t('wr.overlaps') }}</h5>
            <p v-for="o in st.s.overlaps" :key="o.path" class="wr-ov"><code>{{ o.path }}</code> {{ o.agents.map(who).join(' · ') }}</p>
          </template>
          <p class="hintline">{{ t('wr.areas.how') }}</p>
        </section>
        <!-- the Absprache: talk, the Verlauf and the Danger-Zones in one list (design werkraum-sichtbar) -->
        <section class="wr-col wr-talkcol" data-anleitung="projekt-werkraum.absprache">
          <h5>{{ t('wr.talk') }}<small>{{ t('wr.live') }}</small></h5>
          <WorkroomTalk :s="st.s" :pid="id" :line="line" :who="who" :may-act="mayAct" :voted="voted" @zone="openZone" @decide="decideIn" @said="load" />
        </section>
      </div>

      <DialogShell v-if="st.collab.agent" :title="t('wr.collab.title', { name: st.collab.agent.person.name })" size="md" @close="closeCollab">
        <form id="wr-collab-form" class="kb-form ue-kbform" @submit.prevent="collab">
          <label class="kb-f"><span>{{ t('wr.collab.agent') }}</span>
            <select v-model="st.collab.tool" class="inp"><option v-for="x in agentTools" :key="x.id" :value="x.id">{{ x.name }}</option></select></label>
          <div class="kb-f"><span>{{ t('tb.f.branch') }}</span><code class="inp mono">{{ st.collab.agent.branch }}</code></div>
          <div class="kb-f"><span>{{ t('wr.collab.dir') }}</span><small>{{ t('wr.collab.dir.say') }}</small></div>
          <div class="kb-f"><span>{{ t('wr.collab.sync') }}</span><small>{{ t('wr.collab.sync.say') }}</small></div>
          <label class="kb-f"><span>{{ t('tb.f.task') }} <small>{{ t('tb.f.task.hint') }}</small></span>
            <select v-model="st.collab.task" class="inp"><option value="">–</option><option v-for="x in st.collab.tasks" :key="x.id || x.key" :value="x.id || x.key">{{ (x.id || x.key) + ' · ' + x.title }}</option></select></label>
          <p v-if="st.collab.waiting" class="hintline" role="status">{{ t('wr.collab.wait', { name: st.collab.agent.person.name }) }}</p>
          <p v-if="st.collab.err" class="err" role="alert"><b>{{ st.collab.err }}</b></p>
        </form>
        <template #foot>
          <button class="btn" type="button" @click="closeCollab">{{ t('tb.cancel') }}</button>
          <button class="btn primary" type="submit" form="wr-collab-form" :disabled="st.collab.busy || !st.collab.tool">{{ t('wr.collab.send') }}</button>
        </template>
      </DialogShell>

      <!-- the thread of a Danger-Zone -->
      <div v-if="zone" class="wr-thread" role="dialog" :aria-label="t('wr.thread', { area: zone.area })">
        <div class="wr-th-head">
          <span class="wr-pill" :class="{ soft: zone.mode === 'weich' }">{{ t('wr.dz') }} · {{ t('wr.dz.' + zone.mode) }}</span>
          <code>{{ zone.area }}</code>
          <span class="wr-sp"></span>
          <span v-if="zone.state !== 'open'" class="wr-rule">{{ t('wr.res.' + zone.resolution.how) }}</span>
          <button class="tl-x" type="button" :aria-label="t('pw.close')" @click="st.zone = ''">✕</button>
        </div>
        <div class="wr-msgs">
          <div v-for="m in zone.messages" :key="m.id" class="wr-msg" :class="m.kind">
            <span class="wr-mh"><b>{{ m.agent ? who(m.agent) : m.by.name }}</b><small v-if="m.agent">{{ t('wr.for', { name: m.by.name }) }}</small><small>{{ when(m.at) }}</small></span>
            <span class="wr-mb">{{ m.text }}</span>
          </div>
        </div>
        <div v-if="zone.state === 'open'" class="wr-prop">
          <span class="wr-k">{{ zone.proposal ? t('wr.prop') : t('wr.prop.new') }}</span>
          <label v-for="a in zone.agents" :key="a" class="wr-f"><span>{{ who(a) }}</span><textarea v-model="st.parts[a]" class="inp" rows="2" spellcheck="false"></textarea></label>
          <small class="hintline">{{ rules.area === 'symbol' ? t('wr.prop.sym') : t('wr.prop.file') }}</small>
          <p v-if="zone.proposal" class="wr-votes">{{ t('wr.votes', { names: zone.proposal.votes.map(who).join(', ') || '–' }) }} · {{ zone.mode === 'hart' ? t('wr.votes.hart') : t('wr.votes.weich') }}</p>
          <div class="wr-acts">
            <button v-if="mayAct(zone)" class="btn sm" type="button" @click="propose">{{ t('wr.prop.send') }}</button>
            <button v-if="zone.proposal && mayAct(zone) && !voted(zone)" class="btn primary sm" type="button" @click="decide('accept')">{{ t('wr.accept') }}</button>
            <button v-if="zone.proposal && mayAct(zone)" class="link" type="button" @click="decide('reject')">{{ t('wr.reject') }}</button>
            <template v-if="rules.humansResolve">
              <span class="wr-sp"></span>
              <button v-for="a in zone.agents" :key="'as-' + a" class="link" type="button" @click="decide('assign', a)">{{ t('wr.assign', { name: who(a) }) }}</button>
            </template>
          </div>
        </div>
        <div v-else-if="zone.undoable && mayAct(zone)" class="wr-acts"><button class="btn sm" type="button" @click="decide('undo')">{{ t('wr.undo') }}</button></div>
        <form class="wr-say" @submit.prevent="say"><input v-model="st.text" class="inp" :placeholder="t('wr.say.ph')" maxlength="4000"><button class="btn" type="submit" :disabled="!st.text.trim()">{{ t('wr.say') }}</button></form>
      </div>
    </template>
  </div>`,
};
