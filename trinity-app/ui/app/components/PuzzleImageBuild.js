import { reactive, ref, computed, nextTick, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { icons, iconUrl, loadIcons } from '../core/icons.js';
import { useSpeech } from '../core/speech.js';
import SpeechButtons from './SpeechButtons.js';
import AiConnect from './AiConnect.js';
import AiAsk from './AiAsk.js';
import WorkRoll from './WorkRoll.js';
import { follow, errorText } from '../core/aistream.js';
import PuzzleIcon from './PuzzleIcon.js';
import DialogShell from './DialogShell.js';

/**
 * Bild bauen (design: entwicklung/design/puzzle-bilder.html): the picture of a puzzle made with the AI, a small dialog over the
 * puzzle: the draft and its variants on the left, the chat with dictation and undo on the right; the rarer settings (Art,
 * Ausgehend von, „Trinity darf ändern“, So sieht es aus, SVG) under „Mehr“. Every AI
 * can draw an SVG, because it is text; the kind „Bild (WebP)“ needs a connection to an image model, which does not exist
 * yet, so it stays off and says why. A draft is shown as an <img> only: nothing in it can run. Nothing is saved until
 * „Speichern“. The conversation is kept on this PC with the puzzle.
 */
const PARTS = ['motif', 'colors', 'form'];
const usable = c => c && c.state && !['missing', 'error', 'out'].includes(c.state.status);
const MAIN = /```svg[ \t]+icon\.svg[^\n]*\n([\s\S]*?)```/;
const VARIANT = /```svg[ \t]+variante-\d+\.svg[^\n]*\n([\s\S]*?)```/g;
const looksSvg = s => /<svg[\s>]/i.test(s) && /<\/svg>\s*$/i.test(s.trim());
const dataUrl = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

export default {
  components: { SpeechButtons, AiConnect, PuzzleIcon, DialogShell, AiAsk, WorkRoll },
  props: { kind: { type: String, required: true }, id: { type: String, required: true }, name: { type: String, default: '' } },
  emits: ['close'],
  setup(props, { emit }) {
    const st = reactive({ svg: '', saved: '', variants: [], start: 'blank', code: false, busy: false, saving: false, leave: false, msg: '', bad: false, conns: null, conn: '', ctl: null, pick: ['motif', 'colors'], sawCurrent: false, more: false });
    const talk = reactive({ log: [], session: '' });
    const text = ref(''), scroller = ref(null), upload = ref(null);
    const chatId = 'icon-' + props.kind + '-' + String(props.id).replace(/[^a-zA-Z0-9-]+/g, '-');
    const sp = useSpeech({ text, send: () => ask(), busy: () => st.busy });
    const conn = computed(() => (st.conns || []).find(c => c.id === st.conn) || null);
    // connected right here (AiConnect.js): the list again, the new one chosen
    async function reconnect(id) { try { const a = await api.ai(); st.conns = (a.connections || []).filter(usable); if (st.conns.some(c => c.id === id)) st.conn = id; } catch { /* the list stays */ } }
    const dirty = computed(() => st.svg.trim() !== st.saved.trim());
    const draftUrl = computed(() => (looksSvg(st.svg) ? dataUrl(st.svg) : ''));
    const where = computed(() => { const x = icons.map[`${props.kind}:${props.id}`]; return x ? x.path : ''; });

    onMounted(async () => {
      loadIcons();
      try {
        const a = await api.ai();
        st.conns = (a.connections || []).filter(usable);
        const c = st.conns.find(x => x.state.status === 'ok') || st.conns[0];
        st.conn = c ? c.id : '';
      } catch { st.conns = []; }
      await loadCurrent();
      try {
        const old = await api.aiChatOne(chatId);
        if (old && old.chat && Array.isArray(old.chat.messages)) { talk.log.push(...old.chat.messages.map(m => ({ ...m, done: true }))); talk.session = old.chat.session || ''; }
      } catch { /* no conversation yet */ }
      scroll();
    });
    async function loadCurrent() {
      const x = icons.map[`${props.kind}:${props.id}`];
      if (!x || x.ext !== 'svg') { st.sawCurrent = false; return; }
      try { const s = await (await fetch(iconUrl(props.kind, props.id))).text(); st.svg = s; st.saved = s; st.start = 'current'; st.sawCurrent = true; } catch { /* starts empty */ }
    }
    async function pickStart(v) {
      st.start = v;
      if (v === 'blank') { st.svg = ''; st.variants = []; }
      else if (v === 'current') { const s = st.saved; await loadCurrent(); if (!st.sawCurrent) st.svg = s; }
      else if (v === 'file') { upload.value.click(); }
    }
    async function fromFile(e) {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      const s = await f.text();
      if (!looksSvg(s)) { st.msg = t('pic.err.not-image'); st.bad = true; return; }
      st.svg = s; st.msg = ''; st.bad = false;
    }

    function prompt(q, first) {
      const names = st.pick.map(p => t('pic.part.' + p)).join(', ');
      return [
        first ? t('pic.ai.intro', { name: props.name || props.id, kind: t('pic.kind.' + props.kind) }) : '',
        first ? t('pic.ai.rules', { kb: (icons.settings && icons.settings.svgKb) || 30 }) : '',
        st.svg.trim() ? t('pic.ai.now') + '\n```svg\n' + st.svg + '\n```' : t('pic.ai.empty'),
        t('pic.ai.only', { parts: names }),
        t('pic.ai.answer'),
        '---\n' + q,
      ].filter(Boolean).join('\n\n');
    }
    const shown = m => m.content.replace(/```[\s\S]*?```/g, '').replace(/```[\s\S]*$/, m.done ? '' : '…').trim();

    async function ask() {
      const q = text.value.trim();
      if (!q || st.busy || !conn.value || !st.pick.length) return;
      text.value = '';
      const first = !talk.log.some(m => m.role === 'user' && !m.error);
      const sent = prompt(q, first);
      talk.log.push({ role: 'user', content: q, sent });
      const history = talk.log.filter(m => !m.error).map(m => ({ role: m.role, content: m.sent || m.content }));
      const answer = reactive({ role: 'assistant', content: '', done: false, before: null, changed: [], error: '', asks: [] });
      talk.log.push(answer);
      scroll();
      st.busy = true; st.ctl = new AbortController();
      // text, her questions, the working sign and errors as in the Trinity chat (core/aistream.js)
      const s = follow(answer, { onText: scroll });
      try {
        await api.aiChat({ id: st.conn, model: conn.value.model || '', session: talk.session, messages: history }, e => {
          s.on(e);
          if (e.type === 'done' && e.session) talk.session = e.session;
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
    function apply(answer) {
      const m = MAIN.exec(answer.content);
      if (!m) return;
      const svg = m[1].trim();
      if (!looksSvg(svg)) { answer.error = t('pic.chat.bad'); return; }
      answer.before = { svg: st.svg, variants: st.variants };
      answer.changed = st.pick.slice();
      st.svg = svg;
      st.variants = [...answer.content.matchAll(VARIANT)].map(x => x[1].trim()).filter(looksSvg).slice(0, 3);
    }
    function undo(answer) { if (!answer.before) return; st.svg = answer.before.svg; st.variants = answer.before.variants; answer.before = null; answer.undone = true; }
    function useVariant(i) { const old = st.svg; st.svg = st.variants[i]; if (old) st.variants.splice(i, 1, old); }

    async function save() {
      if (!looksSvg(st.svg)) { st.msg = t('pic.err.svg-unsafe'); st.bad = true; return; }
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.puzzleIconSet({ kind: props.kind, id: props.id, file: { svg: st.svg } });
        if (!r.ok) { st.msg = t('pic.err.' + r.error, { kb: r.max || 30 }); st.bad = true; return; }
        st.saved = st.svg;
        st.msg = t('pic.saved');
        await loadIcons(true);
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.saving = false; }
    }
    async function keep() {
      const messages = talk.log.filter(m => m.content && (m.role === 'user' || m.done)).map(m => ({ role: m.role, content: m.content, ...(m.error ? { error: m.error } : {}) }));
      if (!messages.length) return;
      try { await api.aiChatSave({ id: chatId, block: 'icon:' + chatId, title: (props.name || props.id) + ' · ' + t('pic.build.h'), conn: st.conn, model: (conn.value && conn.value.model) || '', session: talk.session || '', messages }); } catch { /* only the conversation */ }
    }
    function leave() { if (dirty.value && !st.leave) { st.leave = true; return; } emit('close'); }
    const toggle = p => { st.pick = st.pick.includes(p) ? st.pick.filter(x => x !== p) : PARTS.filter(x => x === p || st.pick.includes(x)); };
    function stop() { if (st.ctl) st.ctl.abort(); }
    function scroll() { nextTick(() => { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; }); }
    function key(e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }
    const log = computed(() => talk.log);

    return { reconnect, emit, st, t, text, scroller, upload, conn, dirty, draftUrl, where, log, PARTS, shown, ask, undo, stop, key, save, leave, toggle, pickStart, fromFile, useVariant, dataUrl, sp, openSettings, errorText };
  },
  template: `
  <DialogShell :title="t('pic.build.h') + ' · ' + (name || id)" size="lg" @close="leave">
    <div class="pi-dia" data-trinity="icon.build">
      <p v-if="st.msg && st.bad" class="err pi-wide" role="alert"><b>{{ st.msg }}</b></p>
      <div class="pi-dia-l">
        <img v-if="draftUrl" class="pi-big" :src="draftUrl" :alt="t('pic.tile.draft')">
        <span v-else class="pi-big pi-blank"><PuzzleIcon :kind="kind" /></span>
        <div v-if="st.variants.length" class="pi-vars"><button v-for="(v, i) in st.variants" :key="i" type="button" class="pi-var" :aria-label="t('pic.tile.variants') + ' ' + (i + 1)" @click="useVariant(i)"><img :src="dataUrl(v)" alt=""></button></div>
        <small class="hintline">{{ st.variants.length ? t('pic.tile.variants.d') : t('pic.tile.variants.none') }}</small>
      </div>
      <div class="pi-dia-r bc">
        <div v-if="log.length" ref="scroller" class="bc-log">
          <div v-for="(m, i) in log" :key="i" class="bc-msg" :class="m.role">
            <template v-if="m.role === 'user'">{{ m.content }}</template>
            <template v-else>
              <WorkRoll v-if="!m.done && st.busy" />
              <span class="bc-text">{{ shown(m) }}</span>
              <span v-if="m.changed && m.changed.length" class="bc-files">
                <span v-for="p in m.changed" :key="p" class="bc-file"><code>{{ t('pic.part.' + p) }}</code> {{ m.undone ? t('bc.undone') : t('thb.chat.changed') }}</span>
                <button v-if="m.before" class="link" type="button" @click="undo(m)">{{ t('bc.undo') }}</button>
              </span>
              <AiAsk v-for="a in m.asks || []" :key="a.id" :a="a" :live="!m.done" /><small v-if="m.error" class="aic-err" role="alert">{{ errorText(m) }}</small>
            </template>
          </div>
        </div>
        <p v-else class="hintline bc-empty">{{ t('pic.chat.empty') }}</p>
        <AiConnect v-if="st.conns && !st.conns.length" @connected="reconnect" />
        <div v-else class="bc-in">
          <textarea class="inp" v-model="text" rows="2" :placeholder="t('pic.chat.ph')" :disabled="!conn" @keydown="key" data-trinity="icon.chat"></textarea>
          <div class="bc-act">
            <select v-if="st.conns && st.conns.length > 1" class="inp" v-model="st.conn" :aria-label="t('bc.conn')"><option v-for="c in st.conns" :key="c.id" :value="c.id">{{ c.name }}</option></select>
            <span v-else-if="conn" class="hintline">{{ conn.name }}</span>
            <SpeechButtons :sp="sp" :disabled="st.busy || !conn" />
            <button v-if="st.busy" class="btn" type="button" @click="stop">{{ t('bc.stop') }}</button>
            <button v-else class="btn primary" type="button" :disabled="!text.trim() || !conn || !st.pick.length" @click="ask">{{ t('bc.send') }}</button>
          </div>
        </div>
        <button class="link pi-morebtn" type="button" :aria-expanded="String(st.more)" @click="st.more = !st.more">{{ t('pr.more') }} {{ st.more ? '▾' : '▸' }}</button>
      </div>
      <div v-if="st.more" class="pi-more">
        <label>{{ t('pic.art') }}<span class="seg" role="radiogroup" :aria-label="t('pic.art')"><button type="button" role="radio" aria-checked="true">{{ t('pic.art.svg') }}</button><button type="button" role="radio" aria-checked="false" disabled :title="t('pic.art.webp.why')">{{ t('pic.art.webp') }}</button></span></label>
        <label>{{ t('pic.start') }}<select class="inp" :value="st.start" @change="pickStart($event.target.value)"><option v-if="st.sawCurrent" value="current">{{ t('pic.start.current') }}</option><option value="blank">{{ t('pic.start.blank') }}</option><option value="file">{{ t('pic.start.file') }}</option></select><input ref="upload" type="file" hidden accept="image/svg+xml,.svg" :aria-label="t('pic.start.file')" @change="fromFile"></label>
        <small class="hintline pi-wide">{{ t('pic.art.webp.why') }}</small>
        <div class="bc-pick pi-wide" role="group" :aria-label="t('thb.chat.pick')">
          <span>{{ t('thb.chat.pick') }}</span>
          <button v-for="p in PARTS" :key="p" class="bc-chip" type="button" :aria-pressed="String(st.pick.includes(p))" :disabled="st.busy" @click="toggle(p)">{{ t('pic.part.' + p) }}</button>
          <small>{{ st.pick.length ? t('thb.chat.pick.hint') : t('thb.chat.pick.none') }}</small>
        </div>
        <div class="pi-see-line pi-wide">
          <span class="hintline">{{ t('pic.tile.see') }}</span>
          <PuzzleIcon :url="draftUrl" :kind="kind" />
          <span class="ag-tag ssk-chip pi-chip"><PuzzleIcon :url="draftUrl" :kind="kind" />{{ name || id }}</span>
          <span class="pi-sw"><span class="pi-sw-d"><PuzzleIcon :url="draftUrl" :kind="kind" /><small>{{ t('look.mode.dark') }}</small></span><span class="pi-sw-l"><PuzzleIcon :url="draftUrl" :kind="kind" /><small>{{ t('look.mode.light') }}</small></span></span>
        </div>
        <div class="pi-wide pi-code">
          <span><button class="link" type="button" :aria-expanded="String(st.code)" @click="st.code = !st.code">SVG {{ st.code ? '▾' : '▸' }}</button> <small class="hintline">{{ t('pic.code.d') }}</small></span>
          <textarea v-if="st.code" v-model="st.svg" class="tpl-json" spellcheck="false" :aria-label="t('pic.code')"></textarea>
        </div>
        <small v-if="where" class="hintline pi-wide">{{ t('pic.where') }} <code>{{ where }}</code></small>
      </div>
    </div>
    <template #foot>
      <span class="pi-foot-l">
        <span v-if="st.leave" class="bb-sure">{{ t('bb.unsaved.leave') }} <button class="btn" type="button" @click="emit('close')">{{ t('bb.unsaved.drop') }}</button><button class="link" type="button" @click="st.leave = false">{{ t('bb.remove.no') }}</button></span>
        <span v-else-if="dirty && !st.msg" class="hintline">{{ t('bb.unsaved') }}</span>
        <span v-if="st.msg && !st.bad" class="share-msg" aria-live="polite">{{ st.msg }}</span>
      </span>
      <button v-if="!st.leave" class="btn" type="button" @click="leave">{{ t(dirty ? 'ssk.cancel' : 'ds.close') }}</button>
      <button class="btn primary" type="button" :disabled="st.saving || !draftUrl || !dirty" @click="save">{{ t('thb.save') }}</button>
    </template>
  </DialogShell>`,
};
