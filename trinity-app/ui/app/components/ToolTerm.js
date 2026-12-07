import { Icon } from './Icon.js';
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, toolOf, labelOf, provide, onToolStatus } from '../core/tools.js';
import { xterm } from '../core/vendor.js';
// as `view`: the console has its own screen() (its last lines), which would hide this one and make the font size NaN
import { screen as view } from '../core/screen.js';
import { openSettings } from '../core/store.js';
import { voiceStore, loadVoice, hearing, canHear } from '../core/voice-cloud.js';

/**
 * One console in the dock (kind shell): xterm.js here, a pseudo-terminal on the server (engine/lib/tools-pty.js).
 * Its colours are the look's tokens. Unmounting (dock folded, page left) only lets go of it: the console runs
 * on, and the next time it shows what came meanwhile.
 * Keys and output share one WebSocket (in order, no request per key).
 * What Trinity reads along is the screen as xterm shows it, not the raw stream with its redraws.
 *
 * Sprechen (design entwicklung/design/konsolen-sprechen.html): the talk key (Tab unless set otherwise in
 * Einstellungen › Entwicklermodus) starts a recording while the console's input is empty; with text typed it goes to
 * the console as always (Tab completes). The key again: the words go in as one paste, then Enter, unless the console
 * is working or at its limit (then only pasted). Esc throws the recording away. The recognition is the Trinity chat's
 * (Einstellungen › Trinity › Sprache: the browser's or a connected one).
 */
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export default {
  components: { Icon },
  props: { id: { type: String, required: true }, visible: { type: Boolean, default: true } },
  setup(props) {
    const el = ref(null);
    const err = ref(''), ended = ref(false);
    // talk: '' | listen | finish (the words are being written out); said = the finished words, saying = the part
    // still unsure; note = one line after it (busy, nothing heard, an error) with its kind
    const talk = ref(''), said = ref(''), saying = ref(''), note = ref(''), noteKind = ref(''), privacy = ref(false);
    let dict = null, toss = false, noteTimer = 0;
    let term = null, fit = null, ws = null, ro = null, timer = 0, alive = true;
    // another person's console (Mitverfolgen): it keeps that console's size and shrinks its letters to fit the card
    let fixed = null, baseFont = 0, fixT = 0;
    function fixTo(cols, rows) {
      if (!term || !el.value) return;
      fixed = { cols, rows, w: el.value.clientWidth, h: el.value.clientHeight };
      baseFont = baseFont || (Number.isFinite(term.options.fontSize) ? term.options.fontSize : 13);
      term.options.fontSize = baseFont;
      term.resize(cols, rows);
      // measured once it is drawn in the new size
      clearTimeout(fixT);
      fixT = setTimeout(() => {
        const box = term && term.element && term.element.querySelector('.xterm-screen');
        if (!box || !box.offsetWidth || !el.value) return;
        const k = Math.min(el.value.clientWidth / box.offsetWidth, el.value.clientHeight / box.offsetHeight);
        if (k < 1) { term.options.fontSize = Math.max(6, Math.floor(baseFont * k * 2) / 2); term.resize(cols, rows); }
      }, 80);
    }
    // one WebSocket per console for keys and output (engine/lib/tools-ws.js): no request per key, and no
    // waiting for one of the browser's six connections per server; what is typed before it opens waits here
    let queue = '';
    const out = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
    function flush() { if (queue && ws && ws.readyState === 1) { out({ t: 'in', d: queue }); queue = ''; } }
    // the screen's last lines; on the cursor line only what is left of it (no grey suggestions)
    function screen(n = 80) {
      if (!term) return '';
      const b = term.buffer.active, end = b.baseY + b.cursorY, out = [];
      for (let i = Math.max(0, end - n + 1); i <= end; i++) {
        const l = b.getLine(i);
        if (l) out.push(i === end ? l.translateToString(true, 0, b.cursorX) : l.translateToString(true));
      }
      return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    // the 16 terminal colours come from the look too: xterm's own (a glaring yellow for PowerShell's commands,
    // unreadable on a light look) never fit; normal and bright share one token
    const ANSI = { black: '--surface-2', red: '--wire-4', green: '--wire-2', yellow: '--wire-5', blue: '--wire-1', magenta: '--wire-3', cyan: '--accent-text', white: '--text-2' };
    const theme = () => {
      const th = { background: css('--surface') || undefined, foreground: css('--text') || undefined, cursor: css('--accent') || undefined,
        cursorAccent: css('--surface') || undefined, selectionBackground: css('--line') || undefined };
      for (const [name, tok] of Object.entries(ANSI)) {
        const v = css(tok) || undefined;
        th[name] = v; th['bright' + name[0].toUpperCase() + name.slice(1)] = v;
      }
      th.brightBlack = css('--text-3') || undefined; th.brightWhite = css('--text') || undefined;
      // on a light look "black" is the dark ink and "white" the paper, the other way round
      if (document.documentElement.dataset.mode === 'light') {
        [th.black, th.white] = [css('--text-2') || undefined, css('--surface-2') || undefined];
        [th.brightBlack, th.brightWhite] = [css('--text-3') || undefined, css('--surface') || undefined];
      }
      return th;
    };

    function size() {
      if (!term || !fit || !props.visible || !el.value || !el.value.offsetHeight) return;
      if (fixed) { if (el.value.clientWidth !== fixed.w || el.value.clientHeight !== fixed.h) fixTo(fixed.cols, fixed.rows); return; }
      try { fit.fit(); } catch { return; }
      clearTimeout(timer);
      timer = setTimeout(() => out({ t: 'size', cols: term.cols, rows: term.rows }), 120);
    }

    async function connect() {
      err.value = ''; ended.value = false;
      const r = await api.toolPost('pty/start', { id: props.id, cols: term.cols, rows: term.rows }, tools.key).catch(() => ({ ok: false, error: 'net' }));
      if (!alive) return;
      if (!r.ok) { err.value = t('tl.err.' + (r.error || 'other'), { cmd: (toolOf(props.id) || {}).cmd || '' }); return; }
      if (!tools.running.includes(props.id)) tools.running.push(props.id);
      if (ws) ws.close();
      const w = ws = new WebSocket(api.toolWsUrl(props.id, tools.key));
      w.onopen = () => { out({ t: 'size', cols: term.cols, rows: term.rows }); flush(); };
      w.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.e === 'backlog') { term.reset(); term.write(m.d); }
        else if (m.e === 'size') fixTo(m.cols, m.rows);
        else if (m.e === 'status') onToolStatus({ id: props.id, st: m.st, at: m.at, until: m.until, pool: m.pool });
        else if (m.e === 'exit') { ended.value = true; tools.running = tools.running.filter(x => x !== props.id); w.close(); }
        else term.write(m.d);
      };
      w.onclose = () => { if (ws === w) ws = null; };
    }
    async function restart() {
      await api.toolPost('pty/kill', { id: props.id }, tools.key).catch(() => {});
      if (term) term.reset();
      connect();
    }

    // ── Sprechen ──────────────────────────────────────────────────────────────────────────────────────────────
    function say(text, kind = '', ms = 6000) {
      clearTimeout(noteTimer); note.value = text; noteKind.value = kind;
      if (ms) noteTimer = setTimeout(() => { note.value = ''; noteKind.value = ''; }, ms);
    }
    // the input is empty when left of the cursor stands only the prompt (> $ # % ❯ :) or nothing;
    // what is right of it is often a grey suggestion and does not count
    function inputEmpty() {
      const b = term.buffer.active, l = b.getLine(b.baseY + b.cursorY);
      if (!l) return true;
      const left = l.translateToString(false, 0, b.cursorX).replace(/[\u2502\u2503]/g, '').trimEnd();
      return !left || /[>$#%❯›»:]$/.test(left);
    }
    const errText = reason => {
      const code = String(reason).split(':')[1] || 'other', k = 'vo.err.' + code, s = t(k);
      return s === k ? t('vo.err.other', { code }) : s;
    };
    async function startTalk() {
      if (!voiceStore.ready) await loadVoice();
      if (!canHear()) { say(t('ksp.nomic'), 'err', 0); return; }
      if (dict || !alive) return;
      tools.talking = props.id; talk.value = 'listen'; said.value = ''; saying.value = ''; toss = false;
      clearTimeout(noteTimer); note.value = '';
      // the browser's recognition sends the sound away: said once, like in the chat
      const via = (voiceStore.settings.hear || {}).via;
      try { if ((!via || via === 'browser') && !localStorage.getItem('trinity-mic-ok')) { localStorage.setItem('trinity-mic-ok', '1'); privacy.value = true; } } catch { /* said again next time */ }
      dict = hearing({
        once: false,
        onText: (interim, final) => { said.value += final; saying.value = interim; },
        onEnd: reason => {
          dict = null; talk.value = ''; privacy.value = false;
          if (tools.talking === props.id) tools.talking = '';
          const failed = String(reason).startsWith('error');
          const text = (said.value + ' ' + (failed || saying.value === '…' ? '' : saying.value)).replace(/\s+/g, ' ').trim();
          said.value = ''; saying.value = '';
          if (toss || !alive) return;
          if (failed) { say(errText(reason), 'err', 0); return; }
          if (!text) { say(t('ksp.none')); return; }
          deliver(text);
        },
      });
    }
    function sendTalk() { if (dict && talk.value === 'listen') { talk.value = 'finish'; dict.stop(); } }
    function tossTalk() { if (dict) { toss = true; dict.stop(); } talk.value = ''; if (tools.talking === props.id) tools.talking = ''; say(t('ksp.tossed'), '', 2500); }
    // one paste (xterm wraps it for programs that know bracketed paste: line breaks do not send early), then Enter
    function deliver(text) {
      if (!term) return;
      const st = tools.status[props.id], busy = st === 'work' || st === 'limit';
      term.paste(term.modes && term.modes.bracketedPasteMode ? text : text.replace(/\s*\n\s*/g, ' '));
      if (busy) { say(t('ksp.busy', { name: labelOf(props.id) }), 'busy', 8000); return; }
      if (tools.talk.send === 'send') setTimeout(() => { if (alive) { queue += '\r'; flush(); } }, 150);
    }
    function onKey(e) {
      const tk = tools.talk || {};
      if (!tk.on) return true;
      if (talk.value && e.key === 'Escape') { if (e.type === 'keydown') tossTalk(); e.preventDefault(); return false; }
      if (e.key !== tk.key || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return true;
      if (talk.value) { if (e.type === 'keydown' && !e.repeat) sendTalk(); e.preventDefault(); return false; }
      if (!inputEmpty()) return true;                  // something typed: the key belongs to the console (Tab completes)
      if (e.type === 'keydown' && !e.repeat) startTalk();
      e.preventDefault(); return false;
    }
    // another console starts recording: this one lets go (one microphone)
    watch(() => tools.talking, id => { if (dict && id !== props.id) { toss = true; dict.stop(); } });

    onMounted(async () => {
      let X;
      try { X = await xterm(); } catch { err.value = t('tl.err.vendor'); return; }
      if (!alive) return;
      // lineHeight 1: the mono font brings its own spacing; more opens gaps in box-drawing lines and block letters
      // (the frame around Claude Code's input, its logo) and costs a quarter of the rows
      term = new X.Terminal({ fontFamily: css('--font-mono') || 'monospace', fontSize: 13 * view.zoom, lineHeight: 1, cursorBlink: true, scrollback: 5000, theme: theme(), allowProposedApi: false });
      fit = new X.FitAddon();
      term.loadAddon(fit);
      term.open(el.value);
      term.onData(d => { queue += d; flush(); });
      term.attachCustomKeyEventHandler(onKey);
      provide(props.id, () => ({ text: screen() }));
      await nextTick(); size();
      if (document.fonts) document.fonts.ready.then(() => { if (alive && term) { term.options.fontFamily = css('--font-mono') || 'monospace'; size(); } });
      ro = new ResizeObserver(() => size());
      ro.observe(el.value);
      connect();
    });
    // the look changes (light/dark): the console follows
    // (only when a colour really changed: other parts of the page touch the root's style often)
    let themeWas = '';
    const mo = new MutationObserver(() => {
      if (!term) return;
      const th = theme(), key = JSON.stringify(th);
      if (key !== themeWas) { themeWas = key; term.options.theme = th; }
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme', 'data-mode'] });
    // the console undoes the big-screen zoom (app.css → .tl-xterm), so its font grows instead
    watch(() => view.zoom, z => { if (term) { term.options.fontSize = 13 * z; size(); } });
    watch(() => props.visible, v => { if (v) nextTick(() => { size(); if (term) term.focus(); }); });

    onBeforeUnmount(() => {
      alive = false; clearTimeout(timer); clearTimeout(noteTimer); mo.disconnect(); provide(props.id, null);
      if (dict) { toss = true; dict.stop(); }
      if (tools.talking === props.id) tools.talking = '';
      if (ro) ro.disconnect();
      if (ws) ws.close();
      if (term) term.dispose();
    });
    const toVoice = () => openSettings('ai');
    return { t, el, err, ended, restart, focus: () => term && term.focus(), tools, talk, said, saying, note, noteKind, privacy, sendTalk, toVoice };
  },
  template: `
  <div class="tl-term">
    <div ref="el" class="tl-xterm" @click="focus"></div>
    <div v-if="talk || note" class="tl-talk" :class="'is-' + (talk || noteKind || 'note')" role="status" aria-live="polite">
      <button class="aic-icon" :class="{ on: talk === 'listen' }" type="button" :disabled="!talk || talk === 'finish'"
        :title="talk ? t('ksp.send', { key: tools.talk.key }) : t('ksp.mic')" :aria-label="talk ? t('ksp.send', { key: tools.talk.key }) : t('ksp.mic')" @click="sendTalk(); focus()">
        <Icon name="mic" />
      </button>
      <span v-if="talk" class="tl-talk-txt">{{ said }}<span class="tl-talk-int">{{ saying || (talk === 'finish' ? '…' : (said ? '' : t('ksp.listen'))) }}</span><small v-if="privacy" class="tl-talk-priv">{{ t('aic.mic.privacy') }}</small></span>
      <span v-else class="tl-talk-say">{{ note }}</span>
      <span v-if="talk" class="tl-talk-keys"><span><kbd>{{ tools.talk.key }}</kbd> {{ t('ksp.k.send') }}</span><span><kbd>Esc</kbd> {{ t('ksp.k.toss') }}</span></span>
      <button v-else-if="noteKind === 'err'" class="link" type="button" @click="toVoice">{{ t('ksp.err.set') }}</button>
    </div>
    <div v-if="err || ended" class="tl-term-msg" role="status">
      <span>{{ err || t('tl.ended') }}</span>
      <button class="btn" type="button" @click="restart">{{ t('tl.restart') }}</button>
    </div>
  </div>`,
};
