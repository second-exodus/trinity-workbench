import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { screen } from '../core/screen.js';
import { tools, toolOf, labelOf, newConsole, openTool, visibleTools, baseOf, closeTool, fold, restore, outside, saveView, boardIds, curBoard, counts, showConsole } from '../core/tools.js';
import ToolTerm from './ToolTerm.js';
import ToolEditor from './ToolEditor.js';
import ToolBoard from './ToolBoard.js';
import ToolNew from './ToolNew.js';
import DialogShell from './DialogShell.js';
import { useLayer } from '../core/layers.js';
import { openAs } from '../core/windows.js';
import { room as chatRoom, setFull } from '../core/room.js';

/**
 * The dock below Trinity's conversation (design entwicklung/design/werkzeuge.html): the open tools as tabs.
 * The grip on top changes its height; dragged (nearly) to the top it fills the chat area, and a fixed tab
 * „Trinity“ appears on the left — without ✕, a click always brings her back, even if dragging fails.
 * „Ganz nach oben“, a double click on the grip and the arrow keys on it do the same.
 * „+“ stays right of the tabs, however many there are (they scroll, it does not): it lists the tools — a console
 * tool starts one more console as its own tab (PowerShell 2), the others open (or show) their tab.
 */
const MARK = '<svg viewBox="46 27 164 164" aria-hidden="true"><polygon class="left" points="128,44 53,173.9 87.64,153.9 128,84"/><polygon class="base" points="53,173.9 203,173.9 168.36,153.9 87.64,153.9"/><polygon class="right" points="203,173.9 128,44 128,84 168.36,153.9"/></svg>';
const MIN = 140, SNAP = 70;

export default {
  components: { ToolTerm, ToolEditor, ToolBoard, ToolNew, DialogShell },
  // alone: the dock is a window of its own (components/WinView.js) – no grip, no way back to Trinity, no folding
  props: { alone: { type: Boolean, default: false } },
  setup(props) {
    const root = ref(null), dragging = ref(false), msg = ref('');
    // how far the dock reaches up from the bottom of the window: what floats bottom right ("Als Mini-Chat") stays above it
    const rootStyle = document.documentElement.style;
    let ro = null;
    // (its own height in CSS px, plus what is below it — window coordinates are zoomed, CSS lengths are not)
    const reach = () => {
      const el = root.value;
      if (!el) return rootStyle.setProperty('--tl-reach', '0px');
      const below = Math.max(0, innerHeight - el.getBoundingClientRect().bottom) / screen.zoom;
      rootStyle.setProperty('--tl-reach', Math.round(el.offsetHeight + below) + 'px');
    };
    onMounted(() => { tools.here = true; addEventListener('resize', reach); ro = new ResizeObserver(reach); watch(root, el => { ro.disconnect(); if (el) { ro.observe(el); reach(); } else rootStyle.removeProperty('--tl-reach'); }, { immediate: true }); });
    onBeforeUnmount(() => { tools.here = false; removeEventListener('resize', reach); if (ro) ro.disconnect(); rootStyle.removeProperty('--tl-reach'); });

    const active = computed(() => toolOf(tools.active));
    // a page that forbids frames or does not answer stays empty in the browser: the server asks first (tools.frame)
    const frames = reactive({});
    watch(() => tools.open.slice(), ids => {
      for (const id of ids) {
        const x = toolOf(id);
        if (!x || x.kind !== 'web' || frames[id]) continue;
        frames[id] = 'wait';
        api.toolGet('frame', { id }, tools.key).then(r => { frames[id] = r.ok ? r.frame : 'ok'; }).catch(() => { frames[id] = 'ok'; });
      }
    }, { immediate: true });
    const recheck = id => { delete frames[id]; tools.open = tools.open.slice(); };
    const room = () => { const p = root.value && root.value.parentElement; return p ? p.clientHeight : innerHeight; };
    const settle = () => { if (tools.h >= room() - SNAP) tools.max = true; saveView(); };

    function down(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      const grip = e.currentTarget, bottom = root.value.parentElement.getBoundingClientRect().bottom;
      grip.setPointerCapture(e.pointerId);
      if (tools.max) { tools.max = false; tools.h = room(); }
      dragging.value = true;
      const move = ev => { tools.h = Math.max(MIN, Math.min(room(), bottom - ev.clientY)); };
      const up = () => { dragging.value = false; grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); settle(); };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    }
    function toggleMax() { if (tools.max) restore(); else { tools.max = true; saveView(); } }
    function key(e) {
      if (e.key === 'ArrowUp') { e.preventDefault(); tools.h = Math.min(room(), tools.h + 40); settle(); }
      if (e.key === 'ArrowDown') { e.preventDefault(); if (tools.max) restore(); else { tools.h = Math.max(MIN, tools.h - 40); saveView(); } }
    }
    async function goOutside() {
      const x = active.value; msg.value = '';
      const r = await outside(x.id);
      msg.value = r.ok ? t('tl.outside.done', { name: x.name }) : t('tl.err.' + (r.error || 'other'), { cmd: x.cmd || '' });
    }
    const pick = id => { tools.active = id; saveView(); };
    // „+“: the tools to open as a tab (not those that open outside), the active one first
    const adding = ref(false), strip = ref(null);
    const addable = computed(() => {
      const xs = visibleTools().filter(x => x.kind !== 'extern' && x.kind !== 'board'), a = active.value;
      return a ? [...xs.filter(x => x.id === a.id), ...xs.filter(x => x.id !== a.id)] : xs;
    });
    const hasTab = x => tools.open.some(o => baseOf(o) === x.id);
    async function add(x) {
      adding.value = false;
      if (x.kind === 'shell' && hasTab(x)) newConsole(x.id); else await openTool(x.id);
      await nextTick();
      const on = strip.value && strip.value.querySelector('.tl-tab.on');
      if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    // one „+“ in the dock (design standard C): the tools to open as a tab, and „Neue Konsole …“ (the dialog);
    // the menu closes with Esc and a click beside it (core/layers.js)
    const plusEl = ref(null);
    useLayer(adding, () => { adding.value = false; }, { el: plusEl, outside: true });
    function newOne() { adding.value = false; tools.adding = {}; }
    // Konsolen-Board: Board | Reiter, what the consoles do, „+ Konsole“, the question before closing one with its own Arbeitsstand
    const consoles = computed(() => boardIds());
    const anyConsole = computed(() => tools.open.some(id => (toolOf(id) || {}).kind === 'shell'));
    const board = computed(() => tools.view === 'board' && !!curBoard());
    const boardName = computed(() => (curBoard() || {}).name || t('tb.view.board'));
    const sums = computed(() => { const c = counts(); return ['wait', 'work', 'done'].filter(s => c[s]).map(s => ({ s, n: c[s] })); });
    const canNew = computed(() => tools.dev && tools.pty && visibleTools().some(x => x.kind === 'shell'));
    function setView(v) { tools.view = v; if (v === 'board' && !tools.max) tools.max = true; saveView(); }
    // the way out of the board, always there (2026-11-26, Thomas: with only Claude open there was none): back to the
    // tabs, or the dock folds when no tab is open
    function leaveBoard() { tools.view = 'tabs'; if (tools.open.length) saveView(); else fold(); }
    function jump(s) { const id = consoles.value.find(x => tools.status[x] === s); if (id) showConsole(id); }
    const closingCard = computed(() => tools.closing ? tools.cards[tools.closing.id] || {} : null);
    // ↗ the board (or the active tool) as a window of its own (core/windows.js, Einstellungen › Fenster)
    async function asWindow() {
      const b = curBoard(), x = active.value;
      const shows = board.value && b ? { kind: 'board', id: b.id } : x ? { kind: 'tool', id: x.id } : null;
      if (!shows) return;
      const r = await openAs(shows, board.value && b ? b.name : x.name);
      msg.value = r && r.ok ? '' : t('win.err.' + ((r && r.error) || 'other'));
    }
    return { plusEl, newOne, chatRoom, setFull, asWindow, t, tools, consoles, anyConsole, boardName, board, sums, canNew, setView, leaveBoard, jump, closingCard, toolOf, labelOf, adding, strip, addable, hasTab, add, active, frames, recheck, root, dragging, msg, down, toggleMax, key, goOutside, closeTool, fold, restore, pick, MARK };
  },
  template: `
  <section v-if="alone || (tools.shown && (tools.open.length || board))" ref="root" class="tl-dock" :class="{ max: tools.max || alone, dragging, alone }" :style="tools.max || alone ? null : { height: tools.h + 'px' }" :aria-label="t('tl.title')">
    <div v-if="!alone" class="tl-grip" role="separator" aria-orientation="horizontal" tabindex="0" :aria-label="t('tl.grip')" :title="t('tl.grip.title')"
      @pointerdown="down" @dblclick="toggleMax" @keydown="key"></div>
    <div class="tl-tabs" :class="{ 'tl-board-tabs': board }" role="tablist">
      <button v-if="tools.max && !alone" type="button" class="tl-ttab" :title="t('tl.back')" @click="restore"><span class="aic-mark" v-html="MARK"></span>{{ t('tl.trinity') }}<i v-if="tools.read" class="tl-dot" :aria-label="t('tl.reads')"></i></button>
      <strong v-if="board && !tools.open.length" class="tl-board-name">{{ boardName }}</strong>
      <span v-if="(anyConsole || (board && tools.open.length)) && boardName" class="seg kb-view" role="radiogroup" :aria-label="t('tb.view')">
        <button type="button" role="radio" :aria-checked="String(board)" @click="setView('board')">{{ boardName }}</button>
        <button type="button" role="radio" :aria-checked="String(!board)" @click="setView('tabs')">{{ t('tb.view.tabs') }}</button>
      </span>
      <span v-if="sums.length" class="kb-sum">
        <button v-for="x in sums" :key="x.s" type="button" class="kb-pill" :title="t('tb.jump')" @click="jump(x.s)"><i class="kb-st" :class="'s-' + x.s"></i><b>{{ x.n }}</b> <span class="kb-n">{{ t('tb.n.' + x.s) }}</span></button>
      </span>
      <div v-show="!board" ref="strip" class="tl-strip">
        <div v-for="id in tools.open" :key="id" class="tl-tab" :class="{ on: tools.active === id }">
          <button type="button" role="tab" :aria-selected="String(tools.active === id)" @click="pick(id)"><i v-if="tools.talking === id" class="tl-talkdot" :title="t('ksp.on')"></i><i v-else-if="tools.status[id] && tools.status[id] !== 'shell'" class="kb-st" :class="'s-' + tools.status[id]" :title="t('tb.st.' + tools.status[id])"></i>{{ labelOf(id) }}</button>
          <button type="button" class="tl-x" :aria-label="t('tl.close', { name: labelOf(id) })" :title="t('tl.close.title')" @click="closeTool(id)">✕</button>
        </div>
      </div>
      <button v-if="board && canNew" type="button" class="tl-more" @click="newOne">{{ t('tb.add') }}</button>
      <button v-if="board" type="button" class="tl-x tl-board-x" :aria-label="t('tb.leave')" :title="t('tb.leave')" @click="leaveBoard">✕</button>
      <div v-if="!board && (addable.length || canNew)" ref="plusEl" class="tl-plus">
        <button type="button" class="tl-more" aria-haspopup="menu" :aria-expanded="String(adding)" :aria-label="t('tl.newtab')" :title="t('tl.newtab')" @click="adding = !adding">+</button>
        <div v-if="adding" class="tl-menu" role="menu">
          <button v-for="x in addable" :key="x.id" type="button" role="menuitem" @click="add(x)"><span>{{ x.name }}</span><small v-if="x.kind === 'shell' && hasTab(x)">{{ t('tl.newtab.again') }}</small></button>
          <button v-if="canNew" type="button" role="menuitem" class="ue-newcons" @click="newOne"><span>{{ t('tb.new') }} …</span><small>{{ t('ue.kb.new.sub') }}</small></button>
        </div>
      </div>
      <span class="aic-sp"></span>
      <span v-if="msg" class="hintline tl-msg" role="status">{{ msg }}</span>
      <button v-if="active && active.kind === 'shell' && !board" class="link tl-act" type="button" @click="goOutside">{{ t('tl.outside') }}</button>
      <a v-if="active && active.kind === 'web'" class="link tl-act" :href="active.href" target="_blank" rel="noopener">{{ t('tl.web.open') }}</a>
      <button v-if="!alone && chatRoom.here" class="link tl-act" type="button" data-trinity="tools.full" :title="t(chatRoom.full ? 'room.full.off' : 'room.full.on') + ' · ' + t('room.full.keys')" @click="setFull(!chatRoom.full)">{{ chatRoom.full ? '⤡ ' + t('ue.full.off') : '⤢ ' + t('room.full') }}</button>
      <button v-if="!alone && (board || (active && active.kind !== 'extern'))" class="link tl-act" type="button" data-trinity="tools.window" :title="t('win.as.title')" @click="asWindow">↗ {{ t('win.as') }}</button>
      <button v-if="!tools.max && !alone" class="link tl-act" type="button" @click="toggleMax">{{ t('tl.top') }} ▴</button>
      <button v-if="!alone" class="link tl-act" type="button" @click="fold">{{ t('tl.fold') }} ▾</button>
    </div>
    <div class="tl-body">
      <ToolBoard v-if="board" />
      <template v-else><template v-for="id in tools.open" :key="id">
        <div v-show="tools.active === id" class="tl-pane">
          <ToolTerm v-if="toolOf(id) && toolOf(id).kind === 'shell'" :id="id" :visible="tools.active === id" />
          <ToolEditor v-else-if="toolOf(id) && toolOf(id).kind === 'editor'" :id="id" :visible="tools.active === id" />
          <div v-else-if="toolOf(id) && toolOf(id).kind === 'web' && (frames[id] === 'blocked' || frames[id] === 'down')" class="tl-noframe" role="status">
            <p class="p">{{ t('tl.frame.' + frames[id], { name: toolOf(id).name }) }}</p>
            <code class="tl-path">{{ toolOf(id).href }}</code>
            <div class="tl-noframe-do">
              <a class="btn" :href="toolOf(id).href" target="_blank" rel="noopener">{{ t('tl.web.open') }}</a>
              <button v-if="frames[id] === 'down'" class="link" type="button" @click="recheck(id)">{{ t('tl.frame.again') }}</button>
            </div>
          </div>
          <iframe v-else-if="toolOf(id) && toolOf(id).kind === 'web' && frames[id] && frames[id] !== 'wait'" class="tl-web" :src="toolOf(id).href" :title="toolOf(id).name"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads" referrerpolicy="no-referrer"></iframe>
        </div>
      </template></template>
    </div>
  </section>
  <ToolNew v-if="tools.adding" />
  <DialogShell v-if="tools.closing" :title="t('tb.close.title', { name: labelOf(tools.closing.id) })" size="sm" @close="tools.closing = null">
    <p class="p">{{ t('tb.close.text', { branch: closingCard.branch || '–', dir: closingCard.dir || '' }) }}</p>
    <template v-if="tools.closing.error === 'dirty'">
      <p class="err" role="alert"><b>{{ t('tb.close.dirty', { n: tools.closing.files.length }) }}</b></p>
      <pre class="kb-files">{{ tools.closing.files.join('\\n') }}</pre>
    </template>
    <p v-else-if="tools.closing.error" class="err" role="alert"><b>{{ t('tb.err.' + tools.closing.error, { detail: '' }) }}</b> <span>{{ t('ue.kb.err.do') }}</span></p>
    <template #foot>
      <button class="btn" type="button" @click="tools.closing = null">{{ t('tb.cancel') }}</button>
      <button class="btn" type="button" @click="closeTool(tools.closing.id, 'remove')">{{ t('tb.close.remove') }}</button>
      <button class="btn primary" type="button" @click="closeTool(tools.closing.id, 'keep')">{{ t('tb.close.keep') }}</button>
    </template>
  </DialogShell>`,
};
