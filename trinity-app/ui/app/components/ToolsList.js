import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { load, store } from '../core/storage.js';
import { t } from '../core/i18n.js';
import { openSettings } from '../core/store.js';
import { tools, loadTools, visibleTools, openTool, newConsole, outside, baseOf, runsAny, curBoard, runsOn } from '../core/tools.js';
import { openAs } from '../core/windows.js';
import { api } from '../core/api.js';
import { useLayer } from '../core/layers.js';
import { useAnchor } from '../core/anchor.js';

/**
 * The Werkzeuge under the chats (design entwicklung/design/werkzeuge.html): a click opens the tool in the dock
 * below the conversation, or starts a program outside („außen“). A dot: the console runs. The + opens a choice
 * right here (opening upwards): what waits for the developer mode, what is hidden, the templates not in the list yet
 * (one click adds it, for me); „Einstellungen ›“ at its top leads to Einstellungen › Entwicklermodus, where the list is kept. A right click on a tool: a small menu — open it, and for
 * a console one more console as its own tab (PowerShell 2) or the console outside.
 * They stay at the bottom of the chat list and open upwards (a drop-up): the heading folds them; that is kept.
 */
const OPEN = 'trinity-tools-open';
export default {
  // thin: the chat column is folded (core/room.js) — only the icons show, always, without the heading
  props: { thin: { type: Boolean, default: false } },
  setup() {
    const msg = ref(''), open_ = ref(load(OPEN, true) !== false);
    const fold = () => { open_.value = !open_.value; store(OPEN, open_.value); };
    onMounted(() => { if (!tools.ready) loadTools(); });
    async function open(x) {
      msg.value = '';
      const r = await openTool(x.id);
      if (x.kind === 'extern') msg.value = r && r.ok ? t('tl.started', { name: x.name }) : t('tl.err.' + ((r && r.error) || 'other'), { cmd: x.cmd });
    }
    const on = x => x.kind === 'board' ? tools.shown && tools.view === 'board' && (curBoard() || {}).id === x.id : tools.shown && tools.view !== 'board' && baseOf(tools.active) === x.id;
    // a board (kind board) is listed when consoles can run here (developer mode, node-pty); its dot: one of its consoles waits
    const rows = computed(() => visibleTools().filter(x => x.kind !== 'board' || tools.pty));
    const waits = x => runsOn(x.id).some(id => tools.status[id] === 'wait');
    // the right-click menu, at the pointer (kept inside the window, closed on scrolling; core/anchor.js)
    const ctx = ref(null), ctxEl = ref(null);
    let at = null;
    async function menu(e, x) {
      at = { left: e.clientX, top: e.clientY };
      ctx.value = { x: 0, y: 0, tool: x };
      ctxPlace.update();
      await nextTick();
      const el = ctxEl.value; if (!el) return;
      const first = el.querySelector('button'); if (first) first.focus();
    }
    const close = () => { ctx.value = null; };
    const ctxPlace = useAnchor(() => !!ctx.value, { anchor: () => at, pop: ctxEl, gap: 2, margin: 4, scroll: 'close', width: 200,
      set: p => { if (ctx.value) ctx.value = { ...ctx.value, x: p.left, y: p.top }; }, close });
    const hasTab = x => tools.open.some(o => baseOf(o) === x.id);
    function openFrom(x) { close(); open(x); }
    async function another(x) { close(); msg.value = ''; if (hasTab(x)) newConsole(x.id); else await openTool(x.id); }
    async function asWindow(x) { close(); const r = await openAs({ kind: x.kind === 'board' ? 'board' : 'tool', id: x.id }, x.name); msg.value = r && r.ok ? '' : t('win.err.' + ((r && r.error) || 'other')); }
    async function outsideOf(x) { close(); const r = await outside(x.id); msg.value = r.ok ? t('tl.outside.done', { name: x.name }) : t('tl.err.' + (r.error || 'other'), { cmd: x.cmd || '' }); }
    // ── + : the choice what to add ──
    const pick = ref(null), pickEl = ref(null), busy = ref(false);
    const locked = computed(() => tools.list.filter(x => x.locked && !x.remote));
    const same = (x, tp) => x.kind === tp.kind && (x.cmd || '') === (tp.cmd || '') && (x.url || '') === (tp.url || '');
    const tpls = computed(() => (tools.templates || []).filter(tp => !tools.list.some(x => same(x, tp)) && !(tools.hidden || []).some(h => same(h, tp) || h.name === tp.name)));
    // the choice opens above its „+“ (below when there is no room) and goes along with it (core/anchor.js)
    let pickBtn = null;
    function add(e) {
      if (pick.value) { pick.value = null; return; }
      pickBtn = e.currentTarget;
      pick.value = { left: 0, top: 0 };
      nextTick(() => { const b = pickEl.value && pickEl.value.querySelector('button'); if (b) b.focus(); });
    }
    useAnchor(() => !!pick.value, { anchor: () => pickBtn, pop: pickEl, side: 'above', gap: 4, margin: 4, width: 320,
      set: p => { if (pick.value) pick.value = { left: p.left, top: p.top }; }, close: () => { pick.value = null; } });
    const settings = () => { pick.value = null; openSettings('dev'); };
    async function addTpl(tp) {
      if (busy.value) return;
      busy.value = true; msg.value = '';
      const { id: _id, ...tool } = tp;
      try {
        const r = await api.toolSave({ dir: '{project}', ...tool, args: tool.args || [] }, 'me', '');
        if (r && r.ok) { await loadTools(); msg.value = t((tp.kind === 'shell' || tp.kind === 'board') && !tools.dev ? 'tl.pick.added.dev' : 'tl.pick.added', { name: tp.name }); }
        else msg.value = t('tl.err.' + ((r && r.error) || 'other'), { cmd: tp.cmd || '' });
      } catch { msg.value = t('tl.err.other', { cmd: '' }); }
      busy.value = false;
    }
    async function devOn() {
      if (busy.value) return;
      busy.value = true;
      try { const r = await api.toolsDev(true); if (r && r.ok) { await loadTools(); msg.value = t('tl.dev.on.done'); } else msg.value = t('tl.err.other', { cmd: '' }); } catch { msg.value = t('tl.err.other', { cmd: '' }); }
      busy.value = false;
    }
    async function unhide() { busy.value = true; try { await api.toolsUnhide(); await loadTools(); } catch { /* stays as it is */ } busy.value = false; }
    const away = e => { if (ctx.value && !e.target.closest('.tl-ctx')) close(); if (pick.value && !e.target.closest('.tl-pick') && !e.target.closest('.tl-add')) pick.value = null; };
    // Esc closes the menu on top (core/layers.js), the page's own Esc waits
    useLayer(() => !!ctx.value, close);
    useLayer(() => !!pick.value, () => { pick.value = null; });
    onMounted(() => { document.addEventListener('pointerdown', away); addEventListener('blur', close); });
    onBeforeUnmount(() => { document.removeEventListener('pointerdown', away); removeEventListener('blur', close); });
    return { t, tools, rows, runsAny, runsOn, waits, open, on, msg, add, pick, pickEl, busy, locked, tpls, settings, addTpl, devOn, unhide, shown: open_, fold, ctx, ctxEl, menu, close, openFrom, another, outsideOf, asWindow };
  },
  template: `
  <div class="tl-list" :class="{ shut: !shown && !thin, thin }" data-trinity="tools.list">
    <div v-if="shown || thin" class="tl-rows">
    <button v-for="x in rows" :key="x.id" type="button" class="tl-row" :data-trinity="'tools.' + x.id" :class="{ on: on(x) }" :title="thin ? x.name : x.kind === 'extern' ? t('tl.extern.title', { name: x.name }) : x.kind === 'board' ? t('tb.list.title') : x.name" @click="open(x)" @contextmenu.prevent="menu($event, x)">
      <span class="tl-ic" aria-hidden="true">{{ t('tl.ic.' + x.kind) }}</span>
      <span class="tl-nm">{{ x.name }}</span>
      <template v-if="x.kind === 'board'">
        <i v-if="waits(x)" class="kb-st s-wait" :aria-label="t('tb.st.wait')"></i>
        <small v-if="runsOn(x.id).length" class="tl-meta">{{ runsOn(x.id).length }}</small>
      </template>
      <i v-else-if="runsAny(x.id)" class="tl-dot" :aria-label="t('tl.running')"></i>
      <small v-if="x.kind === 'extern'" class="tl-meta">{{ t('tl.outsideShort') }}</small>
    </button>
    <p v-if="tools.ready && !rows.length" class="tf-empty ue-none">{{ t('tl.none') }}</p>
    <p v-if="msg" class="hintline aic-pad" role="status">{{ msg }}</p>
    </div>
    <Teleport to="body">
      <div v-if="ctx" ref="ctxEl" class="tl-menu tl-ctx" role="menu" :aria-label="ctx.tool.name" :style="{ left: ctx.x + 'px', top: ctx.y + 'px' }">
        <button type="button" role="menuitem" @click="openFrom(ctx.tool)"><span>{{ ctx.tool.kind === 'extern' ? t('tl.rc.start') : t('tl.rc.open') }}</span></button>
        <template v-if="ctx.tool.kind === 'shell'">
          <button type="button" role="menuitem" @click="another(ctx.tool)"><span>{{ t('tl.rc.new') }}</span></button>
          <button type="button" role="menuitem" @click="outsideOf(ctx.tool)"><span>{{ t('tl.outside') }}</span></button>
        </template>
        <button v-if="ctx.tool.kind !== 'extern'" type="button" role="menuitem" data-trinity="tools.window" @click="asWindow(ctx.tool)"><span>{{ t('win.as') }}</span><small aria-hidden="true">↗</small></button>
      </div>
      <div v-if="pick" ref="pickEl" class="tl-menu tl-ctx tl-pick" role="dialog" :aria-label="t('tl.add')" :style="{ left: pick.left + 'px', top: pick.top + 'px' }" data-trinity="tools.pick">
        <div class="tl-pick-h"><b>{{ t('tl.add') }}</b><button class="link" type="button" data-trinity="tools.settings" @click="settings">{{ t('tl.pick.settings') }} ›</button></div>
        <div v-if="locked.length && !tools.dev" class="tl-pick-dev">
          <span class="tl-pick-l">{{ t('tl.pick.locked') }}</span>
          <span class="tl-pick-names">{{ locked.map(x => x.name).join(' · ') }}</span>
          <small>{{ t('tl.pick.locked.why') }}</small>
          <span><button class="btn primary" type="button" :disabled="busy" @click="devOn">{{ t('tl.pick.devon') }}</button></span>
        </div>
        <template v-if="tools.hidden && tools.hidden.length">
          <span class="tl-pick-l">{{ t('tl.pick.hidden') }}</span>
          <button type="button" :disabled="busy" @click="unhide"><span>{{ tools.hidden.map(h => h.name).join(' · ') }}</span><small>{{ t('tl.unhide') }}</small></button>
        </template>
        <span class="tl-pick-l">{{ t('tl.pick.tpls') }}</span>
        <button v-for="tp in tpls" :key="tp.kind + tp.name" type="button" :disabled="busy" @click="addTpl(tp)"><span><span class="tl-ic" aria-hidden="true">{{ t('tl.ic.' + tp.kind) }}</span> {{ tp.name }}</span><small>{{ t('tl.kind.' + tp.kind) }}</small></button>
        <p v-if="!tpls.length" class="hintline">{{ t('tl.pick.alltaken') }}</p>
        <button type="button" @click="settings"><span>{{ t('tl.pick.own') }}</span><small aria-hidden="true">›</small></button>
      </div>
    </Teleport>
    <div v-if="!thin" class="aic-g tl-g">
      <button type="button" class="tl-fold" :aria-expanded="String(shown)" data-trinity="tools.fold" @click="fold"><i aria-hidden="true"></i>{{ t('tl.title') }}<small v-if="!shown && rows.length">{{ rows.length }}</small></button>
      <button type="button" class="tl-add" :aria-label="t('tl.add')" :title="t('tl.add')" :aria-expanded="String(!!pick)" data-trinity="tools.add" @click="add">+</button>
    </div>
  </div>`,
};
