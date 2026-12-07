import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app, show } from '../core/store.js';
import { room } from '../core/room.js';
import { chat, setMini, setWin } from '../core/chat.js';
import { faceStore } from '../core/face.js';
import { screen } from '../core/screen.js';
import AiChat from './AiChat.js';

/**
 * The chat window (C5, prototype entwicklung/design/trinity-mini.html, artifact 6UmeWn7b5B9DVCj5XMzkRF):
 * one window for the chat with Trinity.
 *   small   floats on every page; dragged by its top, resized at every edge and corner, ⤢ makes it the
 *           Trinity tab, ✕ closes it
 *   big     the Trinity tab: it covers the page next to the side bar (the place Home keeps free, .aic-host);
 *           „Als Mini-Chat" bottom right makes it small again and goes back to where you were
 * Between the two it grows and shrinks, and Trinity flies along as a cloud; while it is dragged she is a cloud
 * (face.place hold) and builds up again where it is let go. Sizes come from setup/face/defaults.json → window.
 * Three layers: the window's background (.cw-bg), her canvas (.cw-face), the window's content (.cw): what one works
 * with lies above her points; big she stays inside the conversation, not over the list beside it.
 * Small with messages she steps back (window.room "back"): faint (window.faint %) behind the text, fully there again
 * while she thinks or answers and in voice mode.
 */
const EDGES = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

export default {
  components: { AiChat },
  props: { big: { type: Boolean, default: false } },
  setup(props) {
    const win = ref(null), cv = ref(null), inner = ref(null);
    const W = () => ({ w: 451, h: 625, r: 18, faceS: 230, blur: 0, minW: 300, minH: 380, room: 'back', faint: 60, ...(faceStore.window || {}) });
    // on large screens the page is zoomed (screen.js): measured pixels and the window's size are divided by it
    // before they become CSS lengths, else the window sits too low and her canvas is bigger than the card
    const z = () => screen.zoom || 1;
    const vw = () => innerWidth / z(), vh = () => innerHeight / z();
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const barH = () => { const b = document.querySelector('.bar'); return b ? b.getBoundingClientRect().bottom / z() : 48; };

    // the small window: where the person left it, else bottom right
    function small() {
      const d = W(), c = chat.win || {};
      // On phones (especially in landscape) the available viewport may be smaller than
      // the configured desktop minimum. Lower the minimum there instead of placing part
      // of the chat outside the screen.
      const maxW = Math.max(1, vw() - 16), maxH = Math.max(1, vh() - barH() - 16);
      const minW = Math.min(d.minW, maxW), minH = Math.min(d.minH, maxH);
      const w = clamp(c.w || d.w, minW, maxW), h = clamp(c.h || d.h, minH, maxH);
      const x = clamp(Number.isFinite(c.x) ? c.x : vw() - 16 - w, 8, Math.max(8, vw() - w - 8));
      const y = clamp(Number.isFinite(c.y) ? c.y : vh() - 16 - h, barH() + 8, Math.max(barH() + 8, vh() - h - 8));
      return { x, y, w, h };
    }
    // the big window: the page's place for the chat
    const hostRect = ref(null);
    function measure() { const el = document.querySelector('.aic-host'); const r = el && el.getBoundingClientRect(); hostRect.value = r && r.width ? { x: r.left / z(), y: r.top / z(), w: r.width / z(), h: r.height / z() } : null; }
    const live = ref(null);   // the rect while dragging or resizing
    measure();                // Home is drawn already: big starts in its place, not in the small one
    const still = ref(true);  // no growing on the first frame
    const rect = computed(() => (props.big && hostRect.value) || live.value || small());
    const style = computed(() => { const r = rect.value, d = W(); return { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', '--cw-r': d.r + 'px', '--cw-blur': d.blur + 'px' }; });

    // her: the chat inside lays her out; the window tells it when to fly as a cloud
    const relayout = opts => { const c = inner.value; if (c && c.relayout) c.relayout(opts); };
    let flight = 0, flying = false;
    function cloudTo(ms = 480) {
      const id = ++flight, until = performance.now() + ms;
      flying = true;
      const step = () => { if (id !== flight) return; const done = performance.now() >= until; relayout({ ball: true, hold: !done }); if (!done) requestAnimationFrame(step); else flying = false; };
      requestAnimationFrame(step);
    }
    watch(() => props.big, () => { measure(); nextTick(() => cloudTo()); });
    // the page's place is known only once Home has drawn it, and it changes with the window: she follows
    watch(hostRect, (r, was) => { if (props.big && r && (!was || r.x !== was.x || r.y !== was.y || r.w !== was.w || r.h !== was.h)) nextTick(() => cloudTo()); });
    // when the window has finished growing or shrinking, she stands where it ended
    const settled = e => { if (e.target === win.value && ['width', 'height', 'left', 'top'].includes(e.propertyName)) relayout(); };

    // dragging by the top: the window follows the pointer, she is a cloud until it is let go
    const dragging = ref(false), resizing = ref(false);
    let start = null;
    function dragStart(e) {
      if (e.button !== 0 || props.big || e.target.closest('button')) return;
      const r = small();
      start = { kind: 'move', x: e.clientX, y: e.clientY, r, id: e.pointerId, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    function resizeStart(e, edge) {
      if (e.button !== 0 || props.big) return;
      e.stopPropagation();
      start = { kind: 'size', edge, x: e.clientX, y: e.clientY, r: small(), id: e.pointerId, moved: true };
      e.currentTarget.setPointerCapture(e.pointerId); resizing.value = true;
    }
    function onMove(e) {
      if (!start || e.pointerId !== start.id) return;
      const dx = (e.clientX - start.x) / z(), dy = (e.clientY - start.y) / z(), r0 = start.r, d = W();
      if (start.kind === 'move') {
        if (!start.moved && Math.hypot(dx, dy) < 5) return;
        start.moved = true; dragging.value = true;
        live.value = { ...r0, x: clamp(r0.x + dx, 8, vw() - r0.w - 8), y: clamp(r0.y + dy, barH() + 8, vh() - r0.h - 8) };
        nextTick(() => relayout({ ball: true, hold: true }));   // her canvas moves with the window: she keeps up with it
        return;
      }
      // the side that is pulled moves, the other one stays; never smaller than minW × minH, never off the window
      const ed = start.edge;
      let { x, y, w, h } = r0;
      if (ed.includes('e')) w = clamp(r0.w + dx, d.minW, vw() - 8 - r0.x);
      if (ed.includes('s')) h = clamp(r0.h + dy, d.minH, vh() - 8 - r0.y);
      if (ed.includes('w')) { w = clamp(r0.w - dx, d.minW, r0.x + r0.w - 8); x = r0.x + r0.w - w; }
      if (ed.includes('n')) { h = clamp(r0.h - dy, d.minH, r0.y + r0.h - (barH() + 8)); y = r0.y + r0.h - h; }
      live.value = { x, y, w, h };
      nextTick(() => relayout());
    }
    function onEnd(e) {
      if (!start || e.pointerId !== start.id) return;
      const s = start; start = null;
      if (live.value) setWin({ ...live.value });
      live.value = null; dragging.value = false; resizing.value = false;
      if (s.kind === 'move' && s.moved) nextTick(() => relayout({ ball: true }));
    }

    // small ⇄ big
    function toBig() {
      chat.back = app.screen === 'home' ? { screen: 'home', tab: app.homeTab } : { screen: app.screen };
      app.homeTab = 'ai'; show('home');
    }
    function toSmall() {
      setMini(true);
      const b = chat.back && !(chat.back.screen === 'home' && chat.back.tab === 'ai') ? chat.back : { screen: 'home', tab: 'overview' };
      if (b.screen === 'home') { app.homeTab = b.tab; show('home'); } else show(b.screen);
    }
    const faceOn = computed(() => faceStore.settings.on !== false);
    // small with messages she steps back behind the text; while she is busy she is fully there (and a moment after)
    const busy = computed(() => chat.busy || chat.phase === 'speak' || !!(inner.value && inner.value.voiceOn));
    const wantFaint = computed(() => !props.big && W().room !== 'top' && chat.cur.messages.length > 0 && !busy.value);
    const faint = ref(wantFaint.value);
    let faintT = 0;
    watch(wantFaint, v => { clearTimeout(faintT); if (!v) faint.value = false; else faintT = setTimeout(() => { faint.value = true; }, 1200); });
    // while Trinity wakes up after the first setup (TrinityAwake) her own face is there, this one waits hidden
    const faceStyle = computed(() => ({ opacity: app.awake === 'scene' ? 0 : faint.value ? Math.max(0, Math.min(100, +W().faint || 0)) / 100 : 1 }));
    watch(() => chat.focusMini, () => { const c = inner.value; if (c && c.focus) c.focus(); });

    // three layers: the window's background, her canvas, the window's content — so the input, the head and the
    // list lie above her points by themselves. Her canvas is exactly as big as where she may be (small: the card,
    // big: the conversation beside the list) and moves with it, also while it is dragged, grows or shrinks; so she
    // never leaves the window. When the window only moves, she stays behind on screen and flies after it inside
    // it, her points with her (face.shift). (A clip on a canvas over the whole page was too slow.)
    let geoRaf = 0, geoWas = '', geoG = null;
    function geoLoop() {
      const c = cv.value, w = win.value;
      const el = w && (props.big ? w.querySelector('.aic-main') : w), r = el && el.getBoundingClientRect();
      if (c && r && r.width) {
        const g = [r.left, r.top, r.width, r.height].map(Math.round);
        const key = g.join(',');
        if (key !== geoWas) {
          const [x, y, w, h] = g.map(v => v / z());
          Object.assign(c.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }); geoWas = key;
          const i = inner.value;
          if (geoG && g[2] === geoG[2] && g[3] === geoG[3] && i && i.shift) i.shift(g[0] - geoG[0], g[1] - geoG[1]);
          geoG = g;
          if (!dragging.value && !flying) relayout();
        }
      }
      geoRaf = requestAnimationFrame(geoLoop);
    }

    let ro = null;
    const onResize = () => { measure(); nextTick(() => relayout({ instant: true })); };
    onMounted(() => {
      measure();
      requestAnimationFrame(() => requestAnimationFrame(() => { still.value = false; }));
      geoLoop();
      ro = new ResizeObserver(() => { measure(); });
      const host = document.querySelector('.home') || document.body;
      ro.observe(host);
      addEventListener('resize', onResize);
    });
    // the Trinity tab's place appears only after Home rendered it: measure again then
    watch(() => [app.screen, app.homeTab], () => nextTick(measure));
    // the menu folded or Vollbild (core/room.js): the place moves without the window changing size
    watch(() => [room.nav, room.full, room.thin], () => nextTick(() => { measure(); requestAnimationFrame(measure); }));
    onBeforeUnmount(() => { if (ro) ro.disconnect(); removeEventListener('resize', onResize); flight++; cancelAnimationFrame(geoRaf); clearTimeout(faintT); });

    const miniSize = () => W().faceS;
    return { t, win, cv, inner, style, settled, still, dragging, resizing, dragStart, resizeStart, onMove, onEnd, toBig, toSmall, setMini, faceOn, faceStyle, EDGES, miniSize,
      canvasEl: () => cv.value, regionEl: () => win.value };
  },
  template: `
  <div class="cw-bg" :class="{ big, dragging, resizing, still }" :style="style" aria-hidden="true"></div>
  <canvas v-show="faceOn" ref="cv" class="cw-face" :class="{ big }" :style="faceStyle" aria-hidden="true"></canvas>
  <div ref="win" class="cw" :class="{ big, dragging, resizing, still }" :style="style" role="region" :aria-label="t('aic.mini')"
    @pointermove="onMove" @pointerup="onEnd" @pointercancel="onEnd" @transitionend="settled">
    <div v-if="!big" class="cw-head" @pointerdown="dragStart">
      <button class="icon-btn" type="button" :aria-label="t('aic.mini.big')" :title="t('aic.mini.big')" @click="toBig">⤢</button>
      <button class="icon-btn" type="button" :aria-label="t('aic.mini.close')" :title="t('aic.mini.close')" @click="setMini(false)">✕</button>
    </div>
    <AiChat ref="inner" :mini="!big" :canvas="canvasEl" :region="regionEl" :mini-size="miniSize" />
    <template v-if="!big"><span v-for="e in EDGES" :key="e" class="cw-rz" :data-e="e" @pointerdown="resizeStart($event, e)"></span></template>
  </div>
  <button v-if="big" class="cw-shrink" type="button" data-anleitung="trinity.mini" @click="toSmall"><span aria-hidden="true">⤡</span> {{ t('aic.mini.shrink') }}</button>`,
};
