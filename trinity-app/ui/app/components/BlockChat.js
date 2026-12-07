import { ref, reactive, computed, nextTick, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { useSpeech } from '../core/speech.js';
import SpeechButtons from './SpeechButtons.js';
import AiConnect from './AiConnect.js';
import AiAsk from './AiAsk.js';
import WorkRoll from './WorkRoll.js';
import { follow, errorText } from '../core/aistream.js';

/**
 * The chat at the bottom of Block bauen (design entwicklung/design/block-bauen.html v2): Trinity builds with you.
 *   part 'block'                  above the input Widget | Detail-Seite | Modal to tick: she writes only the ticked
 *                                 parts (and title, what the block may read); the others come along as context
 *   part 'widget' | 'page' | 'modal'  writes only this part (its own screen)
 * While she writes, the file that is coming goes to the preview every half second (emit 'live'); when the answer
 * is done, the files go into the editor ('apply'); "Rückgängig" puts the old ones back. Nothing is saved here:
 * "Speichern" on the page does that (one Speichern, top right; the chat only says so).
 * The bubbles and the input are the Trinity chat's (aic-u, aic-a, aic-comp with ↑ to send), the microphone is MicButton.js.
 * Like the Trinity chat (core/aistream.js): her questions „Darf ich?“ as cards with Erlauben / Ablehnen (AiAsk.js), the
 * working sign while she works (WorkRoll.js), errors in words. Before 2026-11-24 the chat knew only text: a question
 * reached nobody, waited and ended as declined, and nothing showed that she was working.
 * Faster: the rules (WIDGETS.md) go with the first question only; a file that has code comes back as changes
 * (```change widget.html with <<<<<<< ALT / ======= / >>>>>>> NEU), a new file whole. Works with every connection.
 *   part 'ext'                    an extension of a call (components/SettingsCallExt.js): ext.html, and ext.json for its
 *                                 name, sentence, places, rights and addresses
 *   part 'card'                   a card of Karten im Chat (components/SettingsCards.js): card.html, and card.json for
 *                                 name, sentence, inputs, example, addresses (meta)
 * The conversation is kept on this PC (~/.trinity/ai/chats, field block, not in the chat list) once the block has an id.
 */
const FILE = { widget: 'widget.html', page: 'page.html', modal: 'modal.html', card: 'card.html' };
const PART_OF = { 'widget.html': 'widget', 'page.html': 'page', 'modal.html': 'modal', 'card.html': 'card', 'ext.html': 'ext' };
const PARTS = ['widget', 'page', 'modal'];
// a whole file: ```html widget.html … ```   changes: ```change widget.html … ```
const FENCE = /```([\w-]*)[ \t]+([\w.-]+\.(?:html|json))[^\n]*\n([\s\S]*?)```/g;
const OPEN = /```([\w-]*)[ \t]+([\w.-]+\.html)[^\n]*\n([\s\S]*)$/;
const EDIT = /<<<<<<< ALT\n([\s\S]*?)\n?=======\n([\s\S]*?)\n?>>>>>>> NEU/g;

const usable = c => c && c.state && !['missing', 'error', 'out'].includes(c.state.status);
const isChange = lang => /^change$/i.test(lang);

/** What an answer says about the files: whole files and changes, per part. */
export function filesIn(text) {
  const whole = {}, changes = {}, meta = [];
  for (const m of String(text || '').matchAll(FENCE)) {
    const [, lang, name, body] = m;
    if (name === 'block.json' || name === 'card.json' || name === 'ext.json') { meta.push(body); continue; }
    const p = PART_OF[name];
    if (!p) continue;
    if (isChange(lang)) { (changes[p] = changes[p] || []).push(...[...body.matchAll(EDIT)].map(e => ({ old: e[1], neu: e[2] }))); }
    else whole[p] = body.replace(/\s+$/, '') + '\n';
  }
  return { whole, changes, meta };
}
/** Changes into a file: each old text must be there; all or nothing. → { text } or { miss } */
export function applyChanges(text, list) {
  let out = String(text || '');
  for (const c of list) {
    const i = out.indexOf(c.old);
    if (!c.old || i < 0) return { miss: c.old.split('\n')[0].slice(0, 60) };
    out = out.slice(0, i) + c.neu + out.slice(i + c.old.length);
  }
  return { text: out };
}
const countLines = s => (s ? s.split('\n').length : 0);

export default {
  components: { SpeechButtons, AiConnect, AiAsk, WorkRoll },
  props: {
    part: { type: String, required: true },
    // what the block is now: { title, needs, code: { widget, page, modal }, triggers: { widget: 'Hook · Bedingung', … } }
    ctx: { type: Object, required: true },
    rules: { type: String, default: '' },
    // the conversation lives with the page, so it stays when one switches between the parts: { log: [], session: '' }
    talk: { type: Object, required: true },
    // part 'block': the ticked parts ([] → none), changed with emit('pick')
    pick: { type: Array, default: () => ['widget', 'page'] },
    // kept on this PC under this id once the block has one ('' = not yet)
    chatId: { type: String, default: '' },
    blockKey: { type: String, default: '' },
    // the block differs from what is saved; place: the page a new block goes on
    unsaved: { type: Boolean, default: false },
    place: { type: String, default: '' },
  },
  emits: ['apply', 'save', 'live', 'pick'],
  setup(props, { emit }) {
    const st = reactive({ conns: null, conn: '', busy: false, ctl: null });
    const text = ref('');
    const scroller = ref(null);
    // dictation and voice mode, as in the big chat (core/speech.js)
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
    // the parts she may change now
    const mine = computed(() => (props.part === 'block' ? PARTS.filter(p => props.pick.includes(p)) : [props.part]));
    function toggle(p) {
      const next = props.pick.includes(p) ? props.pick.filter(x => x !== p) : PARTS.filter(x => x === p || props.pick.includes(x));
      emit('pick', next);
    }

    const parts = computed(() => (props.part === 'card' ? ['card'] : props.part === 'ext' ? ['ext'] : PARTS));
    function files() {
      return parts.value.map(p => {
        const code = (props.ctx.code[p] || '').trim();
        return `=== ${FILE[p]} ===\n${code || '(noch leer)'}\n` + (props.ctx.triggers[p] ? `Auslöser: ${props.ctx.triggers[p]}\n` : '');
      }).join('\n');
    }
    function prompt(q, first) {
      const names = mine.value.map(p => FILE[p]);
      const others = parts.value.filter(p => !mine.value.includes(p)).map(p => FILE[p]);
      const task = [
        `Bearbeite nur ${names.join(' und ')}.` + (others.length ? ` ${others.join(' und ')} sind Kontext: lies sie, damit alles zusammenpasst, aber ändere sie nicht.` : ''),
        props.part === 'block' ? 'Den Namen und was der Block lesen darf, kannst du mit ```json block.json {"title": "…", "needs": ["…"]}``` setzen.' : '',
        props.part === 'ext' ? 'Name, Satz, Orte, Rechte und Adressen setzt du mit ```json ext.json {"title": "…", "sentence": "…", "place": ["side", "stage"], "may": ["people", "send", "transcript"], "hosts": ["…"]}```. Die Erweiterung läuft in einem Call: trinity.call.me (meine Person), trinity.call.people() (wer im Call ist, nur mit may people), trinity.call.state (der aufgehobene Stand dieses Calls), trinity.call.send(daten, { keep: true }) schickt JSON an alle im Call (höchstens 16 KB, keep hebt es für später Kommende auf, nur mit may send), trinity.call.stage(true|false) legt sie für alle auf die Bühne, trinity.call.on("data" | "people" | "line", fn) hört Daten der anderen, Kommen und Gehen, Zeilen der Mitschrift (nur mit may transcript). Gleichzeitige Änderungen zweier Personen zusammenführen (je Person ein Eintrag, der neueste gewinnt). Der Name zeiger ist vergeben.' : props.part === 'card' ? 'Name, Satz für Trinity, Eingaben, Beispielwerte, Adressen und Rechte setzt du mit ```json card.json {"title": "…", "sentence": "…", "inputs": [{"key": "…", "type": "text|number|bool|file|files|list", "required": true}], "example": {…}, "hosts": ["…"], "may": ["fullscreen", "sound", "files", "reply"]}```. Die Karte liest ihre Werte aus trinity.input, eine Datei aus den Werten mit trinity.file(pfad) (Promise mit Blob, nur mit may files), schreibt mit trinity.reply(text) ins Eingabefeld des Chats (nur mit may reply). Eine Seite einer anderen Website (Video-Player, Karte, …) läuft nicht im Rahmen selbst: trinity.embed(url, "16/9") lässt die Workbench sie unter die Karte setzen (nur https, nur eine Adresse unter hosts). Von draußen laden (Skripte, Bilder, iframes) geht nur von den Adressen unter hosts, erst nach dem Ja der Person.' : '',
      ].filter(Boolean).join(' ');
      const how = [
        'Eine Datei, die noch leer ist, schickst du ganz, in einem eigenen Codeblock, dessen erste Zeile so aussieht: ```html widget.html',
        'Eine Datei, die schon Code hat, änderst du mit Ersetz-Blöcken in einem Codeblock, dessen erste Zeile so aussieht: ```change widget.html — darin je Stelle:',
        '<<<<<<< ALT\n(der alte Text, genau wie in der Datei, ein paar Zeilen)\n=======\n(der neue Text)\n>>>>>>> NEU',
        'Ist mehr als die Hälfte der Datei neu, schick sie lieber ganz.',
      ].join('\n');
      return [
        first ? (props.part === 'ext' ? 'Du baust in Trinity an einer Erweiterung für Calls mit: eine kleine Seite (ext.html) in einem abgeschotteten Rahmen, die im Call in der Seitenleiste oder für alle auf der Bühne läuft und ihre Daten über den Call teilt.' : props.part === 'card' ? 'Du baust in Trinity an einer Karte für den Chat mit: eine kleine Seite (card.html) in einem abgeschotteten Rahmen, die du später in deinen Antworten mit Werten füllst (```karte <name> {json}).' : 'Du baust in Trinity an einem Block der Übersicht mit. Ein Block hat drei Teile: Übersichts-Widget (widget.html), Detail-Seite (page.html) und Modal (modal.html).') : '',
        first && props.rules ? '--- Regeln (WIDGETS.md) ---\n' + props.rules.trim() + '\n--- Ende der Regeln ---' : '',
        first ? 'Bau nach dem Baukasten (KIT.md oben): Klassen wie t-num, t-list, t-row, t-chip; Farben nur über Tokens; jeder sichtbare Text über trinity.text({ de, en }), Zeiten über trinity.ago. Es muss in Hell und Dunkel und in jedem Theme gut aussehen.' : '',
        props.part === 'ext' ? `Erweiterung: „${props.ctx.title || '(noch ohne Namen)'}“` + (props.ctx.meta ? '\n--- ext.json jetzt ---\n' + JSON.stringify(props.ctx.meta, null, 2) : '') : props.part === 'card' ? `Karte: „${props.ctx.title || '(noch ohne Namen)'}“` + (props.ctx.meta ? '\n--- card.json jetzt ---\n' + JSON.stringify(props.ctx.meta, null, 2) : '') : `Block: „${props.ctx.title || '(noch ohne Namen)'}“ · darf lesen: ${(props.ctx.needs || []).join(', ') || 'nichts'}`,
        '--- Die Dateien jetzt ---\n' + files() + '--- Ende der Dateien ---',
        task,
        how,
        'Antworte kurz in der Sprache der Frage.',
        '--- Frage ---\n' + q,
      ].filter(Boolean).join('\n\n');
    }

    // the answer without its code: the files become chips
    const shown = m => m.content.replace(FENCE, '').replace(/```[\s\S]*$/, m.done ? '' : '…').trim();
    // while she writes: what is coming, per part she may change, at most every half second
    let liveAt = 0, liveTimer = null;
    function live(answer, force = false) {
      const now = Date.now();
      if (!force && now - liveAt < 500) { if (!liveTimer) liveTimer = setTimeout(() => { liveTimer = null; live(answer, true); }, 500 - (now - liveAt)); return; }
      liveAt = now;
      const { whole } = filesIn(answer.content);
      const code = {}, writing = [];
      for (const [p, v] of Object.entries(whole)) if (mine.value.includes(p)) code[p] = v;
      const open = OPEN.exec(answer.content.replace(FENCE, ''));
      if (open && PART_OF[open[2]] && mine.value.includes(PART_OF[open[2]])) {
        const p = PART_OF[open[2]];
        writing.push(p);
        if (!isChange(open[1])) code[p] = open[3];
      }
      emit('live', { code, writing });
    }
    async function ask() {
      const q = text.value.trim();
      if (!q || st.busy || !conn.value || !mine.value.length) return;
      text.value = '';
      const first = !log.value.some(m => m.role === 'user' && !m.error);
      const sent = prompt(q, first);
      log.value.push({ role: 'user', content: q, ...(first ? { sent } : {}) });
      // history: the first question as it was sent (with the rules), later ones as typed, the last one with the files now
      const history = log.value.filter(m => !m.error && !m.miss).map(m => ({ role: m.role, content: m.sent || m.content }));
      history[history.length - 1] = { role: 'user', content: sent };
      const answer = reactive({ role: 'assistant', content: '', done: false, files: [], before: null, error: '', asks: [] });
      log.value.push(answer);
      scroll();
      st.busy = true; st.ctl = new AbortController();
      // text, her questions, the working sign and errors as in the Trinity chat (core/aistream.js)
      const s = follow(answer, { onText: () => { live(answer); scroll(); } });
      try {
        await api.aiChat({ id: st.conn, model: conn.value.model || '', session: props.talk.session, messages: history }, e => {
          s.on(e);
          if (e.type === 'done' && e.session) props.talk.session = e.session;
          if (e.type === 'ask') scroll();
        }, st.ctl.signal);
      } catch (err) { answer.error = err.name === 'AbortError' ? 'aborted' : 'net: ' + err.message; }
      s.end();
      clearTimeout(liveTimer); liveTimer = null;
      st.busy = false; st.ctl = null; answer.done = true;
      emit('live', { code: {}, writing: [], done: true });
      apply(answer);
      keep();
      scroll();
      sp.answered(answer.error || answer.miss ? '' : shown(answer));
    }
    // what came back goes into the editor at once; only the parts she may change
    function apply(answer) {
      const out = {}, meta = {}, miss = [];
      const { whole, changes, meta: metas } = filesIn(answer.content);
      if (props.part === 'block' || props.part === 'card' || props.part === 'ext') for (const body of metas) { try { Object.assign(meta, JSON.parse(body)); } catch { /* not JSON, left out */ } }
      for (const p of mine.value) {
        if (whole[p] !== undefined) { out[p] = whole[p]; continue; }
        if (!changes[p] || !changes[p].length) continue;
        const r = applyChanges(props.ctx.code[p] || '', changes[p]);
        if (r.miss !== undefined) miss.push(t('bc.change.miss', { file: FILE[p], line: r.miss }));
        else out[p] = r.text;
      }
      if (miss.length) answer.miss = miss.join(' ');
      if (!Object.keys(out).length && !Object.keys(meta).length) return;
      answer.before = { code: { ...props.ctx.code }, title: props.ctx.title, needs: [...(props.ctx.needs || [])], ...(props.ctx.meta ? { meta: JSON.parse(JSON.stringify(props.ctx.meta)) } : {}) };
      // changes: the lines of their new and old texts; a whole file: all its lines against all the old ones
      answer.files = Object.keys(out).map(p => {
        const was = (props.ctx.code[p] || '').trim();
        if (whole[p] === undefined) {
          const plus = changes[p].reduce((n, c) => n + countLines(c.neu), 0), minus = changes[p].reduce((n, c) => n + countLines(c.old), 0);
          return { name: FILE[p], diff: `+${plus} −${minus}` };
        }
        return { name: FILE[p], diff: was ? `+${countLines(out[p].trim())} −${countLines(was)}` : `+${countLines(out[p].trim())}` };
      }).concat(Object.keys(meta).length ? [{ name: props.part === 'card' ? 'card.json' : props.part === 'ext' ? 'ext.json' : 'block.json', diff: '' }] : []);
      emit('apply', { code: out, meta });
    }
    function undo(answer) {
      if (!answer.before) return;
      emit('apply', { code: answer.before.code, meta: answer.before.meta || { title: answer.before.title, needs: answer.before.needs } });
      answer.before = null; answer.undone = true;
    }
    // on this PC, with the block (once it has an id); the chat list leaves it out
    async function keep() {
      if (!props.chatId) return;
      const messages = log.value.filter(m => m.content && (m.role === 'user' || m.done)).map(m => ({ role: m.role, content: m.content, ...(m.error ? { error: m.error } : {}), ...(m.miss ? { miss: m.miss } : {}) }));
      if (!messages.length) return;
      try { await api.aiChatSave({ id: props.chatId, block: props.blockKey, title: (props.ctx.title || '') + ' · ' + (props.part === 'block' ? t('bc.h.block') : t('bb.part.' + props.part)), conn: st.conn, model: (conn.value && conn.value.model) || '', session: props.talk.session || '', messages }); } catch { /* stays in the page */ }
    }
    function stop() { if (st.ctl) st.ctl.abort(); }
    function scroll() { nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; }); }
    function key(e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }

    return { reconnect, emit, st, t, text, scroller, conn, log, mine, PARTS, toggle, shown, ask, undo, stop, key, keep, openSettings, sp, errorText };
  },
  template: `
  <div class="locks bc">
    <h4>{{ part === 'block' ? t('bc.h.block') : t('bc.h.part', { part: t('bb.part.' + part) }) }}<span>{{ part === 'block' ? t('bc.hint.block') : t('bc.hint.part') }}</span></h4>
    <div v-if="log.length" ref="scroller" class="bc-log">
      <template v-for="(m, i) in log" :key="i">
        <div v-if="m.role === 'user'" class="aic-u">{{ m.content }}</div>
        <div v-else class="aic-a plain">
          <div class="aic-body">
            <span class="bc-text">{{ shown(m) }}</span>
            <AiAsk v-for="a in m.asks || []" :key="a.id" :a="a" :live="!m.done" />
            <span v-if="m.files && m.files.length" class="bc-files">
              <span v-for="f in m.files" :key="f.name || f" class="bc-file"><code>{{ f.name || f }}</code> <b v-if="f.diff">{{ f.diff }}</b> {{ m.undone ? t('bc.undone') : t('bc.applied') }}</span>
              <button v-if="m.before" class="link" type="button" @click="undo(m)">{{ t('bc.undo') }}</button>
            </span>
            <small v-if="m.error" class="aic-err" role="alert">{{ errorText(m) }}</small>
            <p v-if="m.miss" class="err" role="alert"><b>{{ m.miss }}</b></p>
          </div>
        </div>
      </template>
      <WorkRoll v-if="st.busy" />
    </div>
    <p v-if="unsaved && log.some(m => m.files && m.files.length && !m.undone)" class="bc-unsaved"><span>{{ place ? t('bc.unsaved.on', { page: place }) : t('bc.unsaved') }} {{ part === 'card' || part === 'ext' ? '' : t('ue.bc.saveup') }}</span><button v-if="part === 'card' || part === 'ext'" class="btn primary" type="button" @click="emit('save')">{{ t('bb.save') }}</button></p>
    <p v-if="!log.length" class="hintline bc-empty">{{ part === 'block' ? t('bc.empty.block') : t('bc.empty.part', { part: t('bb.part.' + part) }) }}</p>
    <AiConnect v-if="st.conns && !st.conns.length" @connected="reconnect" />
    <div v-else class="bc-in">
      <div class="bc-pick" role="group" :aria-label="t('bc.pick')">
        <span>{{ t('bc.pick') }}</span>
        <template v-if="part === 'block'">
          <button v-for="p in PARTS" :key="p" class="bc-chip" type="button" :aria-pressed="String(mine.includes(p))" :disabled="st.busy" @click="toggle(p)">{{ t('bb.part.' + p) }}</button>
          <small>{{ mine.length ? t('bc.pick.hint') : t('bc.pick.none') }}</small>
        </template>
        <template v-else>
          <span class="bc-chip lock" aria-pressed="true">{{ t('bb.part.' + part) }}</span>
          <small>{{ t('bc.pick.only') }}</small>
        </template>
      </div>
      <div class="aic-comp ue-comp">
        <textarea class="aic-ta" v-model="text" rows="2" :placeholder="part === 'block' ? t('bc.ph.block') : t('bc.ph.part')" :aria-label="part === 'block' ? t('bc.ph.block') : t('bc.ph.part')" :disabled="!conn" @keydown="key"></textarea>
        <div class="aic-row">
          <span class="aic-sp"></span>
          <SpeechButtons :sp="sp" :disabled="st.busy || !conn" />
          <select v-if="st.conns && st.conns.length > 1" class="aic-conn ue-connsel" v-model="st.conn" :aria-label="t('bc.conn')"><option v-for="c in st.conns" :key="c.id" :value="c.id">{{ c.name }}</option></select>
          <span v-else-if="conn" class="aic-conn ue-connname">{{ conn.name }}</span>
          <button v-if="st.busy" class="aic-send" type="button" :aria-label="t('bc.stop')" :title="t('bc.stop')" @click="stop">■</button>
          <button v-else class="aic-send" type="button" :aria-label="t('bc.send')" :title="t('bc.send')" :disabled="!text.trim() || !conn || !mine.length" @click="ask">↑</button>
        </div>
      </div>
    </div>
  </div>`,
};
