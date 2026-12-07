import { reactive, ref, computed, nextTick, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import AiConnect from './AiConnect.js';
import AiAsk from './AiAsk.js';
import WorkRoll from './WorkRoll.js';
import { follow, errorText } from '../core/aistream.js';

/**
 * The chat beside an agent's card (T-AT7D, design entwicklung/design/agents-in-die-app.html v2). Trinity builds and
 * changes the agent with the person. Like Design bauen (ThemeChat.js): every question carries the agent as it is now,
 * she answers with the whole agent as ```json agent.json, and the page saves it at once (save(fields), not committed),
 * with „Rückgängig“ under the answer — the way an AI works in the code: changed right away, taken back if it does not fit.
 *   agent   the agent now            agents  the project's agents (for „Gibt Arbeit ab an“)
 *   opts    what may be picked (skills, rules, tools, models, modules, docs, conventions, hooks)
 *   focus   a line of the card the person clicked: Trinity asks about it first (no call to the AI for that)
 *   first   a first sentence to send at once (a new agent)
 *   talk    { log, session }, kept by the page    save    async fields → { ok, message }
 */
const FENCE = /```json[ \t]+agent\.json[^\n]*\n([\s\S]*?)```/;
const FIELDS = ['name', 'description', 'when', 'model', 'tools', 'skills', 'rules', 'modules', 'docs', 'conventions', 'hooks', 'delegates', 'delegateSessions', 'body'];
const usable = c => c && c.state && !['missing', 'error', 'out'].includes(c.state.status);
const clone = o => JSON.parse(JSON.stringify(o));
const pick = a => Object.fromEntries(FIELDS.map(k => [k, a[k] === undefined ? (k === 'delegateSessions' ? {} : ['name', 'description', 'when', 'model', 'body'].includes(k) ? '' : []) : clone(a[k])]));

export default {
  name: 'AgentChat',
  components: { AiConnect, AiAsk, WorkRoll },
  props: {
    agent: { type: Object, required: true },
    agents: { type: Array, default: () => [] },
    opts: { type: Object, default: () => ({}) },
    focus: { type: String, default: '' },
    first: { type: String, default: '' },
    talk: { type: Object, required: true },
    save: { type: Function, required: true },
  },
  setup(props) {
    const st = reactive({ conns: null, conn: '', busy: false, ctl: null });
    const text = ref(''), scroller = ref(null), input = ref(null);
    const log = computed(() => props.talk.log);
    const conn = computed(() => (st.conns || []).find(c => c.id === st.conn) || null);
    onMounted(async () => {
      try { const a = await api.ai(); st.conns = (a.connections || []).filter(usable); const c = st.conns.find(x => x.state.status === 'ok') || st.conns[0]; st.conn = c ? c.id : ''; }
      catch { st.conns = []; }
      if (props.first && conn.value) { text.value = props.first; ask(); }
      nextTick(() => input.value && input.value.focus());
      scroll();
    });
    async function reconnect(id) { try { const a = await api.ai(); st.conns = (a.connections || []).filter(usable); if (st.conns.some(c => c.id === id)) st.conn = id; } catch { /* stays */ } }
    // a clicked line: Trinity's question about it, at once
    function asked(key) {
      const name = props.agent.name || t('ag.a.new');
      log.value.push({ role: 'assistant', content: t('agc.q.' + key, { name }), done: true, local: true });
      scroll();
      nextTick(() => input.value && input.value.focus());
    }
    watch(() => props.focus, k => { if (k) asked(k); }, { immediate: true });

    const listOf = (l, f = x => x) => (l || []).map(f).filter(Boolean).join(', ') || '—';
    function rules() {
      const o = props.opts || {};
      return [
        'Ein Agent ist eine Rolle für die KI in diesem Projekt (eine Datei im Brain). Seine Felder:',
        '- name: kurz, Kleinbuchstaben mit Bindestrich · description: ein Satz, was er tut · when: wann er passt (darf leer sein)',
        '- model: ' + listOf(o.models && o.models.length ? o.models : ['inherit', 'sonnet', 'opus', 'haiku']),
        '- tools (was er darf): ' + listOf(o.tools, x => (typeof x === 'string' ? x : x.id)) + '; MCP-Server als mcp:<server>',
        '- skills: ' + listOf(o.skills, x => x.id) + ' · rules: ' + listOf(o.rules, x => x.id) + ' · conventions: ' + listOf(o.conventions, x => x.id || x),
        '- modules: ' + listOf(o.modules, x => x.id || x) + ' · docs: ' + listOf(o.docs, x => x.id || x) + ' · hooks: ' + listOf(o.hooks, x => x.id || x),
        '- delegates (an wen er Arbeit abgibt): Namen aus ' + listOf(props.agents.filter(a => a.name !== props.agent.name), a => a.name),
        '- delegateSessions: { Name: new | last | fixed } — new: fängt jedes Mal neu an, last: macht da weiter, wo er aufgehört hat',
        '- body: so arbeitet er — die Anweisungen an den Agent, klar und kurz, in der Sprache der Person',
        'Nimm nur Werte aus diesen Listen. Was die Person nicht nennt, bleibt, wie es ist.',
      ].join('\n');
    }
    function prompt(q, firstTurn) {
      return [
        firstTurn ? 'Du baust in Trinity mit der Person einen Agent (Brain › Agents). Jede Antwort wird sofort gespeichert; die Person kann sie zurücknehmen.' : '',
        firstTurn ? rules() : '',
        '--- Der Agent jetzt ---\n' + JSON.stringify(pick(props.agent), null, 2) + '\n--- Ende ---',
        props.focus ? `Die Person hat auf der Karte die Zeile „${t('agc.l.' + props.focus)}“ angeklickt.` : '',
        'Schick den ganzen Agent zurück, in einem Codeblock, dessen erste Zeile so aussieht: ```json agent.json',
        'Sag davor in ein, zwei Sätzen, was du geändert hast. Fehlt etwas Wichtiges, stell am Ende eine kurze Frage. Antworte in der Sprache der Frage.',
        '--- Frage ---\n' + q,
      ].filter(Boolean).join('\n\n');
    }
    const shown = m => m.content.replace(/```[\s\S]*?```/g, '').replace(/```[\s\S]*$/, m.done ? '' : '…').trim();

    async function ask() {
      const q = text.value.trim();
      if (!q || st.busy || !conn.value) return;
      text.value = '';
      const firstTurn = !log.value.some(m => m.role === 'user' && !m.error);
      const sent = prompt(q, firstTurn);
      log.value.push({ role: 'user', content: q, sent });
      const history = log.value.filter(m => !m.error).map(m => ({ role: m.role, content: m.sent || m.content }));
      const answer = reactive({ role: 'assistant', content: '', done: false, changed: [], before: null, error: '', asks: [] });
      log.value.push(answer);
      scroll();
      st.busy = true; st.ctl = new AbortController();
      // text, her questions, the working sign and errors as in the Trinity chat (core/aistream.js)
      const s = follow(answer, { onText: scroll });
      try {
        await api.aiChat({ id: st.conn, model: conn.value.model || '', session: props.talk.session, messages: history }, e => {
          s.on(e);
          if (e.type === 'done' && e.session) props.talk.session = e.session;
          if (e.type === 'ask') scroll();
        }, st.ctl.signal);
      } catch (err) { answer.error = err.name === 'AbortError' ? 'aborted' : 'net: ' + err.message; }
      s.end();
      st.busy = false; st.ctl = null; answer.done = true;
      await apply(answer);
      scroll();
    }
    // what came back is saved at once; the lines that changed are named under the answer
    async function apply(answer) {
      const m = FENCE.exec(answer.content);
      if (!m) return;
      let raw; try { raw = JSON.parse(m[1]); } catch { answer.error = t('agc.bad'); return; }
      const before = pick(props.agent);
      const neu = { ...before };
      for (const k of FIELDS) if (raw[k] !== undefined) neu[k] = raw[k];
      const changed = FIELDS.filter(k => JSON.stringify(neu[k]) !== JSON.stringify(before[k]));
      if (!changed.length) return;
      const r = await props.save(neu);
      if (!r || !r.ok) { answer.error = (r && r.message) || t('agc.bad'); return; }
      answer.changed = changed; answer.before = before;
    }
    async function undo(answer) {
      if (!answer.before || st.busy) return;
      const r = await props.save(answer.before);
      if (r && r.ok) { answer.before = null; answer.undone = true; }
    }
    const lastChange = computed(() => [...log.value].reverse().find(m => m.changed && m.changed.length && !m.undone) || null);
    const label = k => t('agc.f.' + k);
    function stop() { if (st.ctl) st.ctl.abort(); }
    function scroll() { nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; }); }
    function key(e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }
    return { st, t, text, scroller, input, log, conn, shown, ask, undo, stop, key, reconnect, lastChange, label, errorText };
  },
  template: `
  <div class="locks bc ac-chat">
    <h4>{{ t('agc.chat') }}<span>{{ focus ? t('agc.chatAbout', { what: t('agc.l.' + focus) }) : t('agc.chatHint') }}</span></h4>
    <div ref="scroller" class="bc-log" aria-live="polite">
      <template v-for="(m, i) in log" :key="i">
        <div v-if="m.role === 'user'" class="aic-u">{{ m.content }}</div>
        <div v-else class="aic-a plain"><div class="aic-body">
          <WorkRoll v-if="!m.done && st.busy" />
          <span class="bc-text">{{ shown(m) }}</span>
          <span v-if="m.changed && m.changed.length" class="bc-files" style="margin-top:8px">
            <span class="bc-file">{{ m.undone ? t('agc.undone') : t('agc.saved', { list: m.changed.map(label).join(', ') }) }}</span>
            <button v-if="m.before && m === lastChange" class="link" type="button" :disabled="st.busy" @click="undo(m)">{{ t('bc.undo') }}</button>
          </span>
          <AiAsk v-for="a in m.asks || []" :key="a.id" :a="a" :live="!m.done" /><small v-if="m.error" class="aic-err" role="alert">{{ errorText(m) }}</small>
        </div></div>
      </template>
      <p v-if="!log.length" class="hintline">{{ t('agc.empty') }}</p>
    </div>
    <AiConnect v-if="st.conns && !st.conns.length" @connected="reconnect" />
    <div v-else class="bc-in">
      <div class="aic-comp ue-comp">
        <textarea ref="input" v-model="text" class="aic-ta" rows="2" :placeholder="t('agc.ph')" :aria-label="t('agc.ph')" :disabled="!conn" @keydown="key"></textarea>
        <div class="aic-row">
          <span class="aic-sp" style="flex:1"></span>
          <select v-if="st.conns && st.conns.length > 1" v-model="st.conn" class="aic-conn" :aria-label="t('bc.conn')"><option v-for="c in st.conns" :key="c.id" :value="c.id">{{ c.name }}</option></select>
          <span v-else-if="conn" class="aic-conn ue-connname">{{ conn.name }}</span>
          <button v-if="st.busy" class="aic-send" type="button" :aria-label="t('bc.stop')" :title="t('bc.stop')" @click="stop">■</button>
          <button v-else class="aic-send" type="button" :aria-label="t('bc.send')" :title="t('bc.send')" :disabled="!text.trim() || !conn" @click="ask">↑</button>
        </div>
      </div>
    </div>
  </div>`,
};
