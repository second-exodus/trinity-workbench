import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { fwd, t } from '../core/i18n.js';
import { tools, toolOf, labelOf, boardIds, boardOf, boards, curBoard, saveBoard, sendGroup, newGroup, closeTool, saveView, narrow, addLink, dropLink, loadBoardMessages, sendBoardMessage, loadWorkflowStarts, workflowStartAction, workflowSessionLabel, workflowError, openTool } from '../core/tools.js';
import DialogShell from './DialogShell.js';
import ToolTerm from './ToolTerm.js';
import ToolLimit from './ToolLimit.js';
import { api } from '../core/api.js';
import { onPlatformLive } from '../core/platform-live.js';
import { openSettings } from '../core/store.js';
import { screen } from '../core/screen.js';

/**
 * Konsolen-Board (design entwicklung/design/konsolen-board.html): every open console as a card on a board.
 * Drag the background to move, the wheel over the background (or Ctrl + wheel anywhere) zooms, a card moves by its
 * head and grows at its corner; a double click on the head (or ⤢) shows it large. Cards of one group lie in a frame
 * with a line that types the same text into all of them — without Enter.
 * Groups: Ctrl-click card heads (or Shift + drag over the board) marks several cards, „Gruppe bilden“ joins them;
 * a card dragged into a group's frame joins it, dragged out of it leaves it; the frame's name renames, its ✕ dissolves
 * the group (the consoles stay). Marked cards move together.
 * Verbindungen (design entwicklung/design/konsolen-verbindungen.html, server lib/tools-links.js): the ○ at a card's
 * right edge dragged onto another card makes a line (only shown) or an Übergabe (the source's result is typed into the
 * target when the source is done); a click on the line's label changes or removes it. Unter-Agenten of a Claude
 * console hang below its card by themselves.
 * Where the cards lie and their groups: ~/.trinity/tools-board.json (core/tools.js → saveBoard). The view (pan, zoom)
 * stays in this browser, one per board. With more than one board a card's foot moves it to another.
 * On a phone the cards lie one below the other.
 * Werkraum (docs/werkraum.md): with a Werkraum open on the platform a card shows the areas its agent holds and a
 * Danger-Zone it is in; a Server-Workspace's card (its console runs on the platform) says so in its head.
 */
const VIEW = 'trinity-board-view';
const MESSAGES = 'trinity-board-messages';
const BEAM = [['tbm-tail', 70], ['', 46], ['tbm-core', 16]];
const W = 520, H = 320, GAP = 28, COLS = 3;

export default {
  components: { ToolTerm, ToolLimit, DialogShell },
  setup() {
    const el = ref(null);
    // pan and zoom per board (trinity-board-view:<board id>)
    const view = reactive({ x: 24, y: 24, k: 1 });
    const vkey = () => VIEW + ':' + ((curBoard() || {}).id || '');
    function loadView() {
      let v = null; try { v = JSON.parse(localStorage.getItem(vkey()) || 'null'); } catch { /* a fresh view */ }
      Object.assign(view, v || { x: 24, y: 24, k: 1 });
      return !!v;
    }
    const hadView = loadView();
    const keepView = () => { try { localStorage.setItem(vkey(), JSON.stringify({ x: view.x, y: view.y, k: view.k })); } catch { /* not kept */ } };
    const list = ref(narrow());
    const mq = matchMedia('(max-width: 760px)'), onMq = e => { list.value = e.matches; };
    mq.addEventListener('change', onMq);

    const ids = computed(() => boardIds());
    // a console without a place gets the next free one in a grid of three (among the cards of this board)
    function place() {
      let changed = false;
      const here = (curBoard() || {}).id || '';
      for (const id of ids.value) {
        const c = tools.cards[id];
        if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) continue;
        const taken = Object.entries(tools.cards).filter(([k, x]) => Number.isFinite(x.x) && boardOf(k) === here).map(([, x]) => x);
        let n = 0, x = 0, y = 0;
        for (; n < 200; n++) {
          x = (n % COLS) * (W + GAP); y = Math.floor(n / COLS) * (H + GAP + 60);
          if (!taken.some(o => Math.abs(o.x - x) < W / 2 && Math.abs(o.y - y) < H / 2)) break;
        }
        tools.cards[id] = { ...(c || {}), board: (c && c.board) || here, x, y, w: (c && c.w) || W, h: (c && c.h) || H };
        changed = true;
      }
      if (changed) saveBoard();
    }
    watch(ids, place, { immediate: true });

    const card = id => tools.cards[id] || { x: 0, y: 0, w: W, h: H };
    const workflowAsk = ref(null), workflowPending = ref(false), workflowErrors = ref([]);
    const workflowOn = wf => wf.on || !!tools.chatWorkflows[wf.id];
    // Entwurf v3: one dropdown with every workflow, a button beside it opens or closes the chosen one
    const chosen = ref('');
    const chosenWf = computed(() => tools.workflows.find(w => w.id === chosen.value) || tools.workflows[0] || null);
    watch(chosenWf, wf => { if (wf && chosen.value !== wf.id) chosen.value = wf.id; }, { immediate: true });
    const openWorkflows = computed(() => tools.workflows.filter(workflowOn));

    async function switchWorkflow(wf, action = workflowOn(wf) ? 'off' : 'on', opts = {}) {
      if (workflowPending.value) return;
      workflowPending.value = true;
      workflowAsk.value = null;
      workflowErrors.value = [];
      try {
        const r = await workflowStartAction(action, { id: wf.id, board: curBoard()?.id, ...opts });
        if (r.error === 'pick') {
          const pick = Object.fromEntries(r.ask.map(role => [role.node, role.history[0]?.id || '']));
          workflowAsk.value = { wf, roles: r.ask, pick };
        } else if (r.error === 'busy') {
          workflowAsk.value = { wf, count: r.ids.length };
        } else {
          workflowErrors.value = (r.errors || []).map(({ node, error }) => ({
            name: wf.roles.find(role => role.node === node)?.agent || node, error,
          }));
          if (!r.ok && !workflowErrors.value.length) workflowErrors.value = [{ name: wf.name, error: r.error }];
        }
      } finally { workflowPending.value = false; }
    }
    function confirmWorkflow() {
      const ask = workflowAsk.value;
      if (ask.roles) return switchWorkflow(ask.wf, 'on', { pick: ask.pick });
      return switchWorkflow(ask.wf, 'off', { force: true });
    }
    function sessionBadge(id) {
      const c = card(id);
      const role = tools.workflows.find(w => w.id === c.wf)?.roles.find(r => r.node === c.role);
      const remembered = role && role.ctx !== 'new' ? (role.ctx === 'fixed' && role.fixed) || role.last : '';
      const session = typeof c.resumeSession === 'string' ? c.resumeSession : c.resumeSession !== false && remembered;
      if (session) return { resumed: true, text: t('wfs.resumed', { id: session.slice(0, 4) }) };
      return c.resumeSession === true ? { resumed: true, text: t('wfs.short.last') } : { resumed: false, text: t('wfs.new') };
    }
    const sessionBadges = computed(() => Object.fromEntries(ids.value.filter(id => card(id).wf).map(id => [id, sessionBadge(id)])));

    const st = id => tools.status[id] || '';
    // the foot: the status in words; at the limit with the time it is free again (from the agent's own message)
    const hhmm = iso => { const d = new Date(iso || ''); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    const footOf = id => { const s = st(id); if (!s) return ''; const at = s === 'limit' && hhmm((tools.limits[id] || {}).until); return at ? t('tb.st.limit.until', { time: at }) : t('tb.st.' + s); };
    const title = id => (tools.cards[id] && tools.cards[id].title) || labelOf(id);
    const sub = id => (tools.cards[id] && tools.cards[id].title) ? labelOf(id) : '';

    // marked cards (Ctrl-click, Shift + drag) and the cards being dragged (their group's frame does not follow them)
    const picked = ref([]), moving = ref([]), lasso = ref(null);
    const isPicked = id => picked.value.includes(id);
    function togglePick(id) { picked.value = isPicked(id) ? picked.value.filter(x => x !== id) : [...picked.value, id]; }
    watch(ids, v => { picked.value = picked.value.filter(id => v.includes(id)); });

    const messagesOpen = ref(true), groupChoice = ref(''), messageList = ref(null);
    try { messagesOpen.value = localStorage.getItem(MESSAGES) !== 'closed'; } catch { /* default view */ }
    function toggleMessages() {
      messagesOpen.value = !messagesOpen.value;
      try { localStorage.setItem(MESSAGES, messagesOpen.value ? 'open' : 'closed'); } catch { /* not kept */ }
    }
    const messageGroups = computed(() => {
      const groups = new Set(ids.value.map(id => card(id).grp).filter(Boolean));
      return tools.groups.filter(g => groups.has(g.id));
    });
    const activeGroup = computed(() => {
      const selected = [...picked.value].reverse().find(id => card(id).grp);
      return card(selected || tools.active).grp || '';
    });
    watch([activeGroup, () => tools.active, () => curBoard()?.id], () => { groupChoice.value = ''; }, { flush: 'sync' });
    const messageGroup = computed(() => {
      const groups = messageGroups.value;
      const running = new Set(tools.running.filter(id => ids.value.includes(id)).map(id => card(id).grp));
      return groups.find(g => g.id === groupChoice.value)
        || groups.find(g => g.id === activeGroup.value)
        || groups.find(g => running.has(g.id))
        || groups[0];
    });
    const recipients = computed(() => tools.running.filter(id => card(id).grp === messageGroup.value?.id));
    const feed = computed(() => tools.messages[messageGroup.value?.id] || []);
    const drafts = reactive({});
    const compose = computed(() => {
      const group = messageGroup.value?.id;
      return group ? (drafts[group] ||= { to: 'all', text: '', error: '', sending: false }) : null;
    });
    watch([compose, recipients], ([draft, roles]) => {
      if (draft && draft.to !== 'all' && !roles.includes(draft.to)) draft.to = 'all';
    });
    const loadError = ref(''), feedLoading = ref(false);
    watch([messagesOpen, () => messageGroup.value?.id, () => tools.key], async ([open, group, key], _, onCleanup) => {
      loadError.value = '';
      feedLoading.value = false;
      if (!open || !group || !key) return;
      let current = true;
      onCleanup(() => { current = false; });
      feedLoading.value = true;
      const r = await loadBoardMessages(group);
      if (!current) return;
      feedLoading.value = false;
      if (!r.ok) loadError.value = t('tb.msg.error.load');
    }, { immediate: true });
    watch([messageList, () => feed.value.length, () => feed.value.at(-1)?.id], () => {
      const list = messageList.value;
      if (list) list.scrollTop = list.scrollHeight;
    }, { flush: 'post' });
    const messageState = (m, brief = false) => t(
      'tb.msg.state.' + (brief && m.st === 'queued' ? 'queued.short' : m.st),
      { name: m.toName || title(m.to), time: hhmm(m.done || m.at) },
    );
    async function sendMessage() {
      const group = messageGroup.value?.id, draft = compose.value;
      if (!group || !draft || draft.sending) return;
      const text = draft.text.trim();
      draft.error = '';
      draft.sending = true;
      const r = await sendBoardMessage(group, draft.to, text);
      draft.sending = false;
      if (r.ok && draft.text.trim() === text) draft.text = '';
      if (!r.ok) draft.error = t('tb.msg.error.' + (['to', 'empty'].includes(r.error) ? r.error : 'send'));
    }

    // the frame around a group: its open cards with room for the name above and the line below
    function frameOf(g, skip = []) {
      const cs = ids.value.filter(id => card(id).grp === g.id && !skip.includes(id)).map(card);
      if (!cs.length) return null;
      const x0 = Math.min(...cs.map(c => c.x)) - 16, y0 = Math.min(...cs.map(c => c.y)) - 44;
      const x1 = Math.max(...cs.map(c => c.x + c.w)) + 16, y1 = Math.max(...cs.map(c => c.y + c.h)) + 58;
      return { ...g, n: cs.length, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    const frames = computed(() => tools.groups.map(g => frameOf(g, moving.value)).filter(Boolean));
    const say = reactive({}), msg = reactive({});
    async function send(g) {
      const text = String(say[g.id] || '').trim(); if (!text) return;
      const r = await sendGroup(g.id, text);
      msg[g.id] = r.ok ? t('tb.sent', { n: r.ids.length }) : t('tb.sent.none');
      if (r.ok) say[g.id] = '';
      setTimeout(() => { msg[g.id] = ''; }, 4000);
    }

    // ── marking, moving, zooming ──
    const apply = () => keepView();
    let drag = null;
    // the interface grows on large screens (core/screen.js, CSS zoom): mouse and getBoundingClientRect are zoomed, the
    // board's view (pan, scale) is not — without dividing by it the line drew away from the cursor and missed its target
    const z = () => screen.zoom || 1;
    const toWorld = (cx, cy) => { const r = el.value.getBoundingClientRect(); return { x: ((cx - r.left) / z() - view.x) / view.k, y: ((cy - r.top) / z() - view.y) / view.k }; };
    function down(e) {
      if (list.value || e.button !== 0) return;
      const head = e.target.closest('[data-head]'), corner = e.target.closest('[data-corner]');
      if (e.target.closest('button, input, select, textarea, .kb-pickbar, .kb-lpop') && !corner) return;
      if (head && (e.ctrlKey || e.metaKey)) { togglePick(head.dataset.head); e.preventDefault(); return; }
      const knob = e.target.closest('[data-knob]');
      if (knob) {
        // a ○ on every side: the line starts where the person took hold
        const c = card(knob.dataset.knob), s = knob.dataset.side || 'r';
        drag = { link: true, from: knob.dataset.knob, s, p: side(c, s) };
        draft.value = { p: drag.p, q: drag.p, s };
        e.preventDefault(); el.value.setPointerCapture(e.pointerId); return;
      }
      if (head || corner) {
        const id = (head || corner).dataset.head || corner.dataset.corner, c = card(id);
        tools.active = id;
        // a marked card takes the other marked ones along
        const along = !corner && isPicked(id) ? picked.value.filter(x => x !== id).map(x => ({ id: x, ox: card(x).x, oy: card(x).y })) : [];
        drag = { id, corner: !!corner, along, sx: e.clientX, sy: e.clientY, ox: corner ? c.w : c.x, oy: corner ? c.h : c.y };
        if (!corner) moving.value = [id, ...along.map(a => a.id)];
      } else if (!e.target.closest('.kb-card, .kb-gsend, .kb-zoom, .kb-gh, .kb-limit')) {
        if (e.shiftKey) { const p = toWorld(e.clientX, e.clientY); drag = { lasso: true, x0: p.x, y0: p.y }; lasso.value = { x: p.x, y: p.y, w: 0, h: 0 }; }
        else drag = { pan: true, sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y };
      } else return;
      e.preventDefault();
      el.value.setPointerCapture(e.pointerId);
      el.value.classList.add(drag.pan ? 'pan' : 'moving');
    }
    function move(e) {
      if (!drag) return;
      if (drag.link) { draft.value = { p: drag.p, q: toWorld(e.clientX, e.clientY), s: drag.s }; return; }
      if (drag.lasso) { const p = toWorld(e.clientX, e.clientY); lasso.value = { x: Math.min(p.x, drag.x0), y: Math.min(p.y, drag.y0), w: Math.abs(p.x - drag.x0), h: Math.abs(p.y - drag.y0) }; return; }
      const dx = (e.clientX - drag.sx) / z(), dy = (e.clientY - drag.sy) / z();
      if (drag.pan) { view.x = drag.ox + dx; view.y = drag.oy + dy; if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true; return; }
      const c = tools.cards[drag.id]; if (!c) return;
      if (drag.corner) { c.w = Math.max(260, Math.round(drag.ox + dx / view.k)); c.h = Math.max(160, Math.round(drag.oy + dy / view.k)); }
      else {
        c.x = Math.round(drag.ox + dx / view.k); c.y = Math.round(drag.oy + dy / view.k);
        for (const a of drag.along) { const o = tools.cards[a.id]; if (o) { o.x = Math.round(a.ox + dx / view.k); o.y = Math.round(a.oy + dy / view.k); } }
      }
      drag.moved = true;
    }
    // cards let go: inside another group's frame they join that group; outside their own group's frame they leave it
    function regroup(ms) {
      const c = card(ms[0]), cx = c.x + c.w / 2, cy = c.y + c.h / 2;
      const into = tools.groups.map(g => frameOf(g, ms)).filter(Boolean).find(fr => cx > fr.x && cx < fr.x + fr.w && cy > fr.y && cy < fr.y + fr.h);
      for (const id of ms) {
        const was = card(id).grp || '';
        if (into && into.id !== was) tools.cards[id] = { ...card(id), grp: into.id };
        else if (!into && was && frameOf({ id: was }, ms)) tools.cards[id] = { ...card(id), grp: '' };
      }
    }
    function up(e) {
      if (!drag) return;
      if (drag.link) {
        const q = draft.value ? draft.value.q : null, from = drag.from;
        draft.value = null; drag = null;
        const to = q && ids.value.find(id => { const c = card(id); return id !== from && q.x > c.x && q.x < c.x + c.w && q.y > c.y && q.y < c.y + c.h; });
        if (to) askLink({ a: from, b: to, kind: 'hand', what: 'answer', send: 'type', label: '', text: '' }, e);
        return;
      }
      if (drag.lasso) {
        const r = lasso.value;
        if (r && r.w > 4 && r.h > 4) {
          const hit = ids.value.filter(id => { const c = card(id); return c.x < r.x + r.w && c.x + c.w > r.x && c.y < r.y + r.h && c.y + c.h > r.y; });
          picked.value = [...new Set([...picked.value, ...hit])];
        }
        lasso.value = null; drag = null; return;
      }
      if (drag.moved && !drag.pan) { if (!drag.corner) regroup(moving.value); saveBoard(); }
      if (drag.pan) { apply(); if (!drag.moved) picked.value = []; }
      el.value.classList.remove('pan', 'moving');
      moving.value = []; drag = null;
    }

    // ── Verbindungen ──
    const draft = ref(null);    // the line being drawn from a ○: { p, q } in board coordinates
    const linking = ref(null);  // the form for one link: { a, b, kind, what, send, label, text, id?, x, y, err }
    const historyGroup = computed(() => linking.value?.id && (card(linking.value.b).grp || card(linking.value.a).grp));
    const history = computed(() => (tools.messages[historyGroup.value] || [])
      .filter(m => m.kind === 'hand' && m.link === linking.value?.id).reverse());
    const historyError = ref(''), historyLoading = ref(false);
    watch([historyGroup, () => linking.value?.kind, () => tools.key], async ([group, kind, key], _, onCleanup) => {
      historyError.value = '';
      historyLoading.value = false;
      if (!group || kind !== 'hand' || !key) return;
      let current = true;
      onCleanup(() => { current = false; });
      historyLoading.value = true;
      const r = await loadBoardMessages(group);
      if (!current) return;
      historyLoading.value = false;
      if (!r.ok) historyError.value = t('tb.msg.error.load');
    });
    const side = (c, s) => s === 'r' ? { x: c.x + c.w, y: c.y + c.h / 2 } : s === 'l' ? { x: c.x, y: c.y + c.h / 2 } : s === 'b' ? { x: c.x + c.w / 2, y: c.y + c.h } : { x: c.x + c.w / 2, y: c.y };
    const curve = (p, q) => { const dx = Math.max(40, Math.abs(q.x - p.x) / 2); return `M${p.x},${p.y} C${p.x + dx},${p.y} ${q.x - dx},${q.y} ${q.x},${q.y}`; };
    const vcurve = (p, q) => { const dy = Math.max(30, Math.abs(q.y - p.y) / 2); return `M${p.x},${p.y} C${p.x},${p.y + dy} ${q.x},${q.y - dy} ${q.x},${q.y}`; };
    const lines = computed(() => tools.links.filter(l => ids.value.includes(l.a) && ids.value.includes(l.b)).map(l => {
      const A = card(l.a), B = card(l.b);
      const overlapX = A.x < B.x + B.w && B.x < A.x + A.w;
      let p, q, d;
      if (overlapX) { const down = A.y < B.y; p = side(A, down ? 'b' : 't'); q = side(B, down ? 't' : 'b'); d = vcurve(p, q); }
      else { const lr = A.x < B.x; p = side(A, lr ? 'r' : 'l'); q = side(B, lr ? 'l' : 'r'); d = curve(p, q); }
      return { ...l, d, p, q, mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, go: tools.flowing[l.id], waiting: tools.waiting[l.b] > 0 };
    }));
    const measuringPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    function beamStyles(d, parked) {
      measuringPath.setAttribute('d', d);
      const length = measuringPath.getTotalLength();
      return BEAM.map(([className, size]) => ({
        className,
        style: {
          strokeDasharray: size + ' ' + (length + 200),
          '--tbm-from': size,
          '--tbm-to': -length,
          strokeDashoffset: parked ? size - length * .86 : undefined,
        },
      }));
    }
    // the line being drawn leaves its ○ outwards (right, left, up or down) and ends at the cursor
    const OUT = { r: [1, 0], l: [-1, 0], t: [0, -1], b: [0, 1] };
    const draftPath = computed(() => {
      const d = draft.value; if (!d) return '';
      const v = OUT[d.s] || OUT.r, k = Math.max(40, Math.hypot(d.q.x - d.p.x, d.q.y - d.p.y) / 2);
      return `M${d.p.x},${d.p.y} C${d.p.x + v[0] * k},${d.p.y + v[1] * k} ${d.q.x},${d.q.y} ${d.q.x},${d.q.y}`;
    });
    const tagOf = l => l.label || (l.kind === 'hand' ? t('tb.link.tag.hand', { what: t('tb.link.what.' + l.what) }) : t('tb.link.tag.line'));
    // a console that just got something from an Übergabe: from whom
    const gotFrom = id => { const l = lines.value.find(x => x.b === id && x.go); return l ? title(l.a) : ''; };
    function askLink(l, e) {
      const r = el.value.getBoundingClientRect(), W = r.width / z(), H = r.height / z();
      const x = Math.max(8, Math.min(((e?.clientX || r.left + r.width / 2) - r.left) / z(), W - 320));
      const y = Math.max(8, Math.min(((e?.clientY || r.top + 80) - r.top) / z(), H - 440));
      linking.value = { when: 'each', ...l, x, y: y + el.value.scrollTop, height: Math.max(0, H - y - 8), err: '' };
    }
    const editLink = (l, e) => askLink({ id: l.id, a: l.a, b: l.b, kind: l.kind, what: l.what || 'answer', when: l.when || 'each', send: l.send || 'type', label: l.label || '', text: l.text || '' }, e);
    async function saveLink() {
      const v = linking.value; if (!v) return;
      const r = await addLink({ id: v.id, a: v.a, b: v.b, kind: v.kind, what: v.what, when: v.when, send: v.send, label: v.label, text: v.text });
      if (r.ok) linking.value = null; else linking.value = { ...v, err: t('tb.link.err.' + (r.error === 'circle' ? 'circle' : 'link')) };
    }
    async function removeLink() { const v = linking.value; if (!v || !v.id) return; const r = await dropLink(v.id); if (r.ok) linking.value = null; }
    // Unter-Agenten below their card
    const kidsOf = id => (tools.kids[id] || []);
    const kidBox = (id, i) => { const c = card(id); return { x: c.x + 36, y: c.y + c.h + 22 + i * 48 }; };
    const kidLine = id => { const c = card(id), n = kidsOf(id).length; if (!n) return ''; const x = c.x + 18, y0 = c.y + c.h; return kidsOf(id).map((k, i) => `M${x},${y0} L${x},${y0 + 22 + i * 48 + 16} L${x + 18},${y0 + 22 + i * 48 + 16}`).join(' '); };

    // ── groups from the marked cards; renaming and dissolving at the frame ──
    const naming2 = ref(null);   // the name typed for a group of the marked cards (an existing name: that group)
    async function joinPicked() {
      const name = String(naming2.value || '').trim(); if (!name) return;
      const g = await newGroup(name);
      if (!g) return;
      for (const id of picked.value) tools.cards[id] = { ...card(id), grp: g };
      saveBoard(); picked.value = []; naming2.value = null;
    }
    function leavePicked() { for (const id of picked.value) tools.cards[id] = { ...card(id), grp: '' }; saveBoard(); picked.value = []; }
    const renaming = reactive({});
    function rename(g) {
      if (renaming[g.id] === undefined) return;
      const name = String(renaming[g.id] || '').trim(); delete renaming[g.id];
      if (!name || name === g.name) return;
      tools.groups = tools.groups.map(x => x.id === g.id ? { ...x, name } : x); saveBoard();
    }
    const stopRename = g => { delete renaming[g.id]; };
    function dissolve(g) {
      for (const [id, c] of Object.entries(tools.cards)) if (c.grp === g.id) tools.cards[id] = { ...c, grp: '' };
      tools.groups = tools.groups.filter(x => x.id !== g.id); saveBoard();
    }
    function zoomAt(f, cx, cy) {
      const k = Math.min(1.6, Math.max(.25, view.k * f)), s = k / view.k;
      view.x = cx - (cx - view.x) * s; view.y = cy - (cy - view.y) * s; view.k = k; apply();
    }
    function wheel(e) {
      if (list.value) return;
      if (!e.ctrlKey && e.target.closest('.tbm-link-pop')) return;
      // over a console the wheel scrolls it; Ctrl + wheel zooms everywhere
      if (!e.ctrlKey && e.target.closest('.kb-card')) return;
      e.preventDefault();
      const r = el.value.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, (e.clientX - r.left) / z(), (e.clientY - r.top) / z());
    }
    const zoomBy = f => { const r = el.value.getBoundingClientRect(); zoomAt(f, r.width / 2 / z(), r.height / 2 / z()); };
    let anim = 0;
    function fit(only) {
      if (list.value || !el.value) {
        if (only) nextTick(() => { const c = el.value && el.value.querySelector(`[data-card="${CSS.escape(only)}"]`); if (c) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
        return;
      }
      const cs = (only ? [only] : ids.value).map(card);
      if (!cs.length) return;
      const b = el.value.getBoundingClientRect(), r = { width: b.width / z(), height: b.height / z() }, pad = 28, extra = only ? 0 : 50;
      const x0 = Math.min(...cs.map(c => c.x)), y0 = Math.min(...cs.map(c => c.y)) - extra;
      const x1 = Math.max(...cs.map(c => c.x + c.w)), y1 = Math.max(...cs.map(c => c.y + c.h)) + extra;
      const k = Math.min(only ? 1.6 : 1, Math.max(.25, Math.min((r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0))));
      view.k = k; view.x = (r.width - (x1 - x0) * k) / 2 - x0 * k; view.y = (r.height - (y1 - y0) * k) / 2 - y0 * k;
      el.value.classList.add('glide'); clearTimeout(anim); anim = setTimeout(() => el.value && el.value.classList.remove('glide'), 320);
      apply();
    }
    watch(() => tools.fit, () => fit());
    watch(() => tools.focus, () => { if (tools.active) fit(tools.active); });
    const pick = id => { groupChoice.value = ''; tools.active = id; saveView(); };

    // a card's group: one of them, none, or a new one (typed in the card's foot)
    const naming = reactive({});
    async function setGroup(id, v) {
      if (v === '+') { naming[id] = ''; return; }
      tools.cards[id] = { ...card(id), grp: v || '' };
      saveBoard();
    }
    async function makeGroup(id) {
      const name = String(naming[id] || '').trim();
      delete naming[id];
      if (!name) return;
      const g = await newGroup(name);
      if (g) setGroup(id, g);
    }

    // ── Werkraum: what each of my consoles holds there, and a Danger-Zone it is in ──
    const wr = reactive({ open: false, name: '', consoles: {}, approvals: [], joins: [] });
    async function loadWr() { try { const r = await api.werkraumConsoles(); if (r && r.ok) Object.assign(wr, { open: r.open, name: r.werkraum ? r.werkraum.name : '', consoles: r.consoles || {}, approvals: r.approvals || [], joins: r.joins || [] }); } catch { /* no platform */ } }
    const wrOf = id => (wr.open ? wr.consoles[card(id).ws ? 'ws:' + card(id).ws : id] || null : null);
    // Mitarbeiten: the places where two people changed the same lines; only asked here, not of the server
    const verOf = id => (wr.open && wr.consoles[id] && wr.consoles[id].versions) || [];
    const verEvery = setInterval(async () => {
      if (!Object.values(wr.consoles).some(c => c.peers && c.peers.length)) return;
      try { const r = await api.werkraumVersions(); if (r && r.ok) for (const k of Object.keys(wr.consoles)) wr.consoles[k].versions = r.versions[k] || []; } catch { /* next round */ }
    }, 3000);
    onBeforeUnmount(() => clearInterval(verEvery));
    async function openVer(id, v) {
      const ed = tools.list.find(x => x.kind === 'editor');
      if (!ed) return;
      await openTool(ed.id);
      tools.edit = { id: ed.id, path: v.path, n: Date.now(), console: id };
    }
    // Freigaben: the question of the agent this card follows; a person answers for exactly this one action
    const askOf = id => (card(id).live ? wr.approvals.find(q => q.agent === card(id).live) || null : null);
    async function answerAsk(id, q, value) {
      delete msg[id];
      const r = await api.werkraumPost('answer', { approval: q.id, answer: value }).catch(() => ({ ok: false }));
      if (!r.ok) msg[id] = t('wr.err.' + (r.error || 'server'));
      await loadWr();
    }
    // Zustimmung: somebody asks to work along with this console's agent; only its person answers
    const joinOf = id => { const a = wrOf(id); return a ? wr.joins.find(q => q.agent === a.agent) || null : null; };
    async function answerJoin(id, q, value) {
      delete msg[id];
      const r = await api.werkraumPost('answer-join', { join: q.id, answer: value }).catch(() => ({ ok: false }));
      if (!r.ok) msg[id] = t('wr.err.' + (r.error || 'server'));
      await loadWr();
    }
    async function endAlong(id, g) {
      delete msg[id];
      const r = await api.werkraumPost('end-along', { agent: wrOf(id).agent, person: g.id }).catch(() => ({ ok: false }));
      if (!r.ok) msg[id] = t('wr.err.' + (r.error || 'server'));
      await loadWr();
    }
    let wrT = 0, wrEvery = 0;
    const offWr = onPlatformLive(n => { if (n.live === 'werkraum') { clearTimeout(wrT); wrT = setTimeout(loadWr, 300); } });
    loadWr(); wrEvery = setInterval(loadWr, 30000);
    onBeforeUnmount(() => { offWr(); clearTimeout(wrT); clearInterval(wrEvery); });

    onMounted(() => { void loadWorkflowStarts(); if (!hadView) nextTick(() => fit()); addEventListener('keydown', keys); });
    // Ctrl + / Ctrl − / Ctrl 0 zoom the board while it shows — not while typing in a console or a field
    function keys(e) {
      if (list.value || !(e.ctrlKey || e.metaKey) || e.altKey || !el.value || !el.value.offsetParent) return;
      if (e.target.closest && e.target.closest('.kb-term, input, textarea, select, [contenteditable]')) return;
      const k = e.key;
      if (k === '+' || k === '=') zoomBy(1.15); else if (k === '-') zoomBy(1 / 1.15); else if (k === '0') zoomTo(1); else return;
      e.preventDefault();
    }
    function zoomTo(k) { const r = el.value.getBoundingClientRect(); zoomAt(k / view.k, r.width / 2 / z(), r.height / 2 / z()); }
    // another board: its own view, or all its cards at first
    watch(() => (curBoard() || {}).id, () => { if (!loadView()) nextTick(() => fit()); });

    // move a card to another board: it leaves this one, keeps its place there
    const others = computed(() => boards());
    function moveTo(id, bid) {
      if (!bid || bid === boardOf(id)) return;
      tools.cards[id] = { ...card(id), board: bid };
      saveBoard();
    }
    onBeforeUnmount(() => { mq.removeEventListener('change', onMq); clearTimeout(anim); removeEventListener('keydown', keys); });
    const cancelName = id => { delete naming[id]; };
    return { messagesOpen, toggleMessages, groupChoice, messageGroup, messageGroups, recipients, messageList, feed, feedLoading, loadError, compose, sendMessage, messageState, hhmm, history, historyLoading, historyError, beamStyles, fwd, chosen, chosenWf, openWorkflows, workflowAsk, workflowPending, workflowErrors, workflowOn, switchWorkflow, confirmWorkflow, sessionBadges, workflowSessionLabel, workflowError, openSettings, wr, wrOf, footOf, draft, draftPath, lines, tagOf, gotFrom, linking, editLink, saveLink, removeLink, kidsOf, kidBox, kidLine, title, t, tools, el, view, list, ids, zoomTo, picked, isPicked, lasso, naming2, joinPicked, leavePicked, renaming, rename, stopRename, dissolve, others, moveTo, boardOf, card, st, sub, frames, say, msg, send, down, move, up, wheel, zoomBy, fit, pick, closeTool, toolOf, naming, setGroup, makeGroup, cancelName, joinOf, answerJoin, endAlong, verOf, openVer, askOf, answerAsk };
  },
  template: `
  <div class="wfs-board">
    <div class="tbm-head">
    <div v-if="tools.workflows.length" class="wfs-bar" role="group" :aria-label="t('ag.tab.workflows')">
      <label for="wfs-pick">{{ t('wfs.label') }}</label>
      <select id="wfs-pick" v-model="chosen" class="inp wfs-pick">
        <option v-for="wf in tools.workflows" :key="wf.id" :value="wf.id">{{ wf.name }} · {{ t('wfs.roles', { n: wf.roles.length }) }}{{ workflowOn(wf) ? ' · ' + t('wfs.isOpen') : '' }}</option>
      </select>
      <button v-if="chosenWf" class="btn wfs-go" :class="{ on: workflowOn(chosenWf) }" type="button" :disabled="workflowPending || !!workflowAsk" @click="switchWorkflow(chosenWf)">{{ workflowOn(chosenWf) ? t('ds.close') : t('aic.open') }}</button>
      <small v-if="openWorkflows.length" class="wfs-open">{{ t('wfs.openList', { names: openWorkflows.map(w => w.name).join(', ') }) }}</small>
    </div>
    <button class="btn tbm-toggle" type="button" :aria-expanded="messagesOpen" aria-controls="tbm-messages" @click="toggleMessages">{{ t('tb.msg.title') }}</button>
    </div>
    <div v-if="workflowErrors.length" class="wfs-errors" role="alert">
      <div v-for="(err, i) in workflowErrors" :key="i">{{ err.name }} · {{ workflowError(err.error) }}</div>
    </div>
    <DialogShell v-if="workflowAsk" :title="workflowAsk.wf.name" :role="workflowAsk.roles ? 'dialog' : 'alertdialog'" @close="workflowAsk = null">
      <form v-if="workflowAsk.roles" class="wfs-fields" @submit.prevent="confirmWorkflow">
        <label v-for="role in workflowAsk.roles" :key="role.node" class="wfs-field">
          <b>{{ role.agent }}</b>
          <select v-model="workflowAsk.pick[role.node]" class="inp">
            <option v-for="item in role.history" :key="item.id" :value="item.id">{{ workflowSessionLabel(item) }}</option>
            <option v-for="item in role.files" :key="item.file" :value="item.file">{{ workflowSessionLabel(item) }}</option>
            <option value="">{{ t('wfs.restart') }}</option>
          </select>
        </label>
      </form>
      <p v-else>{{ t('wfs.busy', { n: workflowAsk.count }) }}</p>
      <template #foot>
        <button class="btn" type="button" @click="workflowAsk = null">{{ t('tb.cancel') }}</button>
        <button class="btn primary" type="button" @click="confirmWorkflow">{{ t(workflowAsk.roles ? 'aic.open' : 'ds.close') }}</button>
      </template>
    </DialogShell>
    <div class="tbm-layout" :class="{ 'tbm-narrow': list }">
    <div class="wfs-canvas">
  <div ref="el" class="kb-board" :class="{ list, lim: ids.some(id => st(id) === 'limit') }" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @wheel="wheel">
    <ToolLimit :ids="ids" />
    <div class="kb-world" :style="list ? null : { transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.k + ')' }">
      <svg v-if="!list" class="kb-links" aria-hidden="true">
        <template v-for="l in lines" :key="l.id">
          <path v-if="l.kind === 'line'" :d="l.d" class="kb-l-line"/>
          <g v-else :class="{ 'tbm-waiting': l.waiting }">
            <path :d="l.d" class="tbm-wire"/>
            <g v-if="l.go || l.waiting" :key="l.go || 'parked'" :class="{ 'tbm-parked': !l.go }">
              <path v-for="beam in beamStyles(l.d, !l.go)" :key="beam.className" :d="l.d" class="tbm-beam" :class="beam.className" :style="beam.style"/>
            </g>
            <circle :cx="l.p.x" :cy="l.p.y" r="2.5" class="tbm-dot"/>
            <circle :cx="l.q.x" :cy="l.q.y" r="2.5" class="tbm-dot"/>
          </g>
        </template>
        <path v-for="id in ids" :key="'k-' + id" v-show="kidsOf(id).length" :d="kidLine(id)" class="kb-l-kid"/>
        <path v-if="draft" :d="draftPath" class="kb-l-new"/>
      </svg>
      <div v-for="g in frames" :key="g.id" class="kb-gframe" :style="{ left: g.x + 'px', top: g.y + 'px', width: g.w + 'px', height: g.h + 'px' }">
        <div class="kb-gh">
          <form v-if="renaming[g.id] !== undefined" class="kb-gname" @submit.prevent="rename(g)"><input v-model="renaming[g.id]" class="inp" :aria-label="t('tb.group.rename')" @keydown.esc="stopRename(g)" @blur="rename(g)"></form>
          <button v-else type="button" class="kb-gnm" :title="t('tb.group.rename')" @click="renaming[g.id] = g.name">{{ g.name }}</button>
          <small>{{ t('tb.group.n', { n: g.n }) }}</small>
          <span class="kb-sp"></span>
          <button type="button" class="tl-x" :title="t('tb.group.drop')" :aria-label="t('tb.group.drop') + ': ' + g.name" @click="dissolve(g)">✕</button>
        </div>
        <form class="kb-gsend" @submit.prevent="send(g)">
          <input v-model="say[g.id]" class="inp" :placeholder="t('tb.send.ph', { name: g.name })" :aria-label="t('tb.send.ph', { name: g.name })" spellcheck="false">
          <span v-if="msg[g.id]" class="hintline" role="status">{{ msg[g.id] }}</span>
          <button class="btn" type="submit">{{ t('tb.send') }}</button>
        </form>
      </div>
      <div v-for="id in ids" :key="id" class="kb-card" :data-card="id" :class="{ 'kb-wait': st(id) === 'wait', 'kb-lim': st(id) === 'limit','kb-on': tools.active === id, 'kb-pick': isPicked(id), 'kb-get': !!gotFrom(id), 'kb-dz': wrOf(id) && wrOf(id).zone, 'kb-dz-soft': wrOf(id) && wrOf(id).zone && wrOf(id).zone.mode === 'weich' }"
        :style="list ? null : { left: card(id).x + 'px', top: card(id).y + 'px', width: card(id).w + 'px', height: card(id).h + 'px' }" @pointerdown="pick(id)">
        <div class="kb-ch" :data-head="id" @dblclick="fit(id)">
          <i v-if="tools.talking === id" class="tl-talkdot" :title="t('ksp.on')"></i>
          <i v-else class="kb-st" :class="'s-' + st(id)" :title="st(id) ? t('tb.st.' + st(id)) : ''"></i>
          <b>{{ title(id) }}</b><span v-if="sub(id) && !card(id).live" class="kb-ag">{{ sub(id) }}</span>
          <span v-if="card(id).branch" class="kb-wt" :title="card(id).dir">⑂ {{ card(id).branch }}</span>          <span v-if="card(id).live" class="kb-wt kb-remote" :title="t('tb.live.title')">{{ t('tb.live') }}</span><span v-if="card(id).ws" class="kb-wt kb-remote" :title="t('tb.ws.title')">☁ {{ t('tb.ws') }}</span>
          <span class="kb-sp"></span>
          <span v-if="tools.waiting[id] > 0" class="tbm-badge">{{ t('tb.msg.badge', { n: tools.waiting[id] }) }}</span>
          <span v-if="sessionBadges[id]" class="wfs-ses" :class="{ 'wfs-resumed': sessionBadges[id].resumed }">{{ sessionBadges[id].text }}</span>
          <button class="tl-x" type="button" :title="t('tb.large')" :aria-label="t('tb.large')" @click="fit(id)">⤢</button>
          <button class="tl-x" type="button" :title="t('tl.close.title')" :aria-label="t('tl.close', { name: title(id) })" @click="closeTool(id)">✕</button>
        </div>
        <div v-if="wrOf(id)" class="kb-wr">
          <span>{{ t('tb.wr', { name: wr.name }) }}</span>
          <code v-for="x in wrOf(id).areas" :key="x" class="kb-wrz">{{ x }}</code>
          <span v-if="!wrOf(id).areas.length" class="kb-wrn">{{ t('tb.wr.none') }}</span>
          <b v-if="wrOf(id).zone" class="kb-wrdz" :title="wrOf(id).zone.area">{{ t('tb.wr.dz') }}</b>
          <span v-if="wrOf(id).watchers && wrOf(id).watchers.length" class="kb-wrn">{{ t('tb.watch', { names: wrOf(id).watchers.join(', ') }) }}</span>
          <span v-if="wrOf(id).peers && wrOf(id).peers.length" class="kb-wrn">{{ t('tb.sync', { names: wrOf(id).peers.join(', ') }) }}</span>
          <button v-for="v in verOf(id)" :key="v.path" class="link" type="button" :title="v.path" @click="openVer(id, v)">{{ t('tb.ver') }} · {{ v.path.split('/').pop() }}</button>
          <button v-for="g in (wrOf(id).along || [])" :key="g.id" class="link" type="button" @click="endAlong(id, g)">{{ t('wr.along.end') }} · {{ g.name }}</button>
        </div>
        <div v-if="joinOf(id)" class="kb-ask" role="group" :aria-label="t('wr.along.title')">
          <b>{{ t('wr.along.ask', { name: joinOf(id).by.name }) }}</b>
          <small>{{ t('wr.along.say', { name: joinOf(id).by.name }) }}</small>
          <span v-if="msg[id]" class="hintline" role="status">{{ msg[id] }}</span>
          <span class="kb-askb"><button class="btn primary sm" type="button" @click="answerJoin(id, joinOf(id), 'allow')">{{ t('wr.along.allow') }}</button><button class="btn sm" type="button" @click="answerJoin(id, joinOf(id), 'deny')">{{ t('wr.along.deny') }}</button></span>
        </div>
        <div v-if="askOf(id)" class="kb-ask" role="group" :aria-label="t('wr.ask.title')">
          <b>{{ t('wr.ask.title') }}</b>
          <code>{{ askOf(id).tool }} · {{ askOf(id).what }}</code>
          <small>{{ t('wr.ask.say', { name: askOf(id).name }) }}</small>
          <span v-if="msg[id]" class="hintline" role="status">{{ msg[id] }}</span>
          <span class="kb-askb"><button class="btn primary sm" type="button" @click="answerAsk(id, askOf(id), 'allow')">{{ t('wr.ask.allow') }}</button><button class="btn sm" type="button" @click="answerAsk(id, askOf(id), 'deny')">{{ t('wr.ask.deny') }}</button></span>
        </div>
        <div class="kb-term"><ToolTerm :id="id" :visible="true" /></div>
        <div class="kb-cf">
          <span class="kb-say">{{ gotFrom(id) ? t('tb.hand.got', { name: gotFrom(id) }) : footOf(id) }}</span>
          <button v-if="card(id).branch && (card(id).dir || card(id).ws)" class="link" type="button" :title="t('tb.share.title')" @click="openSettings('sharing')">{{ t('tb.share') }}</button>
          <form v-if="naming[id] !== undefined" class="kb-gname" @submit.prevent="makeGroup(id)">
            <input v-model="naming[id]" class="inp" :placeholder="t('tb.group.new.ph')" :aria-label="t('tb.group.new.ph')" @keydown.esc="cancelName(id)">
            <button class="link" type="submit">{{ t('tb.group.ok') }}</button>
          </form>
          <select v-else class="kb-gsel" :value="card(id).grp || ''" :aria-label="t('tb.group')" @change="setGroup(id, $event.target.value)">
            <option value="">{{ t('tb.group.none') }}</option>
            <option v-for="g in tools.groups" :key="g.id" :value="g.id">{{ g.name }}</option>
            <option value="+">{{ t('tb.group.new') }}</option>
          </select>
          <select v-if="others.length > 1 && naming[id] === undefined" class="kb-gsel kb-bsel" :value="boardOf(id)" :aria-label="t('tb.board')" :title="t('tb.board')" @change="moveTo(id, $event.target.value)">
            <option v-for="b in others" :key="b.id" :value="b.id">▦ {{ b.name }}</option>
          </select>
        </div>
        <div v-if="list && lines.some(l => l.kind === 'hand' && l.b === id)" class="tbm-card-links">
          <button v-for="l in lines.filter(l => l.kind === 'hand' && l.b === id)" :key="l.id" type="button" class="link" @click="editLink(l, $event)">{{ t('tb.link.title', { a: title(l.a), b: title(l.b) }) }}</button>
        </div>
        <span v-if="!list" class="kb-corner" :data-corner="id" :title="t('tb.size')"></span>
        <span v-for="s in (list ? [] : ['r', 'l', 't', 'b'])" :key="s" class="kb-knob" :class="'k-' + s" :data-knob="id" :data-side="s" :title="t('tb.link.knob')" role="button" :aria-label="t('tb.link.knob')"></span>
      </div>
      <button v-for="l in lines" :key="'t-' + l.id" type="button" class="kb-ltag" :class="['kb-ltag-' + l.kind, { 'tbm-tag-waiting': l.kind === 'hand' && l.waiting }]" :style="{ left: l.mx + 'px', top: l.my + 'px' }" :title="t('tb.link.edit')" @click="editLink(l, $event)">{{ tagOf(l) }}</button>
      <template v-for="id in ids" :key="'kids-' + id">
        <div v-for="(k, i) in kidsOf(id)" :key="k.key" class="kb-kid" :class="{ gone: k.st === 'done' }" :style="{ left: kidBox(id, i).x + 'px', top: kidBox(id, i).y + 'px' }" :title="t('tb.kids')">
          <b><i class="kb-st" :class="'s-' + k.st"></i>{{ k.name }}</b><small>{{ k.what }}</small>
        </div>
      </template>
      <div v-if="lasso" class="kb-lasso" :style="{ left: lasso.x + 'px', top: lasso.y + 'px', width: lasso.w + 'px', height: lasso.h + 'px' }"></div>
    </div>
    <form v-if="linking" class="kb-lpop tbm-link-pop" :style="{ left: linking.x + 'px', top: linking.y + 'px', maxHeight: linking.height + 'px' }" role="dialog" :aria-label="t('tb.link.title', { a: title(linking.a), b: title(linking.b) })" @submit.prevent="saveLink" @keydown.esc="linking = null">
      <b>{{ t('tb.link.title', { a: title(linking.a), b: title(linking.b) }) }}</b>
      <span class="seg" role="radiogroup"><button type="button" role="radio" :aria-checked="String(linking.kind === 'line')" @click="linking.kind = 'line'">{{ t('tb.link.line') }}</button><button type="button" role="radio" :aria-checked="String(linking.kind === 'hand')" @click="linking.kind = 'hand'">{{ t('tb.link.hand') }}</button></span>
      <template v-if="linking.kind === 'hand'">
        <label class="kb-lf"><span>{{ t('tb.link.what') }}</span><select v-model="linking.what" class="inp"><option v-for="w in ['answer', 'files', 'both', 'text']" :key="w" :value="w">{{ t('tb.link.what.' + w) }}</option></select></label>
        <label v-if="linking.what === 'text'" class="kb-lf"><span>{{ t('tb.link.text') }}</span><textarea v-model="linking.text" class="inp" rows="3" :placeholder="t('tb.link.text.ph')"></textarea></label>
        <label class="kb-lf"><span>{{ t('tb.link.send') }}</span><select v-model="linking.send" class="inp"><option value="type">{{ t('tb.link.send.type') }}</option><option value="enter">{{ t('tb.link.send.enter') }}</option></select></label>
        <label class="kb-lf"><span>{{ t('tb.link.trigger') }}</span><select v-model="linking.when" class="inp"><option value="handoff">{{ t('tb.link.trigger.handoff') }}</option><option value="each">{{ t('tb.link.trigger.each') }}</option></select></label>
        <small class="hintline">{{ t('tb.link.trigger.help', { tool: 'trinity_tool handoff', marker: 'HANDOFF:' }) }}</small>
        <section v-if="linking.id" class="tbm-history">
          <b>{{ t('tb.link.history') }}</b>
          <p v-if="historyError" class="share-msg bad" role="alert">{{ historyError }}</p>
          <small v-else-if="historyLoading && !history.length" class="hintline">{{ t('tb.msg.loading') }}</small>
          <small v-else-if="!history.length" class="hintline">{{ t('tb.msg.empty') }}</small>
          <details v-for="m in history" :key="m.id">
            <summary>{{ hhmm(m.at) }} · <span :class="{ 'tbm-state-waiting': m.st === 'queued' }">{{ messageState(m, true) }}</span></summary>
            <p class="tbm-text">{{ m.text }}</p>
          </details>
        </section>
      </template>
      <label class="kb-lf"><span>{{ t('tb.link.label') }}</span><input v-model="linking.label" class="inp" maxlength="60"></label>
      <p v-if="linking.err" class="share-msg bad" role="alert">{{ linking.err }}</p>
      <div class="kb-lacts">
        <button v-if="linking.id" class="link" type="button" @click="removeLink">{{ t('tb.link.drop') }}</button>
        <span class="kb-sp"></span>
        <button class="btn" type="button" @click="linking = null">{{ t('tb.link.cancel') }}</button>
        <button class="btn primary" type="submit">{{ linking.id ? t('tb.link.save') : t('tb.link.ok') }}</button>
      </div>
    </form>
    <div v-if="picked.length && !list" class="kb-pickbar" role="toolbar" :aria-label="t('tb.pick.n', { n: picked.length })">
      <b>{{ t('tb.pick.n', { n: picked.length }) }}</b>
      <form v-if="naming2 !== null" class="kb-gname" @submit.prevent="joinPicked">
        <input v-model="naming2" class="inp" list="kb-groups" :placeholder="t('tb.group.new.ph')" :aria-label="t('tb.group.new.ph')" @keydown.esc="naming2 = null">
        <datalist id="kb-groups"><option v-for="g in tools.groups" :key="g.id" :value="g.name"></option></datalist>
        <button class="btn primary" type="submit">{{ t('tb.pick.group') }}</button>
      </form>
      <button v-else class="btn primary" type="button" @click="naming2 = ''">{{ t('tb.pick.group') }}</button>
      <button v-if="picked.some(id => card(id).grp)" class="link" type="button" @click="leavePicked">{{ t('tb.pick.out') }}</button>
      <button class="tl-x" type="button" :title="t('tb.pick.clear')" :aria-label="t('tb.pick.clear')" @click="picked = []">✕</button>
    </div>
    <p v-if="ids.length > 1 && !picked.length && !tools.groups.length && !list" class="hintline kb-tip">{{ t('tb.pick.hint') }}</p>
    <p v-if="!ids.length" class="tf-empty framed kb-empty">{{ t('tb.empty') }}</p>
    <div v-if="!list" class="kb-zoom" role="group" :aria-label="t('tb.zoom')" :title="t('tb.zoom.keys')">
      <button type="button" :aria-label="t('tb.zoom.out')" :title="t('tb.zoom.out')" @click="zoomBy(1 / 1.15)">−</button>
      <button type="button" class="kb-pct" :aria-label="t('tb.zoom.reset')" :title="t('tb.zoom.reset')" @click="zoomTo(1)">{{ Math.round(view.k * 100) }} %</button>
      <button type="button" :aria-label="t('tb.zoom.in')" :title="t('tb.zoom.in')" @click="zoomBy(1.15)">+</button>
      <i aria-hidden="true"></i>
      <button type="button" class="kb-zfit" @click="fit()">{{ t('tb.fit') }}</button>
    </div>
  </div>
    </div>
    <aside v-if="messagesOpen" id="tbm-messages" class="tbm-feed" :aria-label="t('tb.msg.title')">
      <header class="tbm-feed-head">
        <b>{{ t('tb.msg.title') }}</b>
        <select v-if="messageGroups.length > 1" class="inp" :value="messageGroup.id" :aria-label="t('tb.group')" @change="groupChoice = $event.target.value">
          <option v-for="g in messageGroups" :key="g.id" :value="g.id">{{ g.name }}</option>
        </select>
        <span v-else-if="messageGroup">{{ messageGroup.name }}</span>
      </header>
      <div ref="messageList" class="tbm-feed-list" role="log" :aria-label="t('tb.msg.title')">
        <p v-if="loadError" class="share-msg bad" role="alert">{{ loadError }}</p>
        <p v-else-if="!messageGroup" class="hintline">{{ t('tb.msg.noGroup') }}</p>
        <p v-else-if="feedLoading && !feed.length" class="hintline">{{ t('tb.msg.loading') }}</p>
        <p v-else-if="!feed.length" class="hintline">{{ t('tb.msg.empty') }}</p>
        <article v-for="m in feed" :key="m.id" class="tbm-entry" :class="['tbm-kind-' + m.kind, { 'tbm-own': m.from === 'me' && m.kind !== 'note' }]">
          <header><b>{{ m.from === 'me' && m.kind !== 'note' ? t('tb.msg.me') : m.fromName || (m.kind === 'note' ? t('tb.msg.kind.note') : m.from) }} {{ fwd() }} {{ m.toName || title(m.to) }}</b>
            <small>{{ hhmm(m.at) }} · {{ t('tb.msg.kind.' + m.kind) }}</small></header>
          <p class="tbm-text">{{ m.text }}</p>
          <small class="tbm-state" :class="{ 'tbm-state-waiting': m.st === 'queued' }">{{ messageState(m) }}</small>
        </article>
      </div>
      <form v-if="compose" class="tbm-compose" @submit.prevent="sendMessage">
        <select v-model="compose.to" class="inp" :aria-label="t('tb.msg.recipient')">
          <option value="all">{{ t('tb.msg.all') }}</option>
          <option v-for="id in recipients" :key="id" :value="id">{{ title(id) }}</option>
        </select>
        <textarea v-model="compose.text" class="inp" rows="2" :placeholder="t('tb.msg.text')" :aria-label="t('tb.msg.text')"></textarea>
        <p v-if="compose.error" class="share-msg bad" role="alert">{{ compose.error }}</p>
        <button type="submit" class="btn primary" :disabled="compose.sending">{{ t('tb.msg.send') }}</button>
      </form>
    </aside>
    </div>
  </div>`,
};
