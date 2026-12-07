import { ref, reactive, computed, nextTick, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { useSpeech } from '../core/speech.js';
import { fromAnswer, saidIn, lineDiff, changed, cleanItems, blockDiff } from '../core/pageai.js';
import DialogShell from './DialogShell.js';
import SpeechButtons from './SpeechButtons.js';
import AiConnect from './AiConnect.js';
import AiAsk from './AiAsk.js';
import WorkRoll from './WorkRoll.js';
import { follow, errorText } from '../core/aistream.js';

/**
 * „Mit Trinity bearbeiten“ (design entwicklung/design/seiten-mit-ki.html, Fassung 2, points 1 and 8 to 11): one modal
 * for every page. Type or dictate a wish; Trinity changes the page; the changes show before anything is saved
 * (a text page: the lines before and after; a block page: blocks new, gone, changed); „Übernehmen“ hands the result
 * to the page, which saves it as it always does (one commit for the team, never a push); „Verwerfen“ drops it.
 *
 *   kind 'text'    text: the Markdown of the page; part: the text marked on the page (scope „Nur Auswahl“)
 *   kind 'blocks'  items: the page's blocks; catalog { lib: [{ id, name }], code: [{ id, name }] }; name(item) shows one
 *
 * The chat is the one of Block bauen (connections, streaming, dictation: core/speech.js, SpeechButtons). The answer
 * carries the page as a whole file (```markdown seite.md / ```json seite.json) or, for text, changes with
 * <<<<<<< ALT / ======= / >>>>>>> NEU (core/pageai.js). Trinity over MCP does the same with trinity_save (puzzles seiten,
 * pages); docs/seiten-mit-ki.md.
 */
const usable = c => c && c.state && !['missing', 'error', 'out'].includes(c.state.status);

export default {
  components: { DialogShell, SpeechButtons, AiConnect, AiAsk, WorkRoll },
  props: {
    kind: { type: String, required: true },
    title: { type: String, default: '' },
    text: { type: String, default: '' },
    part: { type: String, default: '' },
    // „Mit Trinity schreiben“ (the „/“ menu of a text page): new text before block at (≥ 0), after the block atText
    at: { type: Number, default: -1 },
    atText: { type: String, default: '' },
    // a wish to send at once (a new page from „Mit Trinity bauen“, NavOwn.js)
    wish: { type: String, default: '' },
    items: { type: Array, default: () => [] },
    catalog: { type: Object, default: () => ({ lib: [], code: [] }) },
    name: { type: Function, default: it => it.id || it.block || it.title || '' },
    foot: { type: String, default: '' },
    saving: { type: Boolean, default: false },
  },
  emits: ['close', 'apply'],
  setup(props, { emit }) {
    const st = reactive({ conns: null, conn: '', busy: false, ctl: null, log: [], session: '', scope: props.at >= 0 ? 'at' : props.part ? 'part' : 'page', block: 0, result: null, err: '' });
    const text = ref('');
    const scroller = ref(null);
    const input = ref(null);
    const sp = useSpeech({ text, send: () => ask(), busy: () => st.busy });
    onMounted(async () => {
      try {
        const a = await api.ai();
        st.conns = (a.connections || []).filter(usable);
        const c = st.conns.find(x => x.state.status === 'ok') || st.conns[0];
        st.conn = c ? c.id : '';
      } catch { st.conns = []; }
      await nextTick(); if (input.value) input.value.focus();
      if (props.wish) { text.value = props.wish; if (conn.value) ask(); }
    });
    const conn = computed(() => (st.conns || []).find(c => c.id === st.conn) || null);
    // connected right here (AiConnect.js): the list again, the new one chosen
    async function reconnect(id) { try { const a = await api.ai(); st.conns = (a.connections || []).filter(usable); if (st.conns.some(c => c.id === id)) st.conn = id; } catch { /* the list stays */ } }
    const file = computed(() => (props.kind === 'text' ? 'seite.md' : 'seite.json'));
    // what the page is now: the last result Trinity proposed, else the page
    const now = () => (st.result ? st.result.value : props.kind === 'text' ? props.text : props.items);

    function prompt(q, first) {
      const blocks = props.kind === 'blocks';
      const page = blocks ? JSON.stringify(now(), null, 2) : now();
      const scope = blocks
        ? (st.scope === 'part' ? `Ändere nur den Block Nr. ${st.block + 1} (${props.name(now()[st.block] || {})}); die anderen bleiben genau, wie sie sind.` : 'Du darfst die ganze Seite ändern.')
        : st.scope === 'at' ? 'Schreib an einer Stelle neuen Text dazu: ' + (props.atText ? `direkt nach diesem Abschnitt:
--- Abschnitt ---
${props.atText}
--- Ende des Abschnitts ---
Ersetz dafür den Abschnitt durch den Abschnitt und den neuen Text.` : 'ganz am Anfang der Seite.') + ' Ändere sonst nichts.'
        : (st.scope === 'part' && props.part ? `Ändere nur diese Stelle der Seite, alles andere bleibt Zeichen für Zeichen:\n--- Stelle ---\n${props.part}\n--- Ende der Stelle ---` : 'Du darfst die ganze Seite ändern.');
      return [
        first ? (blocks
          ? 'Du bearbeitest in Trinity eine Seite aus Blöcken (wie die Übersicht). Die Seite ist eine JSON-Liste. Möglich sind: {"id": "<Block der Auswahl>"}, {"type": "code", "block": "<Code-Block>"}, {"type": "built", "title": "…", "src": "tasks|commits|runs", "what": "done|new", "by": "week|kind|person|none", "filter": "", "view": "bars|line|hbars|number"} (Baukasten: Zahl oder Diagramm aus den Daten); jeder Eintrag darf "span" haben: 3, 4, 6, 8, 9 oder 12 (Zwölftel der Breite).\n'
            + '--- Blöcke der Auswahl ---\n' + props.catalog.lib.map(x => `${x.id}: ${x.name}`).join('\n')
            + (props.catalog.code.length ? '\n--- Code-Blöcke ---\n' + props.catalog.code.map(x => `${x.id}: ${x.name}`).join('\n') : '')
          : 'Du bearbeitest in Trinity eine Textseite (Markdown). Kästen ```trinity-block … ``` sind eingebettete Blöcke: lass sie stehen, außer die Bitte betrifft sie. Neue Kästen darfst du schreiben: eine Zahl oder ein Diagramm mit den Zeilen built: <Titel>, src: tasks|commits|runs, what: done|new (nur bei tasks), by: week|kind|person|none, view: bars|line|hbars|number (eine Zahl: by none, view number); ein Widget der Übersicht mit widget: <id> (project, next, kpis, flow, open, step, oldest, attn, news, kind, person, lead, commits, runs, usage, baseline, brain-graph). Jeder Kasten steht für sich zwischen Leerzeilen.') : '',
        `Seite: „${props.title}“`,
        `--- ${file.value} jetzt ---\n${page}\n--- Ende ---`,
        scope,
        blocks
          ? 'Antworte mit der ganzen neuen Liste in einem Codeblock, dessen erste Zeile so aussieht: ````json seite.json (vier Backticks, geschlossen mit vier)'
          : 'Die Seite enthält selbst Codeblöcke mit drei Backticks, darum nimmst du für deinen Codeblock vier (````) und schließt ihn mit vier. Kleine Änderungen schickst du als Ersetz-Blöcke in einem Codeblock, dessen erste Zeile so aussieht: ````change seite.md — darin je Stelle:\n<<<<<<< ALT\n(der alte Text, genau wie in der Seite)\n=======\n(der neue Text)\n>>>>>>> NEU\nIst mehr als die Hälfte neu, schick die ganze Seite: ````markdown seite.md',
        'Sag in ein, zwei Sätzen, was du geändert hast, in der Sprache der Bitte.',
        '--- Bitte ---\n' + q,
      ].filter(Boolean).join('\n\n');
    }

    async function ask() {
      const q = text.value.trim();
      if (!q || st.busy || !conn.value) return;
      text.value = ''; st.err = '';
      const first = !st.log.some(m => m.role === 'user');
      const sent = prompt(q, first);
      st.log.push({ role: 'user', content: q, sent });
      const history = st.log.map(m => ({ role: m.role, content: m.sent || m.content }));
      const answer = reactive({ role: 'assistant', content: '', done: false, error: '', asks: [] });
      st.log.push(answer);
      scroll();
      st.busy = true; st.ctl = new AbortController();
      // text, her questions, the working sign and errors as in the Trinity chat (core/aistream.js)
      const s = follow(answer, { onText: scroll });
      try {
        await api.aiChat({ id: st.conn, model: conn.value.model || '', session: st.session, messages: history }, e => {
          s.on(e);
          if (e.type === 'done' && e.session) st.session = e.session;
          if (e.type === 'ask') scroll();
        }, st.ctl.signal);
      } catch (err) { answer.error = err.name === 'AbortError' ? 'aborted' : 'net: ' + err.message; }
      s.end();
      st.busy = false; st.ctl = null; answer.done = true;
      take(answer);
      scroll();
      sp.answered(answer.error ? '' : saidIn(answer.content));
    }
    // what came back becomes the proposal; nothing is saved yet
    function take(answer) {
      const base = now();
      if (props.kind === 'text') {
        const r = fromAnswer(answer.content, 'seite.md', base);
        if (!r) return;
        if (r.miss !== undefined) { st.err = t('pai.miss', { line: r.miss }); return; }
        st.result = { value: r.text };
        return;
      }
      const r = fromAnswer(answer.content, 'seite.json', '');
      if (!r || r.text === undefined) return;
      let list; try { list = JSON.parse(r.text); } catch { st.err = t('pai.json'); return; }
      const c = cleanItems(list, { lib: props.catalog.lib.map(x => x.id), code: props.catalog.code.map(x => x.id) });
      if (c.dropped.length) st.err = t('pai.dropped', { list: c.dropped.join(', ') });
      st.result = { value: c.items };
    }
    const diff = computed(() => {
      if (!st.result) return null;
      return props.kind === 'text' ? lineDiff(props.text, st.result.value) : blockDiff(props.items, st.result.value, props.name);
    });
    const any = computed(() => !!diff.value && (props.kind === 'text' ? changed(diff.value) : diff.value.length > 0));
    function drop() { st.result = null; st.err = ''; }
    function apply() { if (any.value && !props.saving) emit('apply', st.result.value); }
    function stop() { if (st.ctl) st.ctl.abort(); }
    function close() { stop(); emit('close'); }
    function scroll() { nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; }); }
    function key(e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }
    // a new block of the Baukasten in the words of its form (Daten · Gruppiert nach · Darstellung)
    const BY = { week: 'time', kind: 'kind', person: 'person', none: 'none' };
    const built = it => (it && it.type === 'built' ? [t('ov.b.src.' + it.src), t('ov.b.by.' + (BY[it.by] || 'time')), t('ov.b.view.' + it.view)].join(' · ') : '');
    const blockNames = computed(() => props.items.map((it, i) => ({ i, name: props.name(it) })));
    return { reconnect, built, t, st, text, scroller, input, sp, conn, diff, any, ask, drop, apply, stop, close, key, saidIn, blockNames, openSettings, errorText };
  },
  template: `
  <DialogShell :title="t('pai.h', { name: title })" size="lg" @close="close">
    <div class="pai-b">
      <p v-if="st.scope === 'at'" class="hintline pai-at">{{ atText ? t('pai.at', { text: atText.length > 70 ? atText.slice(0, 70) + '…' : atText }) : t('pai.at.top') }}</p>
      <div v-else class="pai-scope">
        <span>{{ t('pai.scope') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('pai.scope')">
          <button type="button" role="radio" :aria-checked="String(st.scope === 'page')" @click="st.scope = 'page'">{{ t('pai.scope.page') }}</button>
          <button type="button" role="radio" :aria-checked="String(st.scope === 'part')" :disabled="kind === 'text' ? !part : !items.length" :title="kind === 'text' && !part ? t('pai.scope.part.how') : ''" @click="st.scope = 'part'">{{ t(kind === 'text' ? 'pai.scope.part' : 'pai.scope.block') }}</button>
        </span>
        <select v-if="kind === 'blocks' && st.scope === 'part'" v-model.number="st.block" class="inp pai-pick" :aria-label="t('pai.scope.block')"><option v-for="b in blockNames" :key="b.i" :value="b.i">{{ b.i + 1 }} · {{ b.name }}</option></select>
        <small v-else-if="kind === 'text' && st.scope === 'part'" class="hintline pai-part">„{{ part.length > 80 ? part.slice(0, 80) + '…' : part }}“</small>
      </div>

      <div v-if="st.log.length" ref="scroller" class="bc-log pai-log" aria-live="polite">
        <template v-for="(m, i) in st.log" :key="i">
          <div v-if="m.role === 'user'" class="aic-u">{{ m.content }}</div>
          <div v-else class="aic-a plain"><div>{{ saidIn(m.content, m.done) || (m.done ? '' : '…') }}<WorkRoll v-if="!m.done && st.busy" /><AiAsk v-for="a in m.asks || []" :key="a.id" :a="a" :live="!m.done" /><small v-if="m.error" class="aic-err" role="alert">{{ errorText(m) }}</small></div></div>
        </template>
      </div>

      <template v-if="diff">
        <div class="pai-h">{{ t('pai.changes') }}</div>
        <p v-if="!any" class="tf-empty">{{ t('pai.same') }}</p>
        <div v-else-if="kind === 'text'" class="pai-diff" role="list">
          <div v-for="(d, i) in diff" :key="i" role="listitem" :class="d.op === '+' ? 'p' : d.op === '-' ? 'm' : d.op === '…' ? 'f' : 'c'"><template v-if="d.op === '…'">{{ t(d.n === 1 ? 'pai.fold.one' : 'pai.fold', { n: d.n }) }}</template><template v-else><i aria-hidden="true">{{ d.op === '=' ? ' ' : d.op === '+' ? '+' : '−' }}</i><span class="sr-only">{{ d.op === '+' ? t('pai.add') : d.op === '-' ? t('pai.del') : '' }}</span>{{ d.line || ' ' }}</template></div>
        </div>
        <ul v-else class="pai-chg">
          <li v-for="(d, i) in diff" :key="i" :class="d.op === '+' ? 'add' : d.op === '-' ? 'del' : 'chg'">
            <i aria-hidden="true">{{ d.op === '-' ? '−' : d.op }}</i>
            <div><b>{{ d.order ? t('pai.order') : d.name }}</b><small v-if="d.detail || d.span || built(d.item)">{{ [d.detail || built(d.item), d.span ? t('pai.width', { w: d.span }) : ''].filter(Boolean).join(' · ') }}</small><span class="sr-only">{{ d.op === '+' ? t('pai.add') : d.op === '-' ? t('pai.del') : t('pai.chg') }}</span></div>
          </li>
        </ul>
      </template>
      <p v-if="st.err" class="err" role="alert">{{ st.err }}</p>

      <AiConnect v-if="st.conns && !st.conns.length" @connected="reconnect" />
      <div class="aic-comp ue-comp">
        <textarea ref="input" class="aic-ta" v-model="text" rows="2" :placeholder="t(st.log.length ? 'pai.ph.more' : 'pai.ph')" :aria-label="t('pai.ph')" :disabled="!conn" @keydown="key"></textarea>
        <div class="aic-row">
          <span class="aic-sp"></span>
          <SpeechButtons :sp="sp" :disabled="st.busy || !conn" />
          <select v-if="st.conns && st.conns.length > 1" class="aic-conn ue-connsel" v-model="st.conn" :aria-label="t('bc.conn')"><option v-for="c in st.conns" :key="c.id" :value="c.id">{{ c.name }}</option></select>
          <span v-else-if="conn" class="aic-conn ue-connname">{{ conn.name }}</span>
          <button v-if="st.busy" class="aic-send" type="button" :aria-label="t('bc.stop')" :title="t('bc.stop')" @click="stop">■</button>
          <button v-else class="aic-send" type="button" :aria-label="t('bc.send')" :title="t('bc.send')" :disabled="!text.trim() || !conn" @click="ask">↑</button>
        </div>
      </div>
    </div>
    <template #foot>
      <div class="pai-foot">
        <small>{{ foot }}</small>
        <button type="button" class="btn" :disabled="!st.result || st.busy" @click="drop">{{ t('pai.drop') }}</button>
        <button type="button" class="btn primary" :disabled="!any || st.busy || saving" @click="apply">{{ saving ? t('sv.saving') : t('pai.apply') }}</button>
      </div>
    </template>
  </DialogShell>`,
};
