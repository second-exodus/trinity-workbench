import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app, openSettings, show, startCoach } from '../core/store.js';
import { api } from '../core/api.js';
import { stage, reopenStage, showImage, showFile, openStage } from '../core/stage.js';
import { sketchSvg } from '../core/sketch.js';
import { roughSvg, ROUGH, HAND, sketchy, loadLook, look } from '../core/rough-paint.js';
import { mdToHtml } from '../core/tasks.js';
import { postToProject } from '../core/chat.js';
import { chat, loadChat, openWorkflowDraft, pick, newChat, openChat, openRun, removeChat, send, stop, connOf, modelsOf, chatModelsOf, moreModelsOf, addChatModel, answerAsk, saveChat, setMini, addCommandAnswer, replaceCard, accessTag } from '../core/chat.js';
import { cmds, loadCommands, menuFor, commandOf, runCommand, byShortcut } from '../core/commands.js';
import { control as fokusControl } from '../core/focus.js';
import { tasks as taskStore, openTask, loadTasks, treeOf } from '../core/tasks.js';
import CommandCard from './CommandCard.js';
import CommandsModal from './CommandsModal.js';
import { chatFace } from '../core/chatface.js';
import { faceStore, loadFace } from '../core/face.js';
import WorkRoll from './WorkRoll.js';
import AiAsk from './AiAsk.js';
import DrawBoard from './DrawBoard.js';
import AiChatLimit from './AiChatLimit.js';
import { canSpeak, stopSpeaking } from '../core/voice.js';
import { voiceStore, loadVoice, hearing, speaking, realtime, isRealtime, canHear } from '../core/voice-cloud.js';
import { startVoiceSetup } from '../core/setup3.js';
import ToolsList from './ToolsList.js';
import { cards, loadCards, cardify } from '../core/cards.js';
import { room, setThin, setFull, enter as enterRoom, leave as leaveRoom } from '../core/room.js';
import { openAs } from '../core/windows.js';
import ToolDock from './ToolDock.js';
import MicButton from './MicButton.js';
import LivePreview from './LivePreview.js';
import { preview, pagesOf, blocksOf, showPage, showApp, canvasAsk } from '../core/preview.js';
import { play } from '../core/sounds.js';
import { Icon, iconMarkup } from './Icon.js';
import { activeIcons } from '../core/design-parts.js';
import ConfirmRow from './ConfirmRow.js';
import ChatRunPane from './ChatRunPane.js';
import { useRunIndex, useNeeds, arText, arRequest } from '../core/agent-runs.js';
import { tools, toolOf, labelOf, shellTarget, typeIn, saveView, loadTools } from '../core/tools.js';
import { platform } from '../core/platform.js';

/**
 * The KI chat in Claude's style (package K2; design entwicklung/design/settings-plugins.html, Bildschirm 4).
 *   page     (Home › KI) the chats on the left by day, a calm column in the middle
 *   overlay  (Strg+K, everywhere) the same column over the app; „Als Seite öffnen“ goes to the page
 * The question in a grey bubble on the right, the answer without one; below, the big input with the
 * connection and model in one picker (grouped like Copilot's, usage per model). Behind it Trinity's face
 * (package K3, core/chatface.js): big above the greeting at the bottom, later next to the latest message;
 * while she works, the Trinity logo rolls where the answer will be (components/WorkRoll.js). Switched off in
 * Einstellungen › Trinity, the chat stays plain.
 * Speaking (core/voice.js): the microphone dictates into the input; the voice mode listens, sends after a
 * pause, reads the answer aloud (Trinity's mouth along) and listens again.
 * Werkzeuge (core/tools.js): on the page the list sits under the chats and the open tools in a dock below the
 * conversation; she stays the main thing. „liest mit“ at the input sends the open tool along; a command in her
 * answer can be put into the open console with a click (never run without the person's Enter).
 */
const MARK = '<svg viewBox="46 27 164 164" aria-hidden="true"><polygon class="left" points="128,44 53,173.9 87.64,153.9 128,84"/><polygon class="base" points="53,173.9 203,173.9 168.36,153.9 87.64,153.9"/><polygon class="right" points="203,173.9 128,44 128,84 168.36,153.9"/></svg>';

export default {
  components: { WorkRoll, AiAsk, DrawBoard, ToolsList, ToolDock, AiChatLimit, MicButton, ConfirmRow, Icon, CommandCard, CommandsModal, ChatRunPane, LivePreview },
  // in the chat window (ChatWindow.js): canvas() and region() give her canvas over the page and the window,
  // mini says the window is small (she stands in the middle, miniSize() px), relayout() lets her fly as a cloud
  props: { overlay: { type: Boolean, default: false }, mini: { type: Boolean, default: false },
    canvas: { type: Function, default: null }, region: { type: Function, default: null }, miniSize: { type: Function, default: null } },
  setup(props) {
    const text = ref('');
    const workflowDraft = computed(() => !chat.place && chat.workflowDrafts.find(d => d.cur === chat.cur));
    watch(() => chat.cur, (_, old) => {
      if (workflowDraft.value || chat.workflowDrafts.some(d => d.cur === old)) {
        text.value = workflowDraft.value?.prompt || '';
        nextTick(() => { if (input.value) grow({ target: input.value }); });
      }
    }, { flush: 'sync', immediate: true });
    watch(text, value => { if (workflowDraft.value) workflowDraft.value.prompt = value; }, { flush: 'sync' });
    const menu = ref(false);
    const adding = ref(false), addQ = ref('');   // „+ Modell“: the other models open, and the search
    const plus = ref(false), files = ref(null), drag = ref(false);
    const pending = ref([]);   // files for the next question: { name, size, type, file, status: up | ok | err, url }
    const sure = ref('');
    // a phone: the chats and the tools slide in from the left (app.css, 760px); choosing one closes them again
    const sideOpen = ref(false);
    watch(() => [chat.cur && chat.cur.id, tools.active, tools.shown], () => { sideOpen.value = false; });
    const scroller = ref(null);
    const input = ref(null);
    const bg = ref(null), colEl = ref(null), greetEl = ref(null), voicePanel = ref(null), mainEl = ref(null);
    let cf = null;

    onMounted(async () => {
      if (!faceStore.ready) loadFace();
      if (!chat.ready) { try { await loadChat(); } catch { /* the page says so below */ } }
      if (!voiceStore.ready) loadVoice();
      focus();
      document.addEventListener('click', outside);
      await nextTick();
      const cv = (props.canvas && props.canvas()) || bg.value;
      if (cv) cf = chatFace({ canvas: cv, scroller: scroller.value, column: colEl.value, greet: greetEl.value, input: input.value, voicePanel: () => voicePanel.value,
        region: props.region ? () => mainEl.value : null, mini: () => props.mini, miniSize: props.miniSize });   // she belongs to the conversation, not the list beside it
      if (cf && cf.rest && dockMax.value) cf.rest(true);
    });
    onBeforeUnmount(() => { document.removeEventListener('click', outside); if (cf) cf.destroy(); cf = null; if (ro) ro.disconnect(); });

    // ── Werkzeuge: she makes room for the dock and glances at it; commands in her answers go into the console ──
    let ro = null;
    onMounted(() => { if (props.overlay || props.mini || !mainEl.value) return; ro = new ResizeObserver(() => cf && cf.layout(true)); ro.observe(mainEl.value); });
    // the room on the Trinity page: chats folded (thin), Vollbild (core/room.js)
    // (the big chat window starts small and grows: the room follows the props, not only the first mount)
    // only the instance that entered leaves (a mini chat elsewhere must not switch the page's room off)
    let entered = false;
    watch(() => !props.overlay && !props.mini, on => { if (on && !entered) { entered = true; enterRoom(); } else if (!on && entered) { entered = false; leaveRoom(); } }, { immediate: true });
    onBeforeUnmount(() => { if (entered) { entered = false; leaveRoom(); } });
    const docked = computed(() => !props.overlay && !props.mini);
    const dockMax = computed(() => docked.value && tools.shown && tools.max && (tools.open.length > 0 || tools.view === 'board'));
    // the dock fills the chat area: her face is covered, so it rests (a WebGL face drawing unseen slows everything)
    watch(dockMax, on => { if (cf && cf.rest) cf.rest(on); });
    watch(() => tools.shown && tools.active, on => { if (on && docked.value) nextTick(() => cf && cf.glance && cf.glance(document.querySelector('.tl-dock'))); });
    const readTool = computed(() => docked.value && tools.shown && toolOf(tools.active));
    function toggleRead() { tools.read = !tools.read; saveView(); }
    const shellName = computed(() => { const id = docked.value && shellTarget(); return id ? labelOf(id) : ''; });
    // ── under code blocks and media in her answers: copy, download, save to a path, insert into a console ──
    // small icon buttons in the top corner of a code block or a picture (shown on hover; always on touch)
    function actBtn(act, label) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'md-tool'; b.dataset.act = act;
      b.innerHTML = iconMarkup(act); b.title = label; b.setAttribute('aria-label', label);
      return b;
    }
    // every kind of content sits in the same card: a head with its kind and name, the buttons on the right,
    // the content below (a file has only the head). Decorated once per element, again after a new answer.
    const nameOf = s => decodeURIComponent(String(s || '').split(/[?#]/)[0].split('/').filter(Boolean).pop() || '');
    function card(el, kind, name, acts) {
      if (el.closest('.mdc')) return;
      const c = document.createElement('div'); c.className = 'mdc mdc-' + kind;
      const head = document.createElement('div'); head.className = 'mdc-head';
      head.innerHTML = `<span class="mdc-ic">${iconMarkup(kind)}</span><b></b><span class="mdc-name"></span><span class="aic-sp"></span>`;
      head.querySelector('b').textContent = t('aic.k.' + kind);
      head.querySelector('.mdc-name').textContent = name || '';
      const bar = document.createElement('span'); bar.className = 'md-tools';
      acts.forEach(([a, l]) => bar.append(actBtn(a, l)));
      head.append(bar);
      const body = document.createElement('div'); body.className = 'mdc-body';
      el.before(c); body.append(el); c.append(head, body);
    }
    const mediaActs = () => [['download', t('aic.download')], ['save', t('aic.saveas')], ['link', t('aic.copylink')]];
    function decorate() {
      const col = colEl.value;
      if (!col) return;
      // a card (Karten im Chat, core/cards.js): her code block ```karte <name> becomes the card; its text stays inside
      for (const pre of col.querySelectorAll('.aic-md pre.md-code[data-card]')) cardify(pre, { onReply: v => { text.value = v; nextTick(() => { if (input.value) input.value.focus(); }); } });
      // a page she wrote (```html, core/preview.js): a card that opens it in the preview beside the chat, as in Claude
      const pages = pagesOf(chat.cur.messages);
      for (const pre of col.querySelectorAll('.aic-md pre.md-code[data-lang="html"], .aic-md pre.md-code[data-lang="htm"]')) {
        const text = pre.textContent;
        const p = pages.find(x => x.versions.some(v => v.html === text));
        if (!p) continue;
        const ver = p.versions.findIndex(v => v.html === text);
        const c = document.createElement('button');
        c.type = 'button'; c.className = 'pv-card'; c.dataset.page = p.name; c.dataset.ver = String(ver);
        c.innerHTML = `<span class="pv-card-ic">${iconMarkup('code')}</span><span><b></b><small></small></span><span class="pv-card-go"></span>`;
        c.querySelector('b').textContent = p.name;
        c.querySelector('small').textContent = t('pv.card', { n: ver + 1 });
        c.querySelector('.pv-card-go').textContent = t('pv.open');
        pre.replaceWith(c);
      }
      for (const pre of col.querySelectorAll('.aic-md pre.md-code:not([data-card])')) {
        const acts = [['copy', t('aic.copy')], ['save', t('aic.saveas')]];
        if (shellName.value) acts.push(['ins', t('tl.ins', { name: shellName.value }) + ' – ' + t('tl.ins.title')]);
        if (!pre.closest('.mdc')) card(pre, 'code', pre.dataset.lang || '', acts);
        else { const bar = pre.closest('.mdc').querySelector('.md-tools'); bar.replaceChildren(...acts.map(([a, l]) => actBtn(a, l))); }   // a console opened or closed since
      }
      for (const m of col.querySelectorAll('.aic-md img.md-media')) card(m, 'image', m.getAttribute('alt') || nameOf(m.getAttribute('src')), mediaActs());
      for (const m of col.querySelectorAll('.aic-md video.md-video')) card(m, 'video', m.getAttribute('title') || nameOf(m.getAttribute('src')), mediaActs());
      for (const m of col.querySelectorAll('.aic-md .md-audio')) card(m, 'audio', (m.querySelector('small') || {}).textContent || '', mediaActs());
      for (const m of col.querySelectorAll('.aic-md a.md-file')) card(m, 'file', ((m.querySelector('span') || m).textContent || '').trim(), mediaActs());
      for (const m of col.querySelectorAll('.aic-md a.md-linkcard')) card(m, 'link', ((m.querySelector('b') || {}).textContent || '') + ((m.querySelector('span') || {}).textContent || ''), [['open', t('aic.open')], ['link', t('aic.copylink')]]);
    }
    loadCards();
    let answerAt = '';
    watch(() => (chat.busy ? (chat.cur.messages[chat.cur.messages.length - 1] || {}).content : null), txt => {
      if (txt == null) {
        // her answer is done: the last page in it opens beside the big chat (as in Claude), the view back to the page
        const m = chat.cur.messages[chat.cur.messages.length - 1];
        const done = m && m.role === 'assistant' && m.at !== answerAt ? blocksOf(m.content).filter(b => b.done).pop() : null;
        if (m) answerAt = m.at;
        const was = preview.live ? preview.live.name : '';
        preview.live = null;
        if (!preview.picked) preview.view = 'preview';
        if (done && !props.overlay && !props.mini) showPage(done.name);
        else if (was && preview.open && preview.mode !== 'app') showPage(was);
        return;
      }
      const bs = blocksOf(txt), last = bs[bs.length - 1];
      if (!last || last.done) { if (preview.live) preview.live = null; return; }
      if (!preview.live || preview.live.name !== last.name) {
        preview.live = { name: last.name, html: last.html };
        if (!props.overlay && !props.mini) { preview.open = true; if (preview.mode !== 'canvas') preview.mode = 'pages'; preview.name = last.name; preview.ver = -1; if (!preview.picked) preview.view = 'code'; }
      } else preview.live.html = last.html;
    });
    watch(() => [shellName.value, chat.busy, chat.cur.id, chat.cur.messages.length, cards.rev], () => { if (!chat.busy) nextTick(decorate); }, { immediate: true });
    watch(activeIcons, () => {
      for (const svg of colEl.value?.querySelectorAll('svg[data-icon]') || []) svg.outerHTML = iconMarkup(svg.dataset.icon);
    });
    // what an element of her answer is: text (a code block), a file of the project, or an address
    function sourceOf(el) {
      if (el.matches('pre')) {
        const ext = { powershell: 'ps1', pwsh: 'ps1', ps1: 'ps1', bash: 'sh', sh: 'sh', shell: 'sh', javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', json: 'json', yaml: 'yml', yml: 'yml', html: 'html', css: 'css', markdown: 'md', md: 'md', sql: 'sql', csharp: 'cs', cs: 'cs' }[(el.dataset.lang || '').toLowerCase()] || 'txt';
        return { text: el.textContent, name: 'code.' + ext };
      }
      const media = el.matches('.md-audio') ? el.querySelector('audio') : el;
      const raw = media.getAttribute('src') || media.getAttribute('href') || '';
      const q = /^\/api\/assets\/file\?path=(.*)$/.exec(raw);
      const file = q ? decodeURIComponent(q[1]) : '';
      const name = decodeURIComponent((file || raw).split(/[?#]/)[0].split('/').pop() || 'datei');
      return file ? { file, name, href: raw } : { url: new URL(raw, location.href).href, name, href: raw };
    }
    // a tick for a moment (the button keeps its icon and name otherwise)
    const flash = (b, text) => { const title = b.title; b.innerHTML = iconMarkup('check'); b.title = text; b.classList.add('done'); setTimeout(() => { b.innerHTML = iconMarkup(b.dataset.act); b.title = title; b.classList.remove('done'); }, 1400); };
    async function copyText(text, b) {
      try { await navigator.clipboard.writeText(text); if (b) flash(b, t('aic.copied')); return true; }
      catch { if (b) flash(b, t('aic.copy.no')); return false; }
    }
    function download(src) {
      const a = document.createElement('a');
      if (src.text !== undefined) a.href = URL.createObjectURL(new Blob([src.text], { type: 'text/plain' }));
      else if (src.file) a.href = src.href;
      else { saveBox.value = { ...src, path: '~/Downloads/' + src.name, msg: '', bad: false, exists: false, now: true }; return doSave(); }   // another site: fetched by the server
      a.download = src.name; document.body.append(a); a.click(); a.remove();
      if (src.text !== undefined) setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    // "Speichern unter …": a small field for the path, prefilled with the last folder used
    const SAVE_DIR = 'trinity-save-dir';
    const saveBox = ref(null);
    const lastDir = () => { try { return localStorage.getItem(SAVE_DIR) || 'trinity-memory/assets'; } catch { return 'trinity-memory/assets'; } };
    function askSave(src) { saveBox.value = { ...src, path: lastDir().replace(/\/+$/, '') + '/' + src.name, msg: '', bad: false, exists: false }; nextTick(() => { const i = document.getElementById('aic-save-path'); if (i) { i.focus(); i.select(); } }); }
    async function doSave(overwrite = false) {
      const s = saveBox.value; if (!s) return;
      if (!tools.key) await loadTools();
      const r = await api.toolPost('save-as', { path: s.path, text: s.text, file: s.file, url: s.url, overwrite }, tools.key).catch(() => ({ ok: false, error: 'net' }));
      if (r.ok) {
        try { const dir = s.path.replace(/[\\/][^\\/]*$/, ''); if (dir && !s.now) localStorage.setItem(SAVE_DIR, dir); } catch { /* not kept */ }
        const id = Date.now();
        saveBox.value = { ...s, msg: t('aic.save.done', { path: r.rel || r.path }), bad: false, exists: false, done: id };
        setTimeout(() => { if (saveBox.value && saveBox.value.done === id) saveBox.value = null; }, 3500);   // only this one, not a box opened since
      } else saveBox.value = { ...s, exists: r.error === 'exists', bad: true, msg: t('aic.save.err.' + (r.error || 'other')) };
    }
    // ── her sketches in an answer (core/chat.js addSketch): a card with a small picture; a click shows it large on her
    // stage, from there „Weiterzeichnen“ ──
    const pics = new WeakMap();
    // the card in the board's stroke (core/rough-paint.js)
    loadLook();
    // one picture per sketch and stroke: switching the stroke (Einstellungen › Trinity › Zeichenbrett) redraws the cards
    const skPic = s => {
      const mode = look.stroke, had = pics.get(s);
      if (had && had.mode === mode) return had;
      const pic = { ...sketchSvg(s.shapes || [], { rough: (x, c) => (ROUGH.includes(x.t) ? roughSvg(x, c) : ''), hand: sketchy() ? HAND : 0 }), mode };
      pics.set(s, pic); return pic;
    };
    // a card with her explanation (DrawBoard Erklären) opens on the board, finished, to play it again
    const openSketch = s => (s.lesson && Array.isArray(s.lesson.steps) && s.lesson.steps.length)
      ? (drawing.value = { sketch: { kind: 'trinity-sketch', version: 1, shapes: s.shapes, relations: s.relations || [], board: true, lesson: s.lesson, n: Date.now() }, index: -1 })
      : openStage({ title: s.title || t('aic.sketch'), items: [{ kind: 'sketch', title: s.title || t('aic.sketch'), shapes: s.shapes, relations: s.relations || [] }] });
    async function onColClick(e) {
      // a page she wrote: in the preview beside the big chat; from the small window or over the app, the big chat opens
      const lvc = e.target.closest && e.target.closest('.pv-card');
      if (lvc) {
        showPage(lvc.dataset.page, Number(lvc.dataset.ver));
        if (props.overlay || props.mini) { chat.overlay = false; app.homeTab = 'ai'; show('home'); }
        return;
      }
      // a picture in her answer opens large on her stage
      const pic = e.target.closest && e.target.closest('img[data-stage]');
      if (pic) { showImage(pic.getAttribute('src'), pic.getAttribute('alt') || ''); return; }
      // a file she sent: large on her stage (Markdown as a page, text, PDF; from there into the editor). Ctrl+click: a tab
      const file = e.target.closest && e.target.closest('a.md-file[data-path]');
      if (file && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        showFile(file.dataset.path, file.getAttribute('href'), (file.querySelector('span') || file).textContent.trim());
        return;
      }
      const b = e.target.closest && e.target.closest('.md-tools button');
      if (!b) return;
      const el = b.closest('.mdc').querySelector('.mdc-body').firstElementChild;
      if (!el) return;
      const src = sourceOf(el), act = b.dataset.act;
      if (act === 'ins') await typeIn(el.textContent);
      else if (act === 'copy') copyText(src.text, b);
      else if (act === 'link') copyText(src.url || new URL(src.href, location.href).href, b);
      else if (act === 'download') download(src);
      else if (act === 'save') askSave(src);
      else if (act === 'open') window.open(src.url || src.href, '_blank', 'noopener');
    }
    // the whole answer
    const copiedAnswers = reactive({});
    async function copyAnswer(m) {
      const feedback = { ok: await copyText(m.content) };
      copiedAnswers[m.at] = feedback;
      const current = copiedAnswers[m.at];
      setTimeout(() => { if (copiedAnswers[m.at] === current) delete copiedAnswers[m.at]; }, 1400);
    }
    // T5: in a project's chat with Trinity an answer goes into the project's chat (F1); the button says when it is there
    const posted = ref({});
    async function postAnswer(m) { const r = await postToProject(m); posted.value = { ...posted.value, [m.at]: r.ok ? 'ok' : 'err' }; }
    function saveAnswer(m) { askSave({ text: m.content, name: 'antwort-' + new Date().toISOString().slice(0, 10) + '.md' }); }
    function outside(e) {
      if (menu.value && !e.target.closest('.aic-pick')) { menu.value = false; adding.value = false; }
      if (plus.value && !e.target.closest('.aic-plus')) plus.value = false;
    }
    function focus() { nextTick(() => input.value && input.value.focus()); }

    const cur = computed(() => chat.cur);
    // after the first setup she greets and asks about the tour (TrinityAwake), until a message is written
    const tourOffer = computed(() => app.tourOffer && !chat.cur.messages.length);
    const conn = computed(() => connOf(chat.cur.conn));
    const modelName = computed(() => {
      const m = modelsOf(conn.value).find(x => x.id === chat.cur.model);   // also a model not in the chat's list (an old chat)
      return m ? m.name : (chat.cur.model || t('aic.model.auto'));
    });
    // how a connection pays, after its name: „Claude (Abo)“, „Anthropic (API)“ (core/chat.js accessTag)
    const connName = c => (c ? c.name + accessTag(c) : '');
    const pickLabel = computed(() => conn.value ? connName(conn.value) + ' · ' + modelName.value : t('aic.noConn'));
    // the models in the chat, simply one below the other (the connection small beside each); a connection that
    // cannot answer right now shows its models greyed out with the reason
    const usableConn = c => c.state && !['missing', 'error'].includes(c.state.status);
    const picks = computed(() => chat.conns.flatMap(c => {
      const ok = usableConn(c), why = ok ? '' : t('ai.state.' + c.state.status);
      const ms = chatModelsOf(c);
      return (ms.length ? ms : [{ id: c.model || '', name: c.model || t('aic.model.auto') }]).map(m => ({ c, m, ok, why, key: c.id + '/' + m.id }));
    }));
    const more = computed(() => chat.conns.filter(usableConn).flatMap(c => moreModelsOf(c).map(m => ({ c, m, key: c.id + '/' + m.id }))));
    function choose(c, m) { pick(c.id, m); menu.value = false; adding.value = false; focus(); }
    function openAdd() {
      adding.value = !adding.value; addQ.value = '';
      nextTick(() => { const f = document.querySelector('.aic-adder .inp'); if (f) { f.focus(); f.scrollIntoView({ block: 'nearest' }); } });
    }
    const addList = computed(() => { const q = addQ.value.trim().toLowerCase(); return q ? more.value.filter(x => (x.m.name + ' ' + x.m.id + ' ' + x.c.name).toLowerCase().includes(q)) : more.value; });
    async function addModel(x) {
      const r = await addChatModel(x.c, x.m.id);
      if (r.ok) { menu.value = false; adding.value = false; focus(); }
    }

    // T-QBSY: chats and agent runs in one list, by day (today, yesterday, earlier), the newest first; „Braucht dich“
    // above it. Runs only for the workbench's own chats (not in trinity-internal, chat.place).
    const runIndex = useRunIndex();
    const needs = useNeeds();
    const listFilter = ref('all');   // all · chats · runs
    const runsShown = computed(() => !chat.place);
    const runTime = r => r.updated || r.start || '';
    const days = computed(() => {
      const d0 = new Date(); d0.setHours(0, 0, 0, 0);
      const d1 = new Date(d0); d1.setDate(d1.getDate() - 1);
      const out = { today: [], yesterday: [], earlier: [] };
      const items = [];
      if (listFilter.value !== 'runs') for (const c of chat.list) items.push({ kind: 'chat', key: 'c:' + c.id, at: c.updated, c });
      if (runsShown.value && listFilter.value !== 'chats') for (const r of runIndex.rows) items.push({ kind: 'run', key: 'r:' + r.id + '/' + r.run, at: runTime(r), r });
      items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
      for (const it of items) { const d = new Date(it.at); (d >= d0 ? out.today : d >= d1 ? out.yesterday : out.earlier).push(it); }
      return Object.entries(out).filter(([, l]) => l.length);
    });
    const needRows = computed(() => runsShown.value ? needs.items : []);
    const runOn = r => !!chat.run && chat.run.id === r.id && chat.run.run === r.run;
    const runWho = r => r.kind === 'team' ? (r.title || r.team || r.id) : (r.agent || r.id);
    const runLine = r => [t(r.kind === 'team' ? 'aic.run.teamKind' : 'aic.run.kind'), arText('status.' + r.status), r.task || r.title].filter(Boolean).join(' · ');
    function needLabel(n) {
      if (n.kind === 'approval') return t('aic.need.approval', { what: n.what });
      if (n.kind === 'failed') return arText('status.' + n.status);
      if (n.kind === 'missed') return t('aic.need.missed', { n: n.n });
      if (n.kind === 'results') return arText(n.n === 1 ? 'res.openOne' : 'res.openMany', { n: n.n });
      return t('aic.need.playbook', { n: n.n });
    }
    // a need with a run opens it in the chat frame; missed runs open Brain › Agents › Läufe › Aufträge, proposed playbook
    // lines the agent's own page (its playbook)
    function openNeed(n) {
      if (n.run) { openRun(n.id, n.run); return; }
      if (n.kind === 'playbook') app.agentOpen = n.agent;
      else { app.agentsTab = 'runs'; app.agentRunsView = 'jobs'; }
      app.homeTab = 'agents'; show('home');
    }
    const showRunPane = computed(() => !!chat.run && !props.overlay && !props.mini);

    // T-QBSY: who works — Trinity (the chat as always) or an agent of the Brain, started as a run without a job here in
    // its own worktree (POST /api/agent-runs/adhoc); with an optional task of the board and where the result is shared
    const startPick = reactive({ who: '', task: '', share: '', agents: [], teams: [], stores: null, error: '', busy: false });
    const canStart = computed(() => !chat.place && !props.overlay && !props.mini);
    const openTasks = computed(() => {
      const list = taskStore.data?.tasks || [];
      let isDone = () => false;
      try { isDone = treeOf(list).isDone; } catch { /* no flows */ }
      return list.filter(x => x.id && !isDone(x)).slice(0, 60);
    });
    async function loadStartPick() {
      if (!canStart.value) return;
      try {
        const r = await api.agents();
        startPick.agents = (r.agents || []).map(a => a.name).filter(Boolean).sort();
        // agent teams (agents/workflows/<id>.md) with at least one role: „team:<id>“, run role after role without consoles
        startPick.teams = (r.workflows || []).filter(w => (w.nodes || []).length).map(w => ({ id: w.id, name: w.name || w.id }));
      } catch { startPick.agents = []; startPick.teams = []; }
      try { startPick.stores = await arRequest('/storages'); } catch { startPick.stores = null; }
      if (!taskStore.data) void loadTasks();
    }
    onMounted(loadStartPick);
    // „mit dem Team“ when the project's default storages include the internal's (Brain › Agents › Speicher)
    const teamDefault = computed(() => (startPick.stores?.default || []).some(id => (startPick.stores.storages || []).find(x => x.id === id)?.kind === 'internal'));
    const shareNow = computed(() => startPick.share || (teamDefault.value ? 'team' : 'here'));
    async function startAgent(prompt) {
      startPick.busy = true; startPick.error = '';
      try {
        const task = startPick.task ? openTasks.value.find(x => x.id === startPick.task) : null;
        const store = shareNow.value === 'team' ? ['projekt', 'team'] : ['projekt'];
        const taskRef = task ? task.id + ' ' + (task.title || '') : '';
        const team = startPick.who.startsWith('team:') ? startPick.who.slice(5) : '';
        const r = team
          ? await arRequest('/team', { body: { team, prompt, task: taskRef, store } })
          : await arRequest('/adhoc', { body: { agent: startPick.who, prompt, task: taskRef, store } });
        openRun(r.id, r.run);
        return true;
      } catch (e) { startPick.error = e.message; return false; }
      finally { startPick.busy = false; }
    }
    // ✕ opens the question in the row below it; only „Entfernen“ removes (a double click on ✕ removes nothing)
    function askRemove(id) { sure.value = sure.value === id ? '' : id; }
    function doRemove(id) { sure.value = ''; removeChat(id); }

    // ── files (C2): stored at once through the asset rules (way "chat"), sent with the next question ──
    const fmtSize = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    async function upload(item, data) {
      try { const res = await api.aiAttach({ name: item.name, data, chat: chat.cur.id || '' });
        if (res.ok) { item.file = res.file; item.type = res.type; item.status = 'ok'; } else item.status = 'err'; }
      catch { item.status = 'err'; }
    }
    function addFiles(list) {
      for (const f of [...(list || [])]) {
        const item = reactive({ name: f.name || 'datei', size: f.size, type: f.type || '', file: '', status: 'up', url: /^image\//.test(f.type) ? URL.createObjectURL(f) : '' });
        pending.value.push(item);
        const r = new FileReader();
        r.onload = () => upload(item, r.result);
        r.onerror = () => { item.status = 'err'; };
        r.readAsDataURL(f);
      }
      plus.value = false; focus();
    }

    // ── the drawing board (C3): the sketch as PNG goes with the question, its shapes as JSON lie beside it ──
    const drawing = ref(null);   // null, or { sketch, index }: what is being drawn (a pending sketch when edited again)
    // „Weiterzeichnen“ on her stage: her sketch opens here (one chat takes it, when several are open)
    stage.chats++;
    onBeforeUnmount(() => { stage.chats--; });
    watch(() => stage.draw, d => { if (d && stage.draw === d) { stage.draw = null; drawing.value = { sketch: d, index: -1 }; } });
    watch(() => stage.shut, () => { drawing.value = null; });   // Trinity closes the board (trinity_board close)
    function openDraw(i = -1) { plus.value = false; const p = pending.value[i]; drawing.value = { sketch: p ? p.sketch : null, index: i }; }
    /** A sketch from an earlier message: its shapes are read back, what is drawn then goes with the next question. */
    async function reopenSketch(a) {
      try { const j = await api.assetJson(a.sketch); if (j && j.kind === 'trinity-sketch') drawing.value = { sketch: j, index: -1 }; }
      catch { /* the shapes are gone: the picture stays */ }
    }
    function onSketch({ png, json }) {
      const { index } = drawing.value || {}; drawing.value = null;
      if (index >= 0) pending.value.splice(index, 1);
      const base = t('draw.file');
      const size = Math.round((png.length - png.indexOf(',') - 1) * 3 / 4);
      const item = reactive({ name: base + '.png', size, type: 'image/png', file: '', status: 'up', url: png, sketch: json });
      pending.value.push(item);
      upload(item, png);
      const text = JSON.stringify(json);
      const bytes = new TextEncoder().encode(text); let bin = ''; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      const data = 'data:application/json;base64,' + btoa(bin);
      // the shapes lie beside the PNG; the message remembers where, so the sketch can be opened again later
      api.aiAttach({ name: base + '.json', data, chat: chat.cur.id || '' }).then(r => { if (r.ok) item.sketchFile = r.file; }).catch(() => { /* the PNG is what counts */ });
      focus();
    }
    function dropFile(i) { const it = pending.value[i]; if (it && it.url) URL.revokeObjectURL(it.url); pending.value.splice(i, 1); }
    function pickFiles() { if (files.value) files.value.click(); }
    function onDrop(e) { drag.value = false; if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }
    function onPaste(e) { const fl = e.clipboardData && e.clipboardData.files; if (fl && fl.length) { e.preventDefault(); addFiles(fl); } }
    const uploading = computed(() => pending.value.some(p => p.status === 'up'));
    const thumb = a => '/api/assets/file?path=' + encodeURIComponent(a.file);
    const isImage = a => a.type === 'image' || /\.(png|jpe?g|gif|webp)$/i.test(a.file || '');

    // ── Befehle im Chat (core/commands.js; design chat-befehle.html): / opens the menu at the input, a command answers
    // with a card or hands its text to Trinity; Strg+/ opens „Alle Befehle“ ──
    const cmdSel = ref(0), cmdShut = ref(false), cmdBusy = ref(''), cmdErr = ref(''), ownForm = ref(null);
    // a command that did not go through: „fehler“ (core/sounds.js)
    watch(cmdErr, v => { if (v) play('fehler'); });
    const slashQ = computed(() => { const m = /^\/(\S*)$/.exec(text.value); return m ? m[1] : null; });
    const cmdMenu = computed(() => (slashQ.value === null || cmdShut.value ? [] : menuFor(slashQ.value)));
    // after the command and a space: what it takes
    const cmdHint = computed(() => { const x = /^\/\S+\s/.test(text.value) ? commandOf(text.value) : null; return x && x.c.args ? x.c : null; });
    watch(slashQ, () => { cmdSel.value = 0; cmdShut.value = false; });
    const cmdDesc = c => c.desc || t('cmd.b.' + c.name);
    // Brain › Prompts: picking one opens its gaps as a small form; the filled text goes into the input, sent by the person
    const fill = reactive({ c: null, values: {}, err: '', busy: false });
    function openFill(c) {
      cmds.modal = false; cmdErr.value = '';
      text.value = '/' + c.name;
      if (!(c.gaps || []).length) return putFilled(c, {});
      fill.values = Object.fromEntries(c.gaps.map(g => [g.name, g.default || '']));
      fill.err = ''; fill.c = c;
      nextTick(() => { const el = document.querySelector('.pmt-form input'); if (el) { el.focus(); el.select(); } });
    }
    function closeFill() { fill.c = null; text.value = ''; focus(); }
    async function putFilled(c, values) {
      fill.busy = true; fill.err = '';
      try {
        const r = await api.promptFill(c.name, values);
        if (!r.ok) { cmdErr.value = t('cmd.err.unknown', { name: c.name }); fill.c = null; return; }
        if (r.missing.length) { fill.err = t('pmt.fill.missing', { gaps: r.missing.join(', ') }); return; }
        fill.c = null; text.value = r.text;
        nextTick(() => { const el = input.value; if (el) { el.focus(); grow({ target: el }); el.setSelectionRange(el.value.length, el.value.length); } });
      } catch (e) { fill.err = e.message; } finally { fill.busy = false; }
    }
    function fillKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFill(); }
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); putFilled(fill.c, fill.values); }
    }
    function saveAsPrompt(m) { app.promptDraft = { body: m.content }; chat.overlay = false; app.homeTab = 'prompts'; show('home'); }
    function pickCmd(c, run = true) {
      if (c.group === 'prompts') return openFill(c);
      text.value = '/' + c.name + (c.args ? ' ' : '');
      cmds.modal = false;
      if (run && !c.args) return submit();
      nextTick(() => focus());
    }
    function cmdKey(e) {
      if (!cmdMenu.value.length) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = cmdMenu.value.length; cmdSel.value = (cmdSel.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; return true; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) { e.preventDefault(); pickCmd(cmdMenu.value[cmdSel.value], e.key === 'Enter'); return true; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cmdShut.value = true; return true; }
      return false;
    }
    async function doClient(c) {
      if (c.do === 'fokus') await fokusControl('start');
      else if (c.do === 'board') openDraw();
      else if (c.do === 'page') { chat.overlay = false; app.homeTab = 'page:' + c.id; show('home'); }
      else if (c.do === 'tool') { const { openTool } = await import('../core/tools.js'); if (openTool) openTool(c.id); }
    }
    async function doCommand(c, args) {
      cmdErr.value = ''; cmdBusy.value = 'run';
      try {
        const r = await runCommand('/' + c.name + (args ? ' ' + args : ''));
        if (!r.ok && r.error === 'gaps') { openFill(c); return; }   // a prompt with open gaps: ask for them, never guess
        if (!r.ok) { cmdErr.value = t('cmd.err.' + (r.error || 'unknown'), { name: r.name || c.name }); return; }
        if (r.ask) {
          if (!cur.value.conn) { cmdErr.value = t('cmd.err.noconn'); return; }
          await send(r.ask, [], { cmd: { name: c.name, args } });
          return;
        }
        if (r.client && !r.card) { await doClient(r.client); if (r.text) await addCommandAnswer({ name: c.name, args }, { ...r, card: { type: 'note', text: r.text } }); return; }
        await addCommandAnswer({ name: c.name, args }, r);
      } catch (e) { cmdErr.value = e.message; } finally { cmdBusy.value = ''; }
    }
    async function cardAgain(m, confirm = false) {
      cmdBusy.value = m.at;
      try {
        const r = await runCommand('/' + m.card.cmd + (m.card.args ? ' ' + m.card.args : ''), confirm);
        if (!r.ok) { cmdErr.value = t('cmd.err.' + (r.error || 'unknown'), { name: m.card.cmd }); return; }
        if (r.client) await doClient(r.client);
        await replaceCard(m, r.card || r.confirm ? r : { ...r, card: { type: 'note', text: r.text } });
      } finally { cmdBusy.value = ''; }
    }
    const cardNo = m => replaceCard(m, { text: '', card: { type: 'note', text: t('cmd.cancelled') } });
    function cardOpen(where, m) {
      chat.overlay = false;
      if (where === 'overview') { app.homeTab = 'overview'; show('home'); return; }
      if (where === 'tasks') {
        // the sprint the card showed is the filter of the board
        if (m && m.card && m.card.sprint) { taskStore.filter.iteration = m.card.sprint.id; }
        app.homeTab = 'tasks'; show('home'); return;
      }
      app.homeTab = 'tasks'; show('home'); openTask(where);
    }
    // Strg+/ (everywhere the chat is) and the shortcuts of commands
    function cmdKeys(e) {
      // the chat can be on the page and in its window at once: the first one takes the key
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key === '/') { e.preventDefault(); cmds.modal = !cmds.modal; return; }
      const c = byShortcut(e);
      if (c) { e.preventDefault(); if (c.args) { text.value = '/' + c.name + ' '; focus(); } else doCommand(c, ''); }
    }
    // the first chat on screen shows „Alle Befehle“ (the page and its window may both be there)
    const myId = Math.random().toString(36).slice(2);
    onMounted(() => { if (!cmds.ready) loadCommands(); if (!cmds.owner) cmds.owner = myId; document.addEventListener('keydown', cmdKeys); });
    onBeforeUnmount(() => { if (cmds.owner === myId) cmds.owner = ''; document.removeEventListener('keydown', cmdKeys); });

    // the canvas beside the chat (LiveCanvas) sends its instructions through this chat

    async function submit() {
      const q = text.value;
      const atts = pending.value.filter(p => p.status === 'ok').map(p => ({ file: p.file, name: p.name, type: p.type, size: p.size, ...(p.sketchFile ? { sketch: p.sketchFile } : {}) }));
      if ((!q.trim() && !atts.length) || chat.busy || uploading.value) return;
      // a command: it answers by itself (a card) or hands its text to Trinity
      const x = !atts.length ? commandOf(q) : null;
      if (x) { text.value = ''; await doCommand(x.c, x.args); focus(); return; }
      // an agent instead of Trinity: a run of its own (attachments stay for the chat)
      if (startPick.who && canStart.value) {
        if (!q.trim() || startPick.busy) return;
        if (await startAgent(q.trim())) text.value = '';
        return;
      }
      text.value = '';
      for (const p of pending.value) if (p.url) URL.revokeObjectURL(p.url);
      pending.value = [];
      // chosen on the canvas (the chip): the page and the element go along
      await send(canvasAsk.ref && canvasAsk.wrap && !props.overlay && !props.mini ? canvasAsk.wrap(q) : q, atts);
      focus();
    }
    function onKey(e) { if (cmdKey(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } }
    function grow(e) { const el = e.target; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 240) + 'px'; }

    // keep the newest words in view while the answer comes
    const last = computed(() => { const m = chat.cur.messages[chat.cur.messages.length - 1]; return m ? m.content.length + ':' + chat.cur.messages.length : ''; });
    watch(last, () => nextTick(() => { const s = scroller.value; if (s) s.scrollTop = s.scrollHeight; }));

    const html = m => mdToHtml(m.content, { chat: true });
    // „Erlauben / Ablehnen“: her questions in an answer — the card is AiAsk.js, the same in every chat
    const errText = m => { const code = String(m.error).split(':')[0]; const k = 'ai.err.' + code; const s = t(k); return (s === k ? t('ai.err.other', { code }) : s) + (m.error.includes(':') ? ' (' + m.error.slice(m.error.indexOf(':') + 1).trim() + ')' : ''); };
    const meta = m => [m.model, m.usage && m.usage.premiumRequests != null ? t('ai.try.premium', { n: m.usage.premiumRequests }) : ''].filter(Boolean).join(' · ');
    const isLast = i => i === chat.cur.messages.length - 1;
    const stateText = computed(() => t('aic.phase.' + chat.phase));
    // the face: its state, the answer being written (for the mouth), where it stands
    const faceOn = computed(() => faceStore.settings.on !== false);
    const live = computed(() => { const m = chat.cur.messages[chat.cur.messages.length - 1]; return chat.busy && m && m.role === 'assistant' ? m.content : ''; });
    const facePhase = computed(() => chat.busy ? chat.phase : text.value.trim() ? 'listen' : chat.phase === 'error' ? 'error' : 'idle');
    watch(facePhase, p => cf && !rt && cf.phase(p));   // in a realtime conversation the conversation sets her state
    watch(live, v => cf && !voiceOn.value && cf.text(v));   // in voice mode the mouth follows the read-aloud answer instead
    watch(() => chat.cur.messages.length + ':' + chat.busy + ':' + chat.cur.id, () => nextTick(() => cf && cf.layout()));
    watch(() => JSON.stringify(faceStore.settings), () => nextTick(() => cf && cf.set()));
    const greetText = computed(() => faceStore.name ? t('aic.hello.name', { name: faceStore.name }) : t('aic.hello'));
    // 1.65: the mini chat at a place of trinity-internal without a KI there (Server einrichten in the browser) says so,
    // as the page „Trinity“ does (PlatformTrinity.js); the page itself shows it above its chat
    const noPool = computed(() => props.mini && chat.ready && !!chat.place && !chat.place.pool && chat.cur.conn === 'team-topf');
    const noPoolText = computed(() => t(platform.me && platform.me.role === 'admin' ? 'ptr.nopool.admin' : 'ptr.nopool'));

    // ── speaking: dictation (C4) and voice mode (C6A) ──
    const micOk = computed(() => voiceStore.ready && canHear());
    const ttsOk = computed(() => (voiceStore.settings.speak || {}).via !== 'browser' || canSpeak());
    const voiceErr = ref('');
    const voiceErrText = (code, detail) => { const k = 'vo.err.' + code; const s = t(k); return (s === k ? t('vo.err.other', { code }) : s) + (detail ? ' (' + detail + ')' : ''); };
    const failText = reason => { const [, code, ...rest] = String(reason).split(':'); return voiceErrText(code || 'other', rest.join(':')); };
    const dictating = ref(false), voiceOn = ref(false), voiceState = ref('');   // voiceState: listen | wait | speak
    const micNote = ref(false);
    let dict = null, base = '';
    function privacyOnce() {
      try { if (localStorage.getItem('trinity-mic-ok')) return; localStorage.setItem('trinity-mic-ok', '1'); } catch { /* shown again next time */ }
      micNote.value = true;
    }
    function startDictation(once, onDone) {
      base = text.value ? text.value.replace(/\s*$/, ' ') : '';
      let finals = '';
      dict = hearing({ once,
        onText: (interim, final) => { finals += final; text.value = base + finals + interim; },
        onEnd: reason => { dict = null; dictating.value = false; text.value = (base + finals).trim(); if (onDone) onDone(reason); },
      });
    }
    function toggleDictate() {
      if (!micOk.value) return;
      if (dictating.value) { if (dict) dict.stop(); return; }
      privacyOnce(); dictating.value = true; startDictation(false);
      if (cf) cf.phase('listen');
    }
    // voice mode: listen → (pause) send → answer → read aloud → listen again
    function voiceListen() {
      if (!voiceOn.value || chat.busy) return;
      voiceState.value = 'listen'; dictating.value = true;
      if (cf) cf.phase('listen');
      startDictation(true, reason => {
        if (!voiceOn.value) return;
        if (text.value.trim()) { voiceState.value = 'wait'; submit(); }
        else if (!String(reason).startsWith('error')) voiceListen();          // nothing said: listen on
        else { voiceState.value = ''; voiceErr.value = failText(reason); }   // the microphone or the transcription failed
      });
    }
    // thinking on a connection of its own (Einstellungen › Trinity › Sprache): the chat switches for the
    // voice mode and back afterwards
    let before = null;
    function thinkOn() {
      const th = voiceStore.settings.think || {};
      if (!th.conn || !connOf(th.conn) || th.conn === chat.cur.conn && (!th.model || th.model === chat.cur.model)) return;
      before = { conn: chat.cur.conn, model: chat.cur.model };
      pick(th.conn, th.model || undefined);
    }
    function thinkOff() { if (before && !chat.busy) pick(before.conn, before.model); before = null; }
    function toggleVoice() {
      if (!micOk.value) return;
      voiceOn.value = !voiceOn.value;
      voiceErr.value = '';
      if (voiceOn.value) { privacyOnce(); if (dict) dict.stop(); if (isRealtime()) rtStart(); else { thinkOn(); voiceListen(); } }
      else { voiceState.value = ''; if (dict) dict.stop(); if (spk) { spk.stop(); spk = null; } stopSpeaking(); rtStop(); thinkOff(); if (cf) cf.hush(); }
    }
    // realtime (OpenAI): one model hears, thinks and speaks; what is said goes into the chat as it comes
    let rt = null, toSetup = false;
    function goSetup() { if (!toSetup) return; toSetup = false; if (voiceOn.value) toggleVoice(); startVoiceSetup(); }
    function rtStart() {
      const cur = chat.cur, mine = {};
      const msg = (id, role) => {
        if (!mine[id]) { cur.messages.push({ role, content: '', at: new Date().toISOString(), ...(role === 'assistant' ? { model: (voiceStore.settings.realtime || {}).model || '' } : {}) }); mine[id] = cur.messages[cur.messages.length - 1]; }
        return mine[id];
      };
      rt = realtime({
        history: cur.messages.filter(m => !m.error && m.content).map(m => ({ role: m.role, content: m.content })),
        onState: s => {
          // after her „ich öffne das Setup“: once she is quiet again
          if (toSetup && s === 'listen' && voiceState.value === 'speak') goSetup();
          voiceState.value = s;
          if (cf) { if (s === 'speak') cf.phase('speak'); else { cf.hush(); cf.phase(s === 'wait' || s === 'work' ? s : 'listen'); } }
        },
        onUser: (id, said, final) => { msg(id, 'user').content = said; text.value = final ? '' : said; },
        onAnswer: (id, said) => { msg(id, 'assistant').content = said; if (cf) cf.text(said); },
        onTurn: () => { cur.messages = cur.messages.filter(m => m.content || m.error); saveChat(cur); },
        onError: (code, detail) => { voiceErr.value = voiceErrText(code, detail); if (code !== 'realtime') { voiceState.value = ''; rt = null; } },
        // she starts the setup (voice-tools start_setup): she says so, then this voice stops and the setup's opens
        onTool: name => {
          if (name !== 'start_setup') return undefined;
          toSetup = true; setTimeout(goSetup, 8000);
          return { result: { ok: true } };
        },
      });
    }
    function rtStop() { if (rt) { rt.stop(); rt = null; chat.cur.messages = chat.cur.messages.filter(m => m.content || m.error); saveChat(); } }
    // voice mode: read the answer aloud sentence by sentence while it is still coming, then listen again
    let spk = null;
    const answerNow = () => { const m = chat.cur.messages[chat.cur.messages.length - 1]; return m && m.role === 'assistant' ? m.content : ''; };
    // what the voice view shows under her: the answer as it comes, or what went wrong
    const voiceAnswer = computed(() => { const m = chat.cur.messages[chat.cur.messages.length - 1]; return m && m.role === 'assistant' ? m : null; });
    const newSpeaker = () => speaking({ onSentence: (s, o) => cf && cf.say(s, o), onWord: ci => cf && cf.boundary(ci), onSentenceEnd: () => cf && cf.pause(), onIdle: () => { spk = null; if (cf) cf.hush(); voiceListen(); },
      onError: r => { voiceErr.value = voiceErrText(r.error || 'other', r.detail); } });
    watch(() => voiceOn.value && !rt && chat.busy && answerNow(), txt => {
      if (!txt || !ttsOk.value) return;
      if (!spk) { voiceState.value = 'speak'; voiceErr.value = ''; spk = newSpeaker(); }
      spk.feed(txt);
    });
    watch(() => chat.busy, (busy, was) => {
      if (busy || !was || !voiceOn.value || rt) return;
      const txt = answerNow();
      if (!txt || !ttsOk.value) { spk = null; voiceListen(); return; }
      if (!spk) { voiceState.value = 'speak'; spk = newSpeaker(); }
      spk.finish(txt);
    });
    onBeforeUnmount(() => { if (dict) dict.stop(); if (spk) spk.stop(); stopSpeaking(); rtStop(); thinkOff(); document.removeEventListener('keydown', escVoice); });
    // the voice view: Trinity alone; Esc or the button goes back to the chat
    watch(voiceOn, on => nextTick(() => cf && cf.voice(on)));
    function escVoice(e) { if (e.key === 'Escape' && voiceOn.value) { e.stopPropagation(); toggleVoice(); } }
    document.addEventListener('keydown', escVoice, true);

    function toPage() { chat.overlay = false; app.homeTab = 'ai'; show('home'); }
    function toMini() { setMini(true); }
    /** The chat window moves, grows or shrinks: she follows (opts: ball, hold, pull, instant). */
    function relayout(opts = {}) { if (cf) cf.layout(!!opts.instant, opts); }
    /** Her canvas moved with the window by (dx, dy) px: she trails behind it. */
    function shift(dx, dy) { if (cf) cf.shift(dx, dy); }
    function toSettings() { chat.overlay = false; openSettings('ai'); }

    const lvShown = computed(() => preview.open && !props.overlay && !props.mini && !document.documentElement.classList.contains('win-page'));
    function togglePreview() { if (preview.open) { preview.open = false; return; } const ps = pagesOf(chat.cur.messages); if (ps.length) showPage(ps[0].name); else showApp(); }
    return { preview, lvShown, canvasAsk, togglePreview, startPick, canStart, openTasks, shareNow, needRows, runOn, runWho, runLine, needLabel, openNeed, showRunPane, listFilter, runsShown, openRun, noPool, noPoolText, chatWindow: () => openAs({ kind: 'chat' }, t('win.kind.chat')), inWindow: document.documentElement.classList.contains('win-page'), room, setThin, setFull, stage, reopenStage, tools, labelOf, docked, dockMax, readTool, toggleRead, onColClick, t, chat, cur, conn, text, menu, adding, addQ, openAdd, addList, addModel, sure, scroller, input, pickLabel, picks, more, choose, days, askRemove, doRemove, submit, onKey, grow,
      openWorkflowDraft, workflowDraft, posted, postAnswer, html, skPic, openSketch, answerAsk, errText, meta, isLast, stateText, plus, files, drawing, openDraw, onSketch, reopenSketch, drag, pending, addFiles, dropFile, pickFiles, onDrop, onPaste, uploading, thumb, isImage, fmtSize, faceOn, greetText, tourOffer, startCoach, app, bg, colEl, greetEl, micOk, ttsOk, dictating, voiceOn, voiceState, micNote, toggleDictate, toggleVoice, voicePanel, voiceAnswer, voiceErr, toMini, relayout, shift, focus, mainEl, newChat, openChat, stop, toPage, toSettings, sideOpen, saveBox, connName, cmds, myId, cmdSel, cmdMenu, cmdHint, cmdDesc, cmdBusy, cmdErr, ownForm, pickCmd, fill, closeFill, putFilled, fillKey, saveAsPrompt, cardAgain, cardNo, cardOpen, doSave, copyAnswer, saveAnswer, copiedAnswers, MARK };
  },
  template: `
  <div class="aic" :class="{ 'aic-ov': overlay || mini, 'aic-mn': mini, 'aic-voice': voiceOn, 'side-open': sideOpen, 'side-thin': room.thin && !overlay && !mini, 'pv-on': lvShown, 'pv-big': lvShown && preview.big }" :style="lvShown && preview.width ? { '--pv-w': 'minmax(320px, ' + preview.width + 'px)' } : null">
    <Teleport to="body"><CommandsModal v-if="cmds.modal && cmds.owner === myId" @pick="c => pickCmd(c, true)" @close="cmds.modal = false" @own="cmds.modal = false; cmds.pending = 'new'; toSettings()" /></Teleport>
    <Teleport to="body"><DrawBoard v-if="drawing" :key="drawing.sketch && drawing.sketch.n || 0" :sketch="drawing.sketch" :ai="{ conn: cur.conn, model: cur.model }" @done="onSketch" @close="drawing = null" /></Teleport>
    <button v-if="!overlay && !mini" class="aic-sidebtn" type="button" :aria-expanded="String(sideOpen)" @click="sideOpen = !sideOpen"><span aria-hidden="true">☰</span> {{ t('aic.side') }}</button>
    <div v-if="sideOpen" class="aic-sidescrim" @click="sideOpen = false"></div>
    <aside v-if="!overlay && !mini" class="aic-side">
      <div class="aic-sidetop">
        <button class="btn" type="button" data-trinity="chat.new" :title="t('aic.new')" :aria-label="t('aic.new')" @click="newChat">+<span class="aic-newt">&nbsp;{{ t('aic.new') }}</span></button>
      </div>
      <!-- the chats scroll; the Werkzeuge stay at the bottom (a drop-up, ToolsList.js) -->
      <div class="aic-hist">
      <template v-if="!chat.place">
        <div v-for="d in chat.workflowDrafts" :key="d.workflow + '/' + d.node" class="aic-h" :class="{ on: d.cur === cur }">
          <button type="button" class="aic-hb" :title="d.cur.title" @click="openWorkflowDraft(d)">{{ d.cur.title }}</button>
        </div>
      </template>
      <!-- T-QBSY: what waits for the person, pinned; then a filter; then chats and runs together by day -->
      <template v-if="needRows.length">
        <div class="aic-g aic-gneed">{{ t('aic.needs') }} <small>{{ needRows.length }}</small></div>
        <div v-for="(n, k) in needRows" :key="'n' + k" class="aic-h aic-hneed" :class="{ on: n.run && runOn(n) }">
          <button type="button" class="aic-hb" :title="needLabel(n)" @click="openNeed(n)"><span class="aic-hdot" :class="'k-' + n.kind" aria-hidden="true"></span><span class="aic-hrt"><b>{{ n.agent || n.id }}</b><small>{{ needLabel(n) }}</small></span></button>
        </div>
      </template>
      <div v-if="runsShown" class="aic-filter" role="group" :aria-label="t('aic.f.label')">
        <button v-for="f in ['all', 'chats', 'runs']" :key="f" type="button" class="chip" :aria-pressed="String(listFilter === f)" @click="listFilter = f">{{ t('aic.f.' + f) }}</button>
      </div>
      <template v-for="[day, items] in days" :key="day">
        <div class="aic-g">{{ t('aic.day.' + day) }}</div>
        <template v-for="it in items" :key="it.key">
        <div v-if="it.kind === 'run'" class="aic-h aic-hrunrow" :class="{ on: runOn(it.r) }">
          <button type="button" class="aic-hb" :title="runLine(it.r)" @click="openRun(it.r.id, it.r.run)"><span class="aic-hdot" :class="'s-' + it.r.status" aria-hidden="true"></span><span class="aic-hrt"><b>{{ runWho(it.r) }}</b><small>{{ runLine(it.r) }}</small></span></button>
        </div>
        <template v-else>
        <div class="aic-h" :class="{ on: it.c.id === cur.id && !chat.run }">
          <button type="button" class="aic-hb" :title="it.c.title" @click="openChat(it.c.id)"><span v-if="chat.running.includes(it.c.id) && it.c.id !== cur.id" class="aic-hrun" role="img" :aria-label="t('aic.running')" :title="t('aic.running')"></span>{{ it.c.title || t('aic.untitled') }}</button>
          <button type="button" class="aic-x" :aria-expanded="String(sure === it.c.id)" :aria-label="t('ue.chat.remove', { title: it.c.title || t('aic.untitled') })" :title="t('ue.chat.remove', { title: it.c.title || t('aic.untitled') })" @click="askRemove(it.c.id)">✕</button>
        </div>
        <ConfirmRow v-if="sure === it.c.id" class="ue-chatask" :question="t('ue.chat.ask', { title: it.c.title || t('aic.untitled') })" @yes="doRemove(it.c.id)" @no="sure = ''" />
        </template>
        </template>
      </template>
      <p v-if="chat.ready && !days.length && !needRows.length" class="tf-empty ue-none">{{ t('aic.none') }}</p>
      </div>
      <!-- T4: in trinity-internal (chat.place) the chats are on the server and the workbench's tools are not there -->
      <ToolsList v-if="!chat.place" :thin="room.thin" />
      <p class="hintline aic-pad">{{ t(chat.place ? 'aic.private.place' : 'aic.private') }}</p>
      <!-- Chats einklappen: the last row, level with „Menü einklappen“ (app.css .fold-row) -->
      <button class="fold-row aic-fold" type="button" data-trinity="chat.fold" :aria-expanded="String(!room.thin)" :title="t(room.thin ? 'room.thin.off' : 'room.thin.on')" :aria-label="t(room.thin ? 'room.thin.off' : 'room.thin.on')" @click="setThin(!room.thin)"><Icon name="fold" /><span>{{ t('room.thin.on') }}</span></button>
    </aside>

    <div class="aic-stack" :class="{ 'tl-max': dockMax, 'tl-docked': docked && tools.shown && (tools.open.length > 0 || tools.view === 'board') }">

    <ChatRunPane v-if="showRunPane" :key="chat.run.id + '/' + chat.run.run" :id="chat.run.id" :run="chat.run.run" />
    <div v-show="!showRunPane" ref="mainEl" class="aic-main" :aria-hidden="dockMax ? 'true' : null" :class="{ dragging: drag }" @dragover.prevent="drag = true" @dragleave.self="drag = false" @drop.prevent="onDrop">
      <canvas v-if="!canvas" v-show="faceOn" ref="bg" class="aic-bg" aria-hidden="true"></canvas>
      <div v-if="!overlay && !mini && !inWindow" class="aic-room">
        <button class="aic-rbtn" type="button" data-trinity="chat.preview" :class="{ on: preview.open }" :title="t('pv.toggle.title')" @click="togglePreview"><Icon name="pages" /> {{ t('pv.toggle') }}</button>
        <button class="aic-rbtn" type="button" data-trinity="chat.window" :title="t('win.as.title')" @click="chatWindow"><span aria-hidden="true">↗</span> {{ t('win.as') }}</button>
        <button class="aic-rbtn" type="button" data-trinity="chat.full" :class="{ on: room.full }" :title="t(room.full ? 'room.full.off' : 'room.full.on') + ' · ' + t('room.full.keys')" @click="setFull(!room.full)"><span aria-hidden="true">{{ room.full ? '⤡' : '⤢' }}</span> {{ t(room.full ? 'ue.full.off' : 'room.full') }}</button>
      </div>
      <div v-if="voiceOn" ref="voicePanel" class="aic-vpanel">
        <p class="aic-vstate" role="status">{{ t('aic.voice.' + (voiceState || 'listen')) }}</p>
        <div v-if="voiceState === 'wait' || voiceState === 'speak' || (voiceAnswer && voiceAnswer.error)" class="aic-vanswer" aria-live="polite">
          <WorkRoll v-if="chat.busy && !(voiceAnswer && voiceAnswer.content)" />
          <span v-else-if="voiceAnswer && voiceAnswer.error" class="aic-err">{{ errText(voiceAnswer) }}</span>
          <span v-else-if="voiceAnswer">{{ voiceAnswer.content }}</span>
        </div>
        <p v-if="voiceErr" class="aic-err" role="alert">{{ voiceErr }}</p>
        <div class="aic-vtext" aria-live="polite" :class="{ empty: !text.trim() }">{{ text.trim() || t('aic.voice.say') }}</div>
        <button class="btn" type="button" @click="toggleVoice">{{ t('aic.voice.back') }}</button>
      </div>
      <div v-if="overlay" class="aic-top">
        <b>{{ cur.title || t('aic.new') }}</b>
        <span class="aic-sp"></span>
        <button class="btn sm" type="button" @click="newChat">+ {{ t('aic.new') }}</button>
        <button class="link" type="button" @click="toMini">{{ t('aic.mini.shrink') }}</button>
        <button class="link" type="button" @click="toPage">{{ t('aic.asPage') }}</button>
        <button class="icon-btn" type="button" :aria-label="t('aic.close')" :title="t('aic.close')" @click="chat.overlay = false"><Icon name="close" /></button>
      </div>


      <div ref="scroller" class="aic-scroll">
        <div ref="colEl" class="aic-col" @click="onColClick">
          <div v-if="chat.ready && !chat.conns.length" class="aic-hero">
            <span class="aic-mark big" v-html="MARK"></span>
            <p class="p">{{ t('aic.noConn.text') }}</p>
            <button class="btn primary" type="button" @click="toSettings">{{ t('aic.toSettings') }}</button>
          </div>
          <template v-for="(m, i) in cur.messages" :key="i">
            <template v-if="m.role === 'user'"><div class="aic-u">
              <div v-if="m.attachments && m.attachments.length" class="aic-atts">
                <template v-for="a in m.attachments" :key="a.file">
                  <button v-if="a.sketch" type="button" class="aic-sketch" :title="t('draw.again')" :aria-label="t('draw.again')" @click="reopenSketch(a)"><img class="aic-thumb" :src="thumb(a)" :alt="a.name"><span>✎ {{ t('draw.again') }}</span></button>
                  <img v-else-if="isImage(a)" class="aic-thumb" :src="thumb(a)" :alt="a.name">
                  <span v-else class="aic-chip" :title="a.file">{{ a.name }}</span>
                </template>
              </div><span v-if="m.cmd" class="aic-cmdq"><b class="cmd-chip">/{{ m.cmd.name }}</b> {{ m.cmd.args }}</span><template v-else>{{ m.content }}</template></div>
            <div v-if="m.content && !m.cmd" class="aic-uacts"><button class="aic-usave" type="button" @click="saveAsPrompt(m)"><Icon name="prompts" /><span>{{ t('pmt.saveAs') }}</span></button></div></template>
            <div v-else-if="m.card || m.content || m.error || (m.asks && m.asks.length) || (m.sketches && m.sketches.length) || !(isLast(i) && chat.busy)" class="aic-a" :class="{ plain: faceOn }">
              <span v-if="!faceOn" class="aic-mark" v-html="MARK"></span>
              <div class="aic-body">
                <CommandCard v-if="m.card" :card="m.card" :busy="cmdBusy === m.at" @again="cardAgain(m)" @yes="cardAgain(m, true)" @no="cardNo(m)" @open="w => cardOpen(w, m)" />
                <div v-else-if="m.content" class="aic-md" v-html="html(m)"></div>
                <button v-for="(s, k) in m.sketches || []" :key="'sk' + k" type="button" class="aic-skc" :title="t('aic.sketch.open')" @click="openSketch(s)">
                  <svg class="aic-skc-pic" :viewBox="skPic(s).viewBox" aria-hidden="true" v-html="skPic(s).html"></svg>
                  <span><b>{{ s.title || t('aic.sketch') }}</b><small>{{ t('aic.sketch.open') }}</small></span>
                </button>
                <AiAsk v-for="a in m.asks || []" :key="a.id" :a="a" :live="isLast(i) && chat.busy" :send="answerAsk" />
                <div v-if="m.content && !m.card && !(isLast(i) && chat.busy)" class="aic-acts">
                  <button class="md-tool" type="button" :title="t(copiedAnswers[m.at] ? (copiedAnswers[m.at].ok ? 'aic.copied' : 'aic.copy.no') : 'aic.copy')" :aria-label="t('aic.copy')" @click="copyAnswer(m)" :class="{ done: copiedAnswers[m.at] }"><Icon v-if="copiedAnswers[m.at]" name="check" /><Icon v-else name="copy" /></button>
                  <button class="md-tool" type="button" :title="t('aic.saveas')" :aria-label="t('aic.saveas')" @click="saveAnswer(m)"><Icon name="save" /></button>
                  <button v-if="chat.place && chat.place.scope !== 'me' && m.role === 'assistant' && posted[m.at] !== 'ok'" class="md-tool" type="button" :title="t('aic.toProject')" :aria-label="t('aic.toProject')" @click="postAnswer(m)"><Icon name="send" /></button>
                  <small v-if="posted[m.at]" class="hintline" role="status">{{ t(posted[m.at] === 'ok' ? 'aic.toProject.ok' : 'aic.toProject.err') }}</small>
                </div>
                <small v-if="m.error" class="aic-err" role="alert">{{ errText(m) }}</small>
                <AiChatLimit v-if="m.error && String(m.error).startsWith('limit') && isLast(i) && !chat.busy" :key="m.at" :message="m" :conn="conn" :last="true" />
                <small v-else-if="!(isLast(i) && chat.busy) && meta(m)" class="aic-meta">{{ meta(m) }}</small>
              </div>
            </div>
          </template>
          <WorkRoll v-if="chat.busy" />
        </div>
      </div>

      <div class="aic-foot">
        <div class="aic-col">
          <form v-if="saveBox" class="aic-save" @submit.prevent="doSave(false)" @keydown.esc.stop="saveBox = null">
            <label for="aic-save-path">{{ t('aic.save.path') }}</label>
            <input id="aic-save-path" v-model="saveBox.path" class="inp mono" spellcheck="false" :aria-describedby="saveBox.msg ? 'aic-save-msg' : null">
            <button class="btn primary" type="submit">{{ t('aic.save.do') }}</button>
            <button v-if="saveBox.exists" class="btn" type="button" @click="doSave(true)">{{ t('aic.save.replace') }}</button>
            <button class="link" type="button" @click="saveBox = null">{{ t('ssk.cancel') }}</button>
            <small v-if="saveBox.msg" id="aic-save-msg" class="hintline" :class="{ 'mcp-miss': saveBox.bad }" role="status">{{ saveBox.msg }}</small>
            <small v-else class="hintline">{{ t('aic.save.hint') }}</small>
          </form>
          <p v-show="(!cur.messages.length && chat.conns.length) || tourOffer" ref="greetEl" class="aic-greet">{{ tourOffer ? t('ew.hello') : greetText }}</p>
          <p v-if="noPool" class="ptr-nopool" role="status"><b>{{ t('ptr.nopool.h') }}</b> {{ noPoolText }}</p>
          <div v-if="tourOffer" class="ew-ask" :class="{ waiting: app.awake }"><p>{{ t('ew.ask') }}</p><div><button class="btn primary" type="button" @click="startCoach">{{ t('ew.tour') }}</button><button class="btn" type="button" @click="app.tourOffer = false">{{ t('ew.later') }}</button></div></div>
          <div class="aic-comp" data-trinity="chat.input">
            <div v-if="canvasAsk.ref && !overlay && !mini" class="aic-atts">
              <span class="aic-chip aic-cvchip" :title="canvasAsk.ref.page"><span>{{ canvasAsk.ref.label }}</span><small>{{ canvasAsk.ref.page }}</small><button type="button" :aria-label="t('cvs.pick.drop')" @click="canvasAsk.drop && canvasAsk.drop()">✕</button></span>
            </div>
            <div v-if="pending.length" class="aic-atts">
              <span v-for="(p, i) in pending" :key="i" class="aic-chip" :class="p.status">
                <img v-if="p.url" :src="p.url" alt="">
                <span>{{ p.name }}</span><small>{{ p.status === 'up' ? t('aic.att.up') : p.status === 'err' ? t('aic.att.err') : fmtSize(p.size) }}</small>
                <button v-if="p.sketch" type="button" :aria-label="t('draw.edit')" :title="t('draw.edit')" @click="openDraw(i)">✎</button>
                <button type="button" :aria-label="t('aic.att.remove', { name: p.name })" @click="dropFile(i)">✕</button>
              </span>
            </div>
            <!-- Befehle: the menu while typing /…, what a command takes after it -->
            <div v-if="fill.c" class="cmd-pop pmt-form" role="dialog" :aria-label="t('pmt.fill')" @keydown="fillKey">
              <div class="pmt-form-h"><span class="cmd-name">/{{ fill.c.name }}</span><span class="cmd-desc">{{ fill.c.desc }}</span></div>
              <label v-for="g in fill.c.gaps" :key="g.name" class="pmt-f"><span><b>{{ g.name }}</b><small v-if="g.description">{{ g.description }}</small></span><input class="inp" v-model="fill.values[g.name]" :placeholder="g.default" autocomplete="off"></label>
              <small v-if="fill.err" class="cmd-err" role="alert">{{ fill.err }}</small>
              <div class="cmd-foot pmt-form-f"><span><kbd>Tab</kbd> {{ t('pmt.fill.next') }}</span><span><kbd>↵</kbd> {{ t('pmt.fill.put') }}</span><span><kbd>Esc</kbd> {{ t('ds.cancel') }}</span><span class="pmt-form-b"><button class="btn sm" type="button" @click="closeFill">{{ t('ds.cancel') }}</button><button class="btn primary sm" type="button" :disabled="fill.busy" @click="putFilled(fill.c, fill.values)">{{ t('pmt.fill.insert') }}</button></span></div>
            </div>
            <div v-else-if="cmdMenu.length" class="cmd-pop" role="listbox" :aria-label="t('cmd.menu')"><template v-for="(c, k) in cmdMenu" :key="c.id"><div v-if="!k || cmdMenu[k - 1].group !== c.group" class="cmd-group">{{ t('cmd.g.' + c.group) }}</div><button type="button" class="cmd-item" role="option" :class="{ on: k === cmdSel }" :aria-selected="String(k === cmdSel)" @mousedown.prevent="pickCmd(c)" @mouseenter="cmdSel = k"><span class="cmd-name">/{{ c.name }}</span><span v-if="c.args" class="cmd-arg">{{ c.args }}</span><span class="cmd-desc">{{ cmdDesc(c) }}</span><span v-if="c.pinned" class="cmd-star" aria-hidden="true">★</span></button></template>
              <div class="cmd-foot"><span><kbd>↑</kbd><kbd>↓</kbd> {{ t('cmd.k.pick') }}</span><span><kbd>↵</kbd> {{ t('cmd.k.run') }}</span><span><kbd>Tab</kbd> {{ t('cmd.k.complete') }}</span><button type="button" class="link" @mousedown.prevent="cmds.modal = true">{{ t('cmd.all') }} <kbd>Strg</kbd><kbd>/</kbd></button></div></div>
            <small v-else-if="cmdHint" class="cmd-hint"><b>/{{ cmdHint.name }}</b> {{ cmdHint.args }} · {{ cmdDesc(cmdHint) }}</small>
            <small v-if="cmdErr" class="cmd-err" role="alert">{{ cmdErr }}</small>
            <small v-if="workflowDraft" class="hintline">{{ workflowDraft.cur.title }}</small>
            <small v-if="workflowDraft?.error" class="cmd-err" role="alert">{{ t('wfs.chatBind') }}</small>
            <!-- T-QBSY: Wer · Aufgabe · Teilen — an agent instead of Trinity starts a run of its own; „Wer“ sits in the row below, beside the „+“ -->
            <div v-if="canStart && startPick.agents.length && startPick.who" class="aic-who">
              <template v-if="startPick.who">
                <label class="aic-whof"><span>{{ t('aic.start.task') }}</span><select v-model="startPick.task" class="aic-whos"><option value="">{{ t('aic.start.noTask') }}</option><option v-for="x in openTasks" :key="x.id" :value="x.id">{{ x.id }} · {{ x.title }}</option></select></label>
                <label class="aic-whof"><span>{{ t('aic.start.share') }}</span><select :value="shareNow" class="aic-whos" @change="startPick.share = $event.target.value"><option value="here">{{ t('aic.start.share.here') }}</option><option value="team">{{ t('aic.start.share.team') }}</option></select></label>
                <small class="hintline aic-whoh">{{ t('aic.start.hint') }}</small>
              </template>
            </div>
            <small v-if="startPick.error" class="cmd-err" role="alert">{{ startPick.error }}</small>
            <textarea ref="input" v-model="text" rows="1" class="aic-ta" @paste="onPaste" :placeholder="canvasAsk.ref && !overlay && !mini ? t('cvs.chat.ph', { what: canvasAsk.ref.label }) : startPick.who ? t('aic.start.ph', { agent: startPick.who.startsWith('team:') ? (startPick.teams.find(w => 'team:' + w.id === startPick.who) || {}).name || startPick.who.slice(5) : startPick.who }) : cur.messages.length ? t('aic.ph.more') : t('aic.ph')" :aria-label="t('aic.ph')" @keydown="onKey" @input="grow"></textarea>
            <div class="aic-row">
              <div class="aic-plus">
                <button class="aic-icon" type="button" data-trinity="chat.plus" :aria-expanded="String(plus)" aria-haspopup="menu" :aria-label="t('aic.plus')" :title="t('aic.plus')" @click="plus = !plus">
                  <Icon name="add" />
                </button>
                <div v-if="plus" class="aic-menu aic-pmenu" role="menu">
                  <button type="button" role="menuitem" class="aic-opt" @click="pickFiles"><span>{{ t('aic.att.add') }}</span><small>{{ t('aic.att.any') }}</small></button>
                  <button type="button" role="menuitem" class="aic-opt" @click="openDraw()"><span>{{ t('draw.open') }}</span><small>{{ t('draw.open.hint') }}</small></button>
                </div>
                <input ref="files" type="file" multiple hidden @change="addFiles($event.target.files); $event.target.value = ''">
              </div>
              <select v-if="canStart && startPick.agents.length" v-model="startPick.who" class="aic-whos aic-whorow" :aria-label="t('aic.start.who')" :title="t('aic.start.who')"><option value="">Trinity</option><optgroup :label="t('aic.start.agents')"><option v-for="a in startPick.agents" :key="a" :value="a">{{ a }}</option></optgroup><optgroup v-if="startPick.teams.length" :label="t('aic.start.teams')"><option v-for="w in startPick.teams" :key="w.id" :value="'team:' + w.id">{{ w.name }}</option></optgroup></select>
              <button v-if="stage.items.length && !stage.open" type="button" class="aic-ctx" :title="t('st.reopen.title')" @click="reopenStage"><i aria-hidden="true"></i>{{ t('st.reopen') }}</button>
              <button v-if="readTool" type="button" class="aic-ctx" :class="{ on: tools.read }" :aria-pressed="String(tools.read)" :title="t('tl.reads.title')" @click="toggleRead"><i aria-hidden="true"></i>{{ t(tools.read ? 'tl.reads.on' : 'tl.reads.off', { name: labelOf(tools.active) }) }}</button>
              <span v-if="voiceOn" class="aic-voice-state" role="status">{{ t('aic.voice.' + (voiceState || 'listen')) }}</span>
              <span class="aic-sp"></span>
              <MicButton :on="dictating && !voiceOn" :disabled="!micOk || voiceOn" :label="micOk ? (dictating ? t('aic.mic.stop') : t('aic.mic')) : t('aic.mic.none')" @click="toggleDictate" />
              <MicButton kind="voice" data-anleitung="trinity.voice" :on="voiceOn" :disabled="!micOk" :label="micOk ? (voiceOn ? t('aic.voice.off') : t('aic.voice.on')) : t('aic.mic.none')" @click="toggleVoice" />
              <div class="aic-pick">
                <button class="aic-conn" type="button" data-trinity="chat.model" aria-haspopup="listbox" :aria-expanded="String(menu)" :disabled="!chat.conns.length" @click="menu = !menu">{{ pickLabel }} ▾</button>
                <div v-if="menu" class="aic-menu" role="listbox">
                  <button v-for="x in picks" :key="x.key" type="button" role="option" class="aic-opt" :class="{ on: x.c.id === cur.conn && x.m.id === cur.model }" :aria-selected="String(x.c.id === cur.conn && x.m.id === cur.model)" :disabled="!x.ok" :title="x.why" @click="choose(x.c, x.m.id)"><span>{{ x.m.name }}</span><small>{{ x.ok ? connName(x.c) : x.why }}</small></button>
                  <button v-if="more.length" type="button" class="aic-opt aic-add" :aria-expanded="String(adding)" @click="openAdd"><span>+ {{ t('aic.model.add') }}</span><small>{{ more.length }}</small></button>
                  <div v-if="adding" class="aic-adder">
                    <input v-model="addQ" class="inp" type="search" :placeholder="t('aic.model.find')" :aria-label="t('aic.model.find')" @keydown.esc.stop="adding = false">
                    <button v-for="x in addList" :key="x.key" type="button" class="aic-opt" @click="addModel(x)"><span>{{ x.m.name }}</span><small>{{ connName(x.c) }}</small></button>
                    <p v-if="!addList.length" class="hintline">{{ t('aic.model.none') }}</p>
                  </div>
                  <button type="button" class="aic-opt aic-more" @click="toSettings"><span>{{ t('aic.manage') }}</span></button>
                </div>
              </div>
              <button v-if="!chat.busy" class="aic-send" type="button" :aria-label="t('aic.send')" :disabled="(!text.trim() && !pending.some(p => p.status === 'ok')) || uploading || (!cur.conn && !text.trim().startsWith('/'))" @click="submit"><Icon name="arrow-up" /></button>
              <button v-else class="aic-send" type="button" :aria-label="t('aic.stop')" @click="stop"><Icon name="stop" /></button>
            </div>
          </div>
          <p v-if="micNote" class="hintline aic-note" role="note">{{ t('aic.mic.privacy') }}</p>
          <p class="hintline aic-note">{{ t('aic.note', { name: conn ? conn.name : '—' }) }}</p>
        </div>
      </div>
    </div>
    <ToolDock v-if="docked" />
    </div>
    <LivePreview v-if="lvShown" />
  </div>`,
};
