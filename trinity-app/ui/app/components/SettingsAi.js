import { Icon } from './Icon.js';
import { reactive, computed, onMounted, watch, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import SettingsFace from './SettingsFace.js';
import SettingsVoice from './SettingsVoice.js';
import SettingsSounds from './SettingsSounds.js';
import SettingsDraw from './SettingsDraw.js';
import SettingsCards from './SettingsCards.js';
import SettingsCallExt from './SettingsCallExt.js';
import SettingsCommands from './SettingsCommands.js';
import { cmds } from '../core/commands.js';
import { exts, loadExts } from '../core/call-ext.js';
import { app } from '../core/store.js';
import { load as loadPref, store as storePref } from '../core/storage.js';
import { cards, loadCards } from '../core/cards.js';
import { loadVoice } from '../core/voice-cloud.js';
import { sounds } from '../core/sounds.js';
import { setConns, accessTag } from '../core/chat.js';
import { reloadAiModels } from '../core/ai-models.js';
import PageHead from './PageHead.js';
import ChangePanel from './ChangePanel.js';
import ConfirmRow from './ConfirmRow.js';
import { useUnsaved } from '../core/leave.js';
import { setFolded } from '../core/fold.js';
import AiAsk from './AiAsk.js';
import WorkRoll from './WorkRoll.js';
import { askOf } from '../core/aistream.js';

/**
 * Einstellungen › KI (engine/lib/ai.js; design entwicklung/design/settings-plugins.html v5, package K1).
 * Pages, each with "← Zurück":
 *   hub    the connections in their order (the first ready one is the default) with state, models,
 *          „Prüfen“ (asks the provider / the CLI) and „Anmelden“ for a subscription (the CLI's own login);
 *          „+ Verbindung“ from a template; „Ausprobieren“: a connection, one of its models, a question,
 *          the answer as it comes; Trinity's face (components/SettingsFace.js); her voice
 *          (components/SettingsVoice.js); her sounds for moments (components/SettingsSounds.js); where the file lives
 *   edit   first what one needs: name, the API key (its value only goes into the .env), model, the models the
 *          chat offers („Im Chat“; none: only the model); under
 *          "Mehr einstellen" the technical rest: interface, access, address or program, the key's name
 * The editor is a sub-page (design standard A/B): „‹ Trinity“ above the name, the form left, the ChangePanel right
 * („Speichern und committen · Nur speichern · Abbrechen“; the key only goes into the .env). Removing asks first.
 * A message stands where it belongs: in the Verbindungen topic or below the editor. Never pushes.
 * Embedded (the setup's KI step): `start` = { id } opens that connection's editor, { template } a new one from that
 * template ('' = empty); the hub is not shown, „Zurück“ / „Abbrechen“ emit close, a save or removal emits saved.
 */
const blank = () => ({ name: '', provider: '', access: 'key', via: 'openai-compatible', url: '', command: '', key: '', model: '' });
const clone = x => JSON.parse(JSON.stringify(x));

export default {
  components: { Icon, SettingsFace, SettingsVoice, SettingsSounds, SettingsDraw, SettingsCards, SettingsCallExt, SettingsCommands, PageHead, ChangePanel, ConfirmRow, AiAsk, WorkRoll },
  props: { start: { type: Object, default: null } },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', page: 'hub', conns: [], templates: [], vias: [], file: '', env: { fields: [] },
      cur: null, was: null, tpl: null, saving: false, msg: '', bad: false, checking: {}, login: null, keyVal: '', fileEdit: null, picking: false,
      tryId: '', tryModel: '', tryText: '', run: null,
      // the outcome of the last check or save, shown at that connection: { id, ok, text }
      result: null, orig: '', sure: false, written: [] });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    // Themen (design chat-karten.html v1.2, F4): any number open, kept per person; the first time only Verbindungen
    const TOPICS = ['conn', 'commands', 'face', 'voice', 'sounds', 'draw', 'cards', 'callext'];
    const topics = reactive(Object.assign({ conn: true }, loadPref('trinity-ai-topics', null) || {}));
    function openTopic(k, on) { topics[k] = on; storePref('trinity-ai-topics', { ...topics }); }
    // „+ Eigener Befehl“ in Alle Befehle (CommandsModal) opens the topic with the form
    if (cmds.pending === 'new') topics.commands = true;
    function jump(k) {
      if (!TOPICS.includes(k)) return;
      openTopic(k, true); app.aiTopic = '';
      nextTick(() => { const el = document.querySelector('[data-trinity="settings.ai.' + k + '"]'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
    }
    onMounted(() => { loadCards(); loadExts(); if (app.aiTopic) jump(app.aiTopic); });
    watch(() => app.aiTopic, k => { if (k) jump(k); });
    const connLine = computed(() => {
      const ok = st.conns.find(c => c.state.status === 'ok');
      if (!st.conns.length) return { text: t('ai.none'), ok: false };
      return { text: ok ? (st.conns.length > 1 ? t('sai.t.conn.ok', { name: ok.name, n: st.conns.length - 1 }) : ok.name + ' ' + t('ai.state.ok')) : t('sai.t.conn.none', { n: st.conns.length }), ok: !!ok };
    });
    const cardsLine = computed(() => { const on = cards.list.filter(c => c.status === 'on').length; return { text: t('cards.summary', { on, off: cards.list.length - on }), ok: on > 0 }; });
    // Töne: on, off, or quiet now because of „Nicht stören“ (core/sounds.js)
    const soundsLine = computed(() => ({ text: t(!sounds.on ? 'snd.st.off' : sounds.dnd ? 'snd.st.dnd' : 'snd.st.on'), ok: sounds.on && !sounds.dnd }));
    const extLine = computed(() => { const on = exts.list.filter(x => x.status === 'on').length; return { text: t('pcx.summary', { on, off: exts.list.length - on }), ok: on > 0 }; });
    const errText = code => { const k = 'ai.err.' + code; const s = t(k); return s === k ? t('ai.err.other', { code }) : s; };

    // the voice settings list the connections too: they follow every change here
    // the chat and the agents' logos too, so a new connection is there at once (no reload)
    function take(r) {
      Object.assign(st, { conns: r.connections || [], templates: r.templates || [], vias: r.vias || [], file: r.file || '', env: r.env || { fields: [] } });
      loadVoice();
      if (r.connections) { setConns(r.connections); reloadAiModels(); }
    }
    async function load() {
      try { take(await api.ai()); st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
      if (!st.conns.find(c => c.id === st.tryId)) pickTry((st.conns.find(c => c.state.status === 'ok') || st.conns[0] || {}).id || '');
    }
    onMounted(async () => {
      await load();
      if (!props.start) return;
      const c = props.start.id && st.conns.find(x => x.id === props.start.id);
      if (c) openEdit(c); else openNew(st.templates.find(x => x.template === props.start.template) || null);
    });

    function go(p) { st.page = p; say(''); st.sure = false; }
    function goBack() { if (props.start) return emit('close'); go('hub'); st.cur = null; st.was = null; st.tpl = null; }
    // the editor's form against what it opened with; the key typed in counts too
    // a new connection (from a template, unchanged) is a change too: it is not in the file yet
    const dirty = computed(() => st.page === 'edit' && !!st.cur && (!st.was || JSON.stringify(st.cur) !== st.orig || !!st.keyVal));
    useUnsaved(() => dirty.value);
    // „Mehr einstellen“ starts open for a new connection without a template, closed otherwise (core/fold.js)
    const foldMore = open => setFolded('ai', t('ai.more'), !open);
    function done(r, okText) { say(okText + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '')); }

    // ── the list ──
    const stateText = c => t('ai.state.' + c.state.status) + (c.state.note ? ' · ' + errText(c.state.note) : '');
    const line = c => [t('ai.via.' + c.via), t('ai.access.' + c.access),
      c.models.length ? t('ai.models.n', { n: c.models.filter(m => m.enabled !== false).length }) : '',
      c.chat && c.chat.length ? t('ai.models.chat', { n: c.chat.length }) : '',
      c.checkedAt ? t('ai.checked', { at: new Date(c.checkedAt).toLocaleString() }) : ''].filter(Boolean).join(' · ');
    async function check(c) {
      st.result = null;
      st.checking = { ...st.checking, [c.id]: true };
      try {
        const r = await api.aiCheck(c.id);
        if (!r.ok) { st.result = { id: c.id, ok: false, text: errText(r.error) }; return say(errText(r.error), true); }
        take(r);
        const text = r.status === 'ok' ? t('ai.done.ok', { name: c.name, n: r.models.length }) : t('ai.check.not', { name: c.name, why: errText(r.note) }) + (r.detail ? ' (' + r.detail + ')' : '');
        st.result = { id: c.id, ok: r.status === 'ok', text };
        say('');
        if (st.tryId === c.id) pickTry(c.id);
      } finally { st.checking = { ...st.checking, [c.id]: false }; }
    }
    async function login(c) {
      const r = await api.aiLogin(c.id);
      if (!r.ok) return say(errText(r.error), true);
      // paste: the sign-in page shows a code to bring back here (Claude Code); device: a code to type there (Copilot)
      st.login = { id: c.id, url: r.url || '', paste: !!r.paste, device: r.device || '', code: '', busy: false };
      say(t('ai.login.started'));
    }
    // no browser on this computer (the Installer on a server): the page shows a code after signing in, it goes to the
    // waiting login of the CLI (engine/lib/ai-claude.js loginCode); then the connection is checked again
    async function sendCode() {
      const l = st.login;
      if (!l || !l.code.trim()) return;
      l.busy = true;
      try {
        const r = await api.aiLoginCode(l.id, l.code.trim());
        if (!r.ok) return say(t('ai.login.code.err.' + (['code', 'no-login', 'timeout'].includes(r.error) ? r.error : 'code')), true);
        st.login = null;
        const c = st.conns.find(x => x.id === l.id);
        if (c) await check(c);
      } finally { l.busy = false; }
    }
    async function move(c, d) {
      const ids = st.conns.map(x => x.id), i = ids.indexOf(c.id), j = i + d;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      const r = await api.aiOrder(ids);
      if (!r.ok) return say(errText(r.error), true);
      take(r); done(r, t('ai.order.saved'));
    }
    async function saveFile() {
      const r = await api.aiFile(st.fileEdit);
      if (!r.ok) return say(errText(r.error), true);
      take(r); st.fileEdit = null; done(r, t('ai.file.saved', { file: r.file }));
    }

    // ── the editor ──
    function openNew(tpl) {
      const x = { ...blank(), ...clone(tpl || {}) };
      st.tpl = tpl || null;
      delete x.template; delete x.install; delete x.models;
      st.cur = x; st.was = null; st.keyVal = ''; st.picking = false; st.orig = JSON.stringify(x); st.written = [];
      foldMore(!tpl);
      go('edit');
    }
    function openEdit(c) {
      st.cur = { ...blank(), ...clone(c) };
      for (const k of ['state', 'models', 'checkedAt', 'kind', 'canLogin']) delete st.cur[k];
      st.was = c.id; st.tpl = st.templates.find(x => x.via === c.via && x.install) || null; st.keyVal = ''; st.orig = JSON.stringify(st.cur); st.written = [];
      foldMore(false);
      go('edit');
    }
    const curVia = computed(() => st.cur ? st.cur.via : '');
    const isCli = computed(() => curVia.value.startsWith('cli-'));
    // what only this interface needs to say about its login (Claude: the subscription pays, not a key); none: nothing
    const viaNote = computed(() => { const k = 'ai.via.' + curVia.value + '.login', s = t(k); return s === k ? '' : s; });
    const keySet = computed(() => !!(st.cur && st.cur.key && (st.env.fields.find(f => f.name === st.cur.key) || {}).set));
    const needsKey = computed(() => !!st.cur && !isCli.value && (st.cur.access === 'key' || !!st.cur.key));
    // what „Prüfen“ found; before that the template's list (Claude Code has none to ask, its template names them)
    const curModels = computed(() => {
      const found = (st.was && (st.conns.find(c => c.id === st.was) || {}).models) || [];
      return found.length ? found : (st.tpl && st.tpl.via === curVia.value && Array.isArray(st.tpl.models) ? st.tpl.models : []);
    });
    // „Im Chat“: the models the chat's menu offers, in this order
    const chatList = computed(() => (st.cur && st.cur.chat) || []);
    const chatName = id => { const m = curModels.value.find(x => x.id === id); return m ? modelLabel(m) : id; };
    const chatMore = computed(() => curModels.value.filter(m => m.enabled !== false && !chatList.value.includes(m.id)));
    // the first one added: the standard model comes along, so the chat keeps it
    function chatAdd(id) {
      const was = chatList.value.length ? chatList.value : (st.cur.model ? [st.cur.model] : []);
      if (id && !was.includes(id)) st.cur.chat = [...was, id];
    }
    function chatDrop(id) { st.cur.chat = chatList.value.filter(x => x !== id); }
    async function save(commit = true) {
      st.saving = true;
      try {
        if (st.keyVal && st.cur.key) { const k = await api.aiKey(st.cur.key, st.keyVal); if (!k.ok) return say(errText(k.error), true); st.keyVal = ''; }
        const r = await api.aiSave(st.cur, st.was, commit);
        if (!r.ok) return say(errText(r.error), true);
        take(r); st.was = r.connection.id; st.cur = { ...blank(), ...clone(r.connection) };
        for (const k of ['state', 'models', 'checkedAt', 'kind', 'canLogin']) delete st.cur[k];
        st.orig = JSON.stringify(st.cur); st.written = r.written || [];
        done(r, t('ai.saved'));
        emit('saved', r.connection.id);
        // saved = checked right away, the outcome at the connection; back to the list (in the setup: stays)
        st.saving = false;
        await check(r.connection);
        if (!props.start && st.result && st.result.ok) { go('hub'); st.cur = null; st.was = null; st.tpl = null; }
      } finally { st.saving = false; }
    }
    async function remove() {
      st.sure = false;
      const r = await api.aiRemove(st.was);
      if (!r.ok) return say(errText(r.error), true);
      st.orig = JSON.stringify(st.cur); st.keyVal = '';
      emit('saved', '');
      take(r); goBack(); done(r, t('ai.removed'));
    }
    async function putKey() {
      const r = await api.aiKey(st.cur.key, st.keyVal);
      if (!r.ok) return say(errText(r.error), true);
      take(r); st.keyVal = ''; say(t('ai.key.put', { name: st.cur.key }));
    }

    // ── Ausprobieren ──
    const tryConn = computed(() => st.conns.find(c => c.id === st.tryId) || null);
    function pickTry(id) {
      st.tryId = id;
      const c = st.conns.find(x => x.id === id);
      const ms = c ? c.models.filter(m => m.enabled !== false) : [];
      st.tryModel = c && (ms.find(m => m.id === c.model) || !ms.length) ? (c.model || '') : (ms[0] || {}).id || '';
      newChat();
    }
    const modelLabel = m => m.name + (m.usage ? ' · ' + m.usage : '');
    function newChat() { if (st.run && st.run.ctl) st.run.ctl.abort(); st.run = null; }
    async function send() {
      const q = st.tryText.trim();
      if (!q || !tryConn.value || (st.run && st.run.busy)) return;
      const prev = st.run && !st.run.error ? st.run : null;
      const turns = prev ? prev.turns : [];
      const run = reactive({ busy: true, phase: 'wait', turns: [...turns, { role: 'user', content: q }, { role: 'assistant', content: '' }], session: prev ? prev.session : '', t0: Date.now(), ms: 0, usage: null, model: '', error: '', ctl: new AbortController() });
      st.run = run; st.tryText = '';
      const answer = run.turns[run.turns.length - 1];
      try {
        await api.aiChat({ id: st.tryId, model: st.tryModel, session: run.session, messages: run.turns.slice(0, -1) }, e => {
          if (e.type === 'think') run.phase = 'think';
          else if (e.type === 'text') { run.phase = 'speak'; answer.content += e.text; }
          else if (e.type === 'step') run.phase = 'work';
          // her questions „Darf ich?“ as in the Trinity chat (AiAsk.js); before they reached nobody here
          else if (e.type === 'ask') { run.phase = 'ask'; answer.asks = [...(answer.asks || []), askOf(e)]; }
          else if (e.type === 'asked') { const a = (answer.asks || []).find(x => x.id === e.id); if (a) a.answer = e.kind; if (run.phase === 'ask') run.phase = 'work'; }
          else if (e.type === 'done') { run.phase = 'done'; run.session = e.session || run.session; run.usage = e.usage || null; run.model = e.model || ''; }
          else if (e.type === 'error') { run.phase = 'error'; run.error = errText(e.code) + (e.detail ? ' (' + e.detail + ')' : ''); }
        }, run.ctl.signal);
      } catch (e) {
        if (run.phase !== 'error') { run.phase = 'error'; run.error = e.name === 'AbortError' ? errText('aborted') : e.message; }
      } finally { run.busy = false; run.ms = Date.now() - run.t0; for (const a of answer.asks || []) if (!a.answer) a.answer = 'cancelled'; }
    }
    function stopRun() { if (st.run && st.run.ctl) st.run.ctl.abort(); }
    const runLine = computed(() => {
      const r = st.run;
      if (!r) return '';
      if (r.phase === 'done') return t('ai.try.done', { s: (r.ms / 1000).toFixed(1), model: r.model || st.tryModel || '—' }) + (r.usage && r.usage.premiumRequests != null ? ' · ' + t('ai.try.premium', { n: r.usage.premiumRequests }) : '');
      if (r.phase === 'error') return r.error;
      return t('ai.phase.' + r.phase);
    });

    return { st, t, goBack, go, stateText, line, check, login, sendCode, move, saveFile, openNew, openEdit, curVia, isCli, viaNote, accessTag, keySet, needsKey, curModels, chatList, chatName, chatMore, chatAdd, chatDrop, save, remove, putKey,
      tryConn, pickTry, modelLabel, newChat, send, stopRun, runLine, topics, openTopic, connLine, cardsLine, extLine, soundsLine, dirty };
  },
  template: `
  <div class="sai">
    <p v-if="st.loading" class="tf-empty" role="status" aria-busy="true">{{ t('ds.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert"><b>{{ st.error }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <template v-else>
      <template v-if="st.page === 'hub' && !start">
        <p class="p ea-lead">{{ t('sai.intro') }}</p>
        <div class="sai-topics">
        <details class="sai-topic" data-fold data-trinity="settings.ai.conn" :open="topics.conn" @toggle="openTopic('conn', $event.target.open)">
          <summary><Icon name="mcp" /><span class="tt"><b>{{ t('ai.list') }}</b><small>{{ t('ea.ai.listWord') }} · {{ t('ai.try') }} · {{ t('ai.where') }}</small></span><span class="st" :class="{ ok: connLine.ok }">{{ connLine.text }}</span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <p class="p">{{ t('ai.intro') }}</p>
        <div class="locks">
          <h4><b>{{ t('ai.list') }}</b><span>{{ t('ai.list.hint') }}</span></h4>
          <div v-for="(c, i) in st.conns" :key="c.id" class="tf-row sai-connection">
            <span class="sai-order">
              <button class="link" type="button" :disabled="i === 0" :aria-label="t('ai.up', { name: c.name })" @click="move(c, -1)">↑</button>
              <button class="link" type="button" :disabled="i === st.conns.length - 1" :aria-label="t('ai.down', { name: c.name })" @click="move(c, 1)">↓</button>
            </span>
            <span class="tf-t"><b>{{ c.name }}<span class="srcb" :class="{ 'mcp-miss': ['missing', 'error', 'out'].includes(c.state.status), 'mcp-set': c.state.status === 'ok' }">{{ stateText(c) }}</span></b><small>{{ line(c) }}</small></span>
            <span class="sai-acts">
              <button v-if="c.canLogin && ['out', 'unchecked'].includes(c.state.status)" class="btn" :class="{ primary: c.state.status === 'out' }" type="button" @click="login(c)">{{ t('ai.login') }}</button>
              <button class="btn" type="button" :disabled="st.checking[c.id]" @click="check(c)">{{ st.checking[c.id] ? t('ai.checking') : t('ai.check') }}</button>
              <button class="link" type="button" @click="openEdit(c)">{{ t('tf.edit') }} ›</button>
            </span>
            <p v-if="st.result && st.result.id === c.id" class="sai-res" :class="{ bad: !st.result.ok }" role="status"><b>{{ st.result.ok ? '✓' : '✕' }}</b> {{ st.result.text }}</p>
          </div>
          <div v-if="!st.conns.length" class="tf-empty">{{ t('ai.none') }}</div>
          <div v-if="st.login" class="q-row">
            <small class="hintline">{{ t('ai.login.hint') }}</small>
            <a v-if="st.login.url" class="link" :href="st.login.url" target="_blank" rel="noopener">{{ t('ai.login.open') }}</a>
            <p v-if="st.login.device" class="sai-device">{{ t('ai.login.device') }} <b class="mono">{{ st.login.device }}</b></p>
            <form v-if="st.login.url && st.login.paste" class="row sai-code" @submit.prevent="sendCode">
              <label class="sr-only" for="sai-code">{{ t('ai.login.code') }}</label>
              <input id="sai-code" v-model="st.login.code" class="inp" type="text" spellcheck="false" autocomplete="off">
              <button class="btn" type="submit" :disabled="st.login.busy || !st.login.code.trim()">{{ t('ai.login.code.go') }}</button>
            </form>
            <small v-if="st.login.url && st.login.paste" class="hintline">{{ t('ai.login.code.hint') }}</small>
          </div>
          <div class="q-row">
            <div class="row"><button class="btn primary" type="button" :aria-expanded="String(st.picking)" @click="st.picking = !st.picking">+ {{ t('ai.add') }}</button></div>
            <div v-if="st.picking" class="row sai-tpls">
              <button v-for="x in st.templates" :key="x.template" class="btn" type="button" @click="openNew(x)">{{ x.name || t('ai.tpl.' + x.template) }} · {{ t('ai.access.' + x.access) }}</button>
              <button class="btn" type="button" @click="openNew(null)">{{ t('ai.tpl.empty') }}</button>
            </div>
          </div>
        </div>

        <div v-if="st.conns.length" class="locks">
          <h4><b>{{ t('ai.try') }}</b><span>{{ t('ai.try.hint') }}</span></h4>
          <div class="q-row sai-pick">
            <label class="q-l" for="ai-try-conn">{{ t('ai.try.conn') }}</label>
            <select id="ai-try-conn" class="inp" :value="st.tryId" @change="pickTry($event.target.value)">
              <option v-for="c in st.conns" :key="c.id" :value="c.id">{{ c.name + accessTag(c) }} · {{ t('ai.state.' + c.state.status) }}</option>
            </select>
            <label class="q-l" for="ai-try-model">{{ t('ai.try.model') }}</label>
            <select v-if="tryConn && tryConn.models.length" id="ai-try-model" v-model="st.tryModel" class="inp">
              <option v-for="m in tryConn.models" :key="m.id" :value="m.id" :disabled="m.enabled === false">{{ modelLabel(m) }}</option>
            </select>
            <input v-else id="ai-try-model" v-model="st.tryModel" class="inp mono" spellcheck="false" :placeholder="t('ai.try.model.ph')">
            <small class="hintline">{{ tryConn && tryConn.models.length ? t('ai.try.model.hint') : t('ai.try.model.none') }}</small>
          </div>
          <div v-if="st.run" class="q-row sai-chat" aria-live="polite">
            <template v-for="(m, i) in st.run.turns" :key="i">
              <div v-if="m.role === 'user'" class="sai-u">{{ m.content }}</div>
              <div v-else class="sai-a">{{ m.content }}<AiAsk v-for="a in m.asks || []" :key="a.id" :a="a" :live="st.run.busy && i === st.run.turns.length - 1" /></div>
            </template>
            <WorkRoll v-if="st.run.busy" />
            <small class="hintline" :class="{ 'mcp-miss': st.run.phase === 'error' }">{{ runLine }}</small>
          </div>
          <div class="q-row">
            <textarea id="ai-try-text" v-model="st.tryText" class="ag-body" rows="3" :placeholder="t('ai.try.ph')" @keydown.enter.exact.prevent="send"></textarea>
            <div class="row">
              <button v-if="!st.run || !st.run.busy" class="btn primary" type="button" :disabled="!st.tryText.trim()" @click="send">{{ t('ai.try.send') }}</button>
              <button v-else class="btn" type="button" @click="stopRun">{{ t('ai.try.stop') }}</button>
              <button v-if="st.run && !st.run.busy" class="link" type="button" @click="newChat">{{ t('ai.try.new') }}</button>
            </div>
          </div>
        </div>

        <div class="locks">
          <h4><b>{{ t('ai.where') }}</b><span>{{ t('ai.where.hint') }}</span></h4>
          <div class="tf-row tf-row2">
            <span class="tf-t"><b>{{ t('ai.file') }}</b><small><code>{{ st.file }}</code></small></span>
            <button class="link" type="button" @click="st.fileEdit = st.fileEdit === null ? st.file : null">{{ t('shk.path.change') }}</button>
          </div>
          <div v-if="st.fileEdit !== null" class="q-row hk-pathedit">
            <span class="q-l">{{ t('ai.file') }}</span><input id="ai-file" v-model="st.fileEdit" class="inp mono" spellcheck="false">
            <div class="row"><button class="btn primary" type="button" :disabled="!st.fileEdit.trim()" @click="saveFile">{{ t('shk.path.save') }}</button><button class="btn" type="button" @click="st.fileEdit = null">{{ t('ssk.cancel') }}</button></div>
          </div>
          <p class="hintline hk-pad">{{ t('ai.where.keys') }}</p>
        </div>
        <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
        <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
          </div>
        </details>
        <!-- Befehle im Chat (core/commands.js; design chat-befehle.html): what / shows, the order, own commands -->
        <details class="sai-topic" data-fold data-trinity="settings.ai.commands" :open="topics.commands" @toggle="openTopic('commands', $event.target.open)">
          <summary><Icon name="slash" /><span class="tt"><b>{{ t('cmd.title') }}</b><small>{{ t('cmd.title.hint') }} <span class="who">{{ t('settings.who.me') }}</span></small></span><span class="st"></span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <SettingsCommands v-if="topics.commands" />
          </div>
        </details>
        <details class="sai-topic" data-fold data-trinity="settings.ai.face" :open="topics.face" @toggle="openTopic('face', $event.target.open)">
          <summary><Icon name="smile" /><span class="tt"><b>{{ t('fc.title') }}</b><small>{{ t('fc.box.face') }} · {{ t('fc.box.see') }} · {{ t('fc.box.color') }} · {{ t('fc.box.mood') }} · {{ t('fc.box.more') }}</small></span><span class="st"></span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <SettingsFace />

          </div>
        </details>
        <details class="sai-topic" data-fold data-trinity="settings.ai.voice" :open="topics.voice" @toggle="openTopic('voice', $event.target.open)">
          <summary><Icon name="mic" /><span class="tt"><b>{{ t('vo.title') }}</b><small>{{ t('vo.way') }} · {{ t('vo.parts') }} · {{ t('vo.mode.realtime') }}</small></span><span class="st"></span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <SettingsVoice @add="openNew(st.templates.find(x => x.template === 'openai'))" />

          </div>
        </details>
        <!-- Töne (core/sounds.js; design trinity-design/screens/setup/stimme-und-toene.html, F3): sounds for moments -->
        <details class="sai-topic" data-fold data-trinity="settings.ai.sounds" :open="topics.sounds" @toggle="openTopic('sounds', $event.target.open)">
          <summary><Icon name="audio" /><span class="tt"><b>{{ t('snd.title') }}</b><small>{{ t('snd.title.hint') }} <span class="who">{{ t('settings.who.me') }}</span></small></span><span class="st" :class="{ ok: soundsLine.ok }">{{ soundsLine.text }}</span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <SettingsSounds v-if="topics.sounds" />
          </div>
        </details>
        <details class="sai-topic" data-fold data-trinity="settings.ai.draw" :open="topics.draw" @toggle="openTopic('draw', $event.target.open)">
          <summary><Icon name="edit" /><span class="tt"><b>{{ t('drs.title') }}</b><small>{{ t('ea.ai.draw.sub') }} <span class="who">{{ t('settings.who.me') }}</span></small></span><span class="st"></span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <SettingsDraw />

          </div>
        </details>
        <details class="sai-topic" data-fold data-trinity="settings.ai.cards" :open="topics.cards" @toggle="openTopic('cards', $event.target.open)">
          <summary><Icon name="card" /><span class="tt"><b>{{ t('cards.title') }}</b><small>{{ t('cards.title.hint') }}</small></span><span class="st" :class="{ ok: cardsLine.ok }">{{ cardsLine.text }}</span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <SettingsCards />
          </div>
        </details>
        <details class="sai-topic" data-fold data-trinity="settings.ai.callext" :open="topics.callext" @toggle="openTopic('callext', $event.target.open)">
          <summary><Icon name="extension" /><span class="tt"><b>{{ t('pcx.title') }}</b><small>{{ t('pcx.title.hint') }}</small></span><span class="st" :class="{ ok: extLine.ok }">{{ extLine.text }}</span><i class="chev" aria-hidden="true"></i></summary>
          <div class="sai-tin">
        <SettingsCallExt v-if="topics.callext" />
          </div>
        </details>
        </div>
      </template>

      <template v-if="st.page === 'edit' && st.cur">
        <div class="ea-sub">
        <PageHead v-if="!start" :title="st.was ? st.cur.name : (st.tpl && st.tpl.name ? t('ai.add.named', { name: st.tpl.name }) : t('ai.add'))" :text="st.was && st.conns.find(c => c.id === st.was) ? line(st.conns.find(c => c.id === st.was)) : ''" :back="t('settings.nav.ai')" @back="goBack" />
        <div :class="{ 'ea-ed': !start }">
        <div class="ea-stack ea-form">
        <div class="locks">
          <h4>{{ t('ai.box.conn') }}</h4>
          <div class="q-row"><label class="q-l" for="ai-name">{{ t('cv.f.name') }}</label><input id="ai-name" v-model="st.cur.name" class="inp" autocomplete="off"></div>
          <div v-if="needsKey" class="q-row mcp-key">
            <label class="q-l" for="ai-keyval">{{ t('ai.f.apikey') }}<small :class="keySet ? 'mcp-set' : 'mcp-miss'">{{ keySet ? t('mcp.key.set') : t('mcp.key.missing') }}</small></label>
            <div class="hk-cond"><input id="ai-keyval" v-model="st.keyVal" class="inp mono" type="password" autocomplete="new-password" :placeholder="keySet ? t('ai.f.apikey.again') : t('ai.f.apikey.ph')">
              <button class="btn" type="button" :disabled="!st.keyVal || !st.cur.key" @click="putKey">{{ t('mcp.key.put') }}</button></div>
            <small class="hintline">{{ t('ai.f.apikey.hint', { name: st.cur.key }) }}</small>
          </div>
          <div v-if="isCli" class="q-row"><span class="q-l">{{ t('ai.box.login') }}</span><small class="hintline">{{ t('ai.box.login.text') }}</small>
            <small v-if="viaNote" class="hintline">{{ viaNote }}</small></div>
          <div class="q-row"><label class="q-l" for="ai-model">{{ t('ai.f.model') }}</label>
            <select v-if="curModels.length" id="ai-model" v-model="st.cur.model" class="inp">
              <option value="">{{ t('ai.f.model.none') }}</option>
              <option v-for="m in curModels" :key="m.id" :value="m.id" :disabled="m.enabled === false">{{ modelLabel(m) }}</option>
            </select>
            <input v-else id="ai-model" v-model="st.cur.model" class="inp mono" spellcheck="false">
            <small class="hintline">{{ t('ai.f.model.hint') }}</small></div>
          <div v-if="curModels.length" class="q-row"><label class="q-l" for="ai-chat-add">{{ t('ai.f.chat') }}</label>
            <div class="sai-inchat">
              <span v-for="id in chatList" :key="id" class="sai-cm">{{ chatName(id) }}<button class="link" type="button" :aria-label="t('ai.f.chat.drop', { name: chatName(id) })" :title="t('ai.f.chat.drop', { name: chatName(id) })" @click="chatDrop(id)">✕</button></span>
              <select v-if="chatMore.length" id="ai-chat-add" class="inp" value="" @change="chatAdd($event.target.value); $event.target.value = ''">
                <option value="">+ {{ t('aic.model.add') }}</option>
                <option v-for="m in chatMore" :key="m.id" :value="m.id">{{ modelLabel(m) }}</option>
              </select>
            </div>
            <small class="hintline">{{ chatList.length ? t('ai.f.chat.hint') : t('ai.f.chat.empty') }}</small></div>
        </div>

        <div class="locks sai-more">
          <h4>{{ t('ai.more') }}<span>{{ t('ai.more.hint') }}</span></h4>
          <div class="q-row"><span class="q-l">{{ t('ai.f.via') }}</span>
            <span class="seg"><button v-for="v in st.vias" :key="v" type="button" :aria-pressed="String(st.cur.via === v)" @click="st.cur.via = v">{{ t('ai.via.' + v) }}</button></span>
            <small class="hintline">{{ t('ai.via.' + st.cur.via + '.hint') }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('ai.f.access') }}</span>
            <span class="seg"><button v-for="a in ['subscription', 'key', 'endpoint']" :key="a" type="button" :aria-pressed="String(st.cur.access === a)" @click="st.cur.access = a">{{ t('ai.access.' + a) }}</button></span></div>
          <div v-if="isCli" class="q-row"><label class="q-l" for="ai-cmd">{{ t('ai.f.command') }}</label><input id="ai-cmd" v-model="st.cur.command" class="inp mono" spellcheck="false" placeholder="copilot">
            <small class="hintline">{{ t('ai.f.command.hint') }}<template v-if="st.tpl && st.tpl.install"> · <a class="link" :href="st.tpl.install" target="_blank" rel="noopener">{{ t('ai.install') }}</a></template></small></div>
          <div v-else class="q-row"><label class="q-l" for="ai-url">{{ t('ai.f.url') }}</label><input id="ai-url" v-model="st.cur.url" class="inp mono" spellcheck="false" placeholder="https://…">
            <small class="hintline">{{ t('ai.f.url.hint') }}</small></div>
          <div v-if="!isCli" class="q-row"><label class="q-l" for="ai-keyname">{{ t('ai.f.key') }}</label>
            <input id="ai-keyname" v-model="st.cur.key" class="inp mono" spellcheck="false" placeholder="OPENAI_API_KEY">
            <small class="hintline">{{ t('ai.f.key.hint') }}</small></div>
        </div>
        <div v-if="st.was && !st.sure" class="row"><button class="link" type="button" @click="st.sure = true">{{ t('ai.remove') }}</button></div>
        <ConfirmRow v-if="st.was && st.sure" :question="t('ea.ai.remove.ask', { name: st.cur.name })" @yes="remove" @no="st.sure = false" />
        <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
        <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
        <p v-if="st.was && st.checking[st.was]" class="hintline" role="status">{{ t('ai.checking') }}</p>
        <p v-else-if="st.result && st.result.id === st.was" class="sai-res" :class="{ bad: !st.result.ok }" role="status"><b>{{ st.result.ok ? '✓' : '✕' }}</b> {{ st.result.text }}</p>
        </div>
        <ChangePanel v-if="!start" :files="[{ path: st.file, kind: st.was ? 'mod' : 'add' }]" :input="st.cur" :dirty="dirty && !!st.cur.name.trim()" :saving="st.saving" :written="st.written" only
          @save="save(true)" @save-only="save(false)" @cancel="goBack" />
        </div>
        <!-- in the setup's dialog: its foot, the main button far right -->
        <div v-if="start" class="abl-aifoot">
          <button class="btn" type="button" @click="goBack">{{ t('ssk.cancel') }}</button>
          <button class="btn primary" type="button" :disabled="st.saving || !st.cur.name.trim()" @click="save(true)">{{ t('ai.save') }}</button>
        </div>
        </div>
      </template>
    </template>
  </div>`,
};
