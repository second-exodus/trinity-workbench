import { FONTS, NAV } from '../core/design-parts.js';
import { ref, reactive, computed, nextTick, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { Design, parse, ROLES, ELEMENTS, MATERIALS, BG_KINDS, SHADOW_KINDS, HARMONIES, MOTION, RADII, HOVERS } from '../core/design.js';
import { useSpeech } from '../core/speech.js';
import SpeechButtons from './SpeechButtons.js';
import AiConnect from './AiConnect.js';
import AiAsk from './AiAsk.js';
import WorkRoll from './WorkRoll.js';
import { follow, errorText } from '../core/aistream.js';

/**
 * The chat at the bottom of Design bauen (design entwicklung/design/theme-bauen.html): Trinity changes the theme with you.
 * Above the input the parts she may change (Farben, Schrift, Formen, Hintergrund, Bewegung, Elemente); what she sends
 * for a part that is not ticked is dropped. She answers with the whole design as ```json design.json; it goes through
 * the same check as pasted JSON (core/design.js parse) and into the draft at once ('apply'), with "Rückgängig".
 * Nothing is saved here: "Speichern" on the page does that. The conversation is kept on this PC once the theme has an id.
 * Speaking: dictation and voice mode as in the big chat (core/speech.js).
 */
export const PARTS = ['color', 'font', 'layout', 'form', 'bg', 'images', 'motion', 'el'];
const usable = c => c && c.state && !['missing', 'error', 'out'].includes(c.state.status);
const FENCE = /```json[ \t]+(?:design|theme)\.json[^\n]*\n([\s\S]*?)```/;
const clone = o => JSON.parse(JSON.stringify(o));

/** Which keys of `changes` (and of the design) belong to a part. look is shared: font/title/nav are Schrift, the rest Formen. */
const LOOK_FONT = ['font', 'title', 'nav'];
function part(neu, old, p) {
  const n = neu.changes || {}, o = old.changes || {}, out = clone(n);
  const keep = k => { if (o[k] === undefined) delete out[k]; else out[k] = clone(o[k]); };
  const look = which => {
    const nl = { ...(n.look || {}) }, ol = o.look || {};
    for (const k of new Set([...Object.keys(nl), ...Object.keys(ol)])) if (which(k)) { if (ol[k] === undefined) delete nl[k]; else nl[k] = ol[k]; }
    if (Object.keys(nl).length) out.look = nl; else delete out.look;
  };
  if (p === 'layout' || p === 'images') return { ...neu, [p]: old[p] };
  if (p === 'color') { ['harm', 'recipe', 'roles'].forEach(keep); return { ...neu, changes: out, color: old.color, type: old.type, version: old.version }; }
  if (p === 'font') { look(k => LOOK_FONT.includes(k)); return { ...neu, changes: out, font: old.font }; }
  if (p === 'form') { look(k => !LOOK_FONT.includes(k)); keep('mats'); return { ...neu, changes: out }; }
  if (p === 'bg') { keep('bg'); return { ...neu, changes: out }; }
  if (p === 'motion') { keep('motion'); return { ...neu, changes: out }; }
  keep('el'); return { ...neu, changes: out };
}
/** Her design, with every part that is not ticked put back as it was. */
export function onlyTicked(neu, old, ticked) {
  let d = clone(neu);
  for (const p of PARTS) if (!ticked.includes(p)) d = part(d, old, p);
  return d;
}

export default {
  components: { SpeechButtons, AiConnect, AiAsk, WorkRoll },
  props: {
    // the draft ({ design, name }) and the conversation ({ log: [], session: '' }), both kept by the page
    draft: { type: Object, required: true },
    talk: { type: Object, required: true },
    chatId: { type: String, default: '' },
    unsaved: Boolean,
  },
  emits: ['apply', 'save'],
  setup(props, { emit }) {
    const st = reactive({ conns: null, conn: '', busy: false, ctl: null, pick: ['color', 'font', 'form'] });
    const text = ref(''), scroller = ref(null);
    const sp = useSpeech({ text, send: () => ask(), busy: () => st.busy });
    onMounted(async () => {
      try {
        const a = await api.ai();
        st.conns = (a.connections || []).filter(usable);
        const c = st.conns.find(x => x.state.status === 'ok') || st.conns[0];
        st.conn = c ? c.id : '';
      } catch { st.conns = []; }
      scroll();
    });
    const conn = computed(() => (st.conns || []).find(c => c.id === st.conn) || null);
    // connected right here (AiConnect.js): the list again, the new one chosen
    async function reconnect(id) { try { const a = await api.ai(); st.conns = (a.connections || []).filter(usable); if (st.conns.some(c => c.id === id)) st.conn = id; } catch { /* the list stays */ } }
    const log = computed(() => props.talk.log);
    const toggle = p => { st.pick = st.pick.includes(p) ? st.pick.filter(x => x !== p) : PARTS.filter(x => x === p || st.pick.includes(x)); };

    function rules() {
      const types = Design.state.types.map(x => `${x.id} (${x.versions.map(v => v.id).join(', ')})`).join('; ');
      return [
        'Ein Design hat die Grundstruktur: {"type", "version", "color" (#rrggbb, die Grundfarbe), "changes"}. type und version sind die Grundlage, changes ändert nur, was anders sein soll.',
        'Grundlagen: ' + types + '.',
        'changes darf enthalten:',
        `- harm: ${HARMONIES.join(' | ')} (Zweitfarbe) · recipe: { tint 0–4, hue 0–360, ink 0–4 }`,
        `- roles: { ${ROLES.join(', ')} } je eine Farbe: "#rrggbb" oder eine Stufe wie "accent.600", "tint.100", "second.700", "gray.900" (Stufen 50–950; in Dunkel gespiegelt)`,
        `- look: { rad 0–40 (Ecken in px), bw 0–4 (Rahmen), sh: ${SHADOW_KINDS.join(' | ')}, font: ${Object.keys(Design.state.fonts).join(' | ')}, title 1–3, nav: display | body }`,
        `- bg: { kind: ${BG_KINDS.join(' | ')}, size 4–80, str 0–100, color: text | accent | lead, grain 0–100, anim true|false }`,
        `- mats: { ${MATERIALS.slice(1).join(', ')}: { blur 0–60, op 0–100, sat 50–300, edge 0–100, grain 0–100, tint 0–100 } }`,
        `- motion: { level: ${MOTION.level.join(' | ')}, curve: ${MOTION.curve.join(' | ')}, page: ${MOTION.page.join(' | ')}, stagger, follow }`,
        `- el: { ${ELEMENTS.map(e => e[1]).join(', ')} }: je { fill, border, text (Rolle, Stufe, #rrggbb oder none), radius: ${RADII.join(' | ')}, shadow 0–5, material: ${MATERIALS.join(' | ')}, hover: ${HOVERS.join(' | ')} }`,
        'font: { display, body, size (12–22), weight (100–900), lineHeight (1–2) }. Familien: ' + Object.keys(FONTS).join(', ') + '; vorhandene Font-Dateinamen können wiederverwendet werden.',
        'layout: { nav (' + NAV.join(' | ') + '), width (160–360), density (0.75–1.4), radius (0–32), depth (0–3) }.',
        'images: { background, logo, favicon, cover } mit vorhandenen lokalen Dateinamen. Die Workbench nimmt hochgeladene Dateien an.',
        'Text auf Fläche braucht in Hell und Dunkel mindestens 4,5 : 1 Kontrast.',
      ].join('\n');
    }
    function prompt(q, first) {
      const names = st.pick.map(p => t((p === 'layout' || p === 'images' ? 'dp.' : 'thb.part.') + p)).join(', ');
      return [
        first ? 'Du baust in Trinity mit der Person ein eigenes Design für die Workbench (Einstellungen › Aussehen › Design bauen).' : '',
        first ? rules() : '',
        `Design: „${props.draft.name || '(noch ohne Namen)'}“`,
        '--- Das Design jetzt ---\n' + JSON.stringify(props.draft.design, null, 2) + '\n--- Ende ---',
        `Ändere nur: ${names}. Der Rest bleibt, wie er ist.`,
        'Schick das ganze Design zurück, in einem Codeblock, dessen erste Zeile so aussieht: ```json design.json — darin {"type", "version", "color", "changes", "font", "layout", "images"}. Hat das Design noch keinen Namen, darf "name" dazu.',
        'Sag davor in ein, zwei Sätzen, was du geändert hast. Antworte in der Sprache der Frage.',
        '--- Frage ---\n' + q,
      ].filter(Boolean).join('\n\n');
    }
    const shown = m => m.content.replace(/```[\s\S]*?```/g, '').replace(/```[\s\S]*$/, m.done ? '' : '…').trim();

    async function ask() {
      const q = text.value.trim();
      if (!q || st.busy || !conn.value || !st.pick.length) return;
      text.value = '';
      const first = !log.value.some(m => m.role === 'user' && !m.error);
      const sent = prompt(q, first);
      log.value.push({ role: 'user', content: q, ...(first ? { sent } : {}) });
      const history = log.value.filter(m => !m.error).map(m => ({ role: m.role, content: m.sent || m.content }));
      history[history.length - 1] = { role: 'user', content: sent };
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
      apply(answer);
      keep();
      scroll();
      sp.answered(answer.error ? '' : shown(answer));
    }
    // what came back goes into the draft at once; only the ticked parts
    function apply(answer) {
      const m = FENCE.exec(answer.content);
      if (!m) return;
      let raw; try { raw = JSON.parse(m[1]); } catch { answer.error = t('thb.chat.bad'); return; }
      const d = parse(raw);
      if (!d || !Design.state.types.some(x => x.id === d.type)) { answer.error = t('thb.chat.bad'); return; }
      const old = clone(props.draft.design);
      const neu = onlyTicked({ ...d, changes: d.changes || {} }, old, st.pick);
      answer.changed = PARTS.filter(p => JSON.stringify(part(neu, old, p)) !== JSON.stringify(neu) || (p === 'color' && (neu.color !== old.color || neu.type !== old.type || neu.version !== old.version)));
      answer.before = { design: old, name: props.draft.name };
      emit('apply', { design: neu, name: !props.draft.name && typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '' });
    }
    function undo(answer) {
      if (!answer.before) return;
      emit('apply', { design: answer.before.design, name: answer.before.name, undo: true });
      answer.before = null; answer.undone = true;
    }
    async function keep() {
      if (!props.chatId) return;
      const messages = log.value.filter(m => m.content && (m.role === 'user' || m.done)).map(m => ({ role: m.role, content: m.content, ...(m.error ? { error: m.error } : {}) }));
      if (!messages.length) return;
      try { await api.aiChatSave({ id: props.chatId, block: 'theme:' + props.chatId, title: (props.draft.name || '') + ' · ' + t('thb.h'), conn: st.conn, model: (conn.value && conn.value.model) || '', session: props.talk.session || '', messages }); } catch { /* stays in the page */ }
    }
    function stop() { if (st.ctl) st.ctl.abort(); }
    function scroll() { nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; }); }
    function key(e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }
    return { reconnect, emit, st, t, text, scroller, conn, log, PARTS, toggle, shown, ask, undo, stop, key, keep, openSettings, sp, errorText };
  },
  template: `
  <div class="locks bc">
    <h4>{{ t('thb.chat.h') }}<span>{{ t('thb.chat.hint') }}</span></h4>
    <div v-if="log.length" ref="scroller" class="bc-log">
      <div v-for="(m, i) in log" :key="i" class="bc-msg" :class="m.role">
        <template v-if="m.role === 'user'">{{ m.content }}</template>
        <template v-else>
          <WorkRoll v-if="!m.done && st.busy" />
          <span class="bc-text">{{ shown(m) }}</span>
          <span v-if="m.changed && m.changed.length" class="bc-files">
            <span v-for="p in m.changed" :key="p" class="bc-file"><code>{{ t((p === 'layout' || p === 'images' ? 'dp.' : 'thb.part.') + p) }}</code> {{ m.undone ? t('bc.undone') : t('thb.chat.changed') }}</span>
            <button v-if="m.before" class="link" type="button" @click="undo(m)">{{ t('bc.undo') }}</button>
          </span>
          <AiAsk v-for="a in m.asks || []" :key="a.id" :a="a" :live="!m.done" /><small v-if="m.error" class="aic-err" role="alert">{{ errorText(m) }}</small>
        </template>
      </div>
    </div>
    <p v-if="unsaved && log.some(m => m.changed && m.changed.length && !m.undone)" class="bc-unsaved"><span>{{ t('thb.chat.unsaved') }}</span><button class="btn primary" type="button" @click="emit('save')">{{ t('thb.save') }}</button></p>
    <p v-if="!log.length" class="hintline bc-empty">{{ t('thb.chat.empty') }}</p>
    <AiConnect v-if="st.conns && !st.conns.length" @connected="reconnect" />
    <div v-else class="bc-in">
      <div class="bc-pick" role="group" :aria-label="t('thb.chat.pick')">
        <span>{{ t('thb.chat.pick') }}</span>
        <button v-for="p in PARTS" :key="p" class="bc-chip" type="button" :aria-pressed="String(st.pick.includes(p))" :disabled="st.busy" @click="toggle(p)">{{ t((p === 'layout' || p === 'images' ? 'dp.' : 'thb.part.') + p) }}</button>
        <small>{{ st.pick.length ? t('thb.chat.pick.hint') : t('thb.chat.pick.none') }}</small>
      </div>
      <textarea class="inp" v-model="text" rows="2" :placeholder="t('thb.chat.ph')" :disabled="!conn" @keydown="key" data-trinity="theme.chat"></textarea>
      <div class="bc-act">
        <select v-if="st.conns && st.conns.length > 1" class="inp" v-model="st.conn" :aria-label="t('bc.conn')"><option v-for="c in st.conns" :key="c.id" :value="c.id">{{ c.name }}</option></select>
        <span v-else-if="conn" class="hintline">{{ conn.name }}</span>
        <SpeechButtons :sp="sp" :disabled="st.busy || !conn" />
        <button v-if="st.busy" class="btn" type="button" @click="stop">{{ t('bc.stop') }}</button>
        <button v-else class="btn primary" type="button" :disabled="!text.trim() || !conn || !st.pick.length" @click="ask">{{ t('bc.send') }}</button>
      </div>
    </div>
  </div>`,
};
