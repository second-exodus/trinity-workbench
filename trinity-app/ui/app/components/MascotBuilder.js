import { reactive, computed, onMounted, onBeforeUnmount, watch, nextTick, ref } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { openSettings } from '../core/store.js';
import { motionOn } from '../core/look.js';
import { mascotNow, loadCompanyMascot } from '../core/mascot.js';
import { makeReady } from '../core/mascot-pictures.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import WorkRoll from './WorkRoll.js';

/**
 * Maskottchen bauen (draft „Eigenes Maskottchen“ Fassung 2, step 4; docs/maskottchen.md): like Block bauen — the page
 * head with „Für alle in der Firma übernehmen“, Name and the connection that draws, then the tiles: „In der Kopfleiste“
 * (the figure walks through a small top bar, stops in the gap and waves) and the five pictures; below the chat
 * „Mit Trinity bauen“. Opened from the box Firmen-Maskottchen on Einstellungen › Aussehen (mascotNow.builder), it lies
 * over the page like ThemeBuild (.ea-sub).
 *
 * The chat: the first message (and an attached logo or sketch) gives the front view; then Trinity draws the side
 * (walk-2) from it, the two steps from side and front, the wave from the front. Later messages change the ticked
 * pictures only (the others stay); every answer names its pictures and can be taken back. Each picture is one call
 * to /api/mascot/draw (engine/lib/mascot-draw.js), so the tiles fill one by one. A tile can also take an own file.
 */
const ORDER = ['front', 'walk-2', 'walk-1', 'walk-3', 'wave'];
const SHOWN = ['walk-1', 'walk-2', 'walk-3', 'front', 'wave'];
const NEEDED = ['walk-1', 'walk-2', 'walk-3', 'front'];
const TYPES = ['image/png', 'image/webp', 'image/jpeg'];
const ERR = { key: 'mb.err.key', refused: 'mb.err.refused', big: 'mb.err.big' };

const readFile = file => new Promise((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(String(r.result));
  r.onerror = fail;
  r.readAsDataURL(file);
});
const picOf = (mime, data) => ({ mime, data, url: 'data:' + mime + ';base64,' + data });

export default {
  components: { WorkRoll },
  setup() {
    const st = reactive({
      name: '', drawers: null, conn: '', pics: {}, now: '', busy: false, stop: false, describe: '',
      chips: Object.fromEntries(ORDER.map(k => [k, true])), log: [], text: '', attach: null, msg: '', bad: false, saving: false, saved: false,
    });
    const scroller = ref(null);
    const dirty = computed(() => !st.saved && (Object.keys(st.pics).length > 0 || st.busy));
    useUnsaved(() => dirty.value);
    onMounted(async () => {
      const r = await api.mascotDrawers().catch(() => ({ drawers: [] }));
      st.drawers = r.drawers || [];
      st.conn = st.drawers[0] ? st.drawers[0].id : '';
    });
    onBeforeUnmount(() => { mascotNow.builder = false; stopWalk(); });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const ready = computed(() => NEEDED.every(n => st.pics[n]) && !!st.name.trim() && !st.busy);
    const title = computed(() => st.name.trim() || t('mb.new'));
    const picName = k => t('fm.pic.' + k);
    const tileState = k => (st.now === k ? 'now' : st.pics[k] ? 'done' : 'empty');

    // ── the chat ──
    async function attach(e) {
      const file = e.target.files && e.target.files[0]; e.target.value = '';
      if (!file) return;
      if (!TYPES.includes(file.type)) return say(t('fm.bad.read'), true);
      if (file.size > 8 * 1024 * 1024) return say(t('mb.err.big'), true);
      const url = await readFile(file);
      st.attach = { mime: file.type, data: url.split(',')[1], url, name: file.name };
    }
    const refOf = k => (st.pics[k] ? { mime: st.pics[k].mime, data: st.pics[k].data } : null);
    // what each new picture follows: the side from the front, the steps from side and front, the wave from the front
    function refsFor(k, changing) {
      const list = changing ? [refOf(k), k === 'front' ? null : refOf('front')]
        : k === 'front' ? [] : k === 'walk-2' || k === 'wave' ? [refOf('front')] : [refOf('walk-2') || refOf('front'), refOf('front')];
      return list.filter(Boolean);
    }
    async function drawOne(k, { wish = '', refs = [], source = false }) {
      st.now = k;
      const r = await api.mascotDraw({ conn: st.conn, kind: k, describe: st.describe, wish, refs, source }).catch(() => ({ ok: false, error: 'unreachable' }));
      st.now = '';
      if (!r.ok) return r;
      st.pics = { ...st.pics, [k]: picOf('image/png', r.png) };
      return r;
    }
    function errorText(r) { return t(ERR[r.error] || 'mb.err.other', { detail: r.detail || '' }); }
    async function send() {
      const text = st.text.trim();
      if ((!text && !st.attach) || st.busy || !st.conn) return;
      const att = st.attach;
      st.log.push({ role: 'user', text, pic: att ? att.url : '' });
      st.text = ''; st.attach = null; st.busy = true; st.stop = false; say('');
      const ans = { role: 'a', text: '', pics: [], before: {}, undone: false };
      await nextTick(); scrollDown();
      try {
        if (!st.pics.front) {
          st.describe = text;
          const r = await drawOne('front', { refs: att ? [{ mime: att.mime, data: att.data }] : [], source: !!att });
          if (!r.ok) { ans.text = errorText(r); ans.error = true; }
          else {
            ans.before = { front: null }; ans.pics = ['front']; ans.text = t('mb.a.front');
            st.chips = Object.fromEntries(ORDER.map(k => [k, k !== 'front']));
          }
        } else {
          const targets = ORDER.filter(k => st.chips[k]);
          if (!targets.length) ans.text = t('mb.a.pick');
          const fresh = targets.every(k => !st.pics[k]);
          for (const k of targets) {
            if (st.stop) { ans.text = t('mb.a.stopped'); break; }
            const changing = !!st.pics[k];
            const before = st.pics[k] || null;
            const r = await drawOne(k, { wish: changing || text ? text : '', refs: refsFor(k, changing) });
            if (!r.ok) { ans.text = errorText(r); ans.error = true; break; }
            ans.before[k] = before; ans.pics.push(k);
          }
          if (!ans.text) ans.text = fresh ? t('mb.a.rest') : t('mb.a.changed', { pics: ans.pics.map(picName).join(', ') });
          if (ans.pics.length) st.chips = Object.fromEntries(ORDER.map(k => [k, false]));
        }
      } finally {
        st.busy = false; st.now = '';
        st.log.push(ans);
        await nextTick(); scrollDown();
      }
    }
    function undo(m) {
      const next = { ...st.pics };
      for (const [k, v] of Object.entries(m.before)) { if (v) next[k] = v; else delete next[k]; }
      st.pics = next; m.undone = true;
    }
    function key(e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } }
    function scrollDown() { if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight; }
    const anyPic = computed(() => Object.keys(st.pics).length > 0);

    // a tile takes an own file instead of the drawn one
    async function replace(k, e) {
      const file = e.target.files && e.target.files[0]; e.target.value = '';
      if (!file) return;
      if (!['image/png', 'image/webp'].includes(file.type)) return say(t('fm.bad.read'), true);
      const url = await readFile(file);
      st.pics = { ...st.pics, [k]: picOf(file.type, url.split(',')[1]) };
    }

    // ── the small top bar: the figure walks in, stops in the gap, waves, walks on ──
    const walk = reactive({ x: -10, pic: 'front', on: false });
    let raf = 0;
    const walkable = computed(() => NEEDED.every(k => st.pics[k]));
    function stopWalk() { cancelAnimationFrame(raf); raf = 0; walk.on = false; }
    function playWalk() {
      stopWalk();
      if (!walkable.value) return;
      if (!motionOn()) { Object.assign(walk, { x: 37, pic: st.pics.wave ? 'wave' : 'front', on: true }); return; }
      const t0 = performance.now(), STOP = 37, SPEED = 9, HOLD = 2.2, END = 110;   // percent of the bar, percent per second
      const tStop = (STOP + 10) / SPEED, cycle = ['walk-1', 'walk-2', 'walk-3', 'walk-2'];
      walk.on = true;
      (function step(now) {
        const s = (now - t0) / 1000;
        if (s < tStop) Object.assign(walk, { x: -10 + s * SPEED, pic: cycle[Math.floor(s * 7.5) % 4] });
        else if (s < tStop + HOLD) {
          const h = s - tStop;
          Object.assign(walk, { x: STOP, pic: h < .35 ? 'walk-2' : h < .7 ? 'front' : h < 1.6 ? (st.pics.wave ? 'wave' : 'front') : h < 1.85 ? 'front' : 'walk-2' });
        } else Object.assign(walk, { x: STOP + (s - tStop - HOLD) * SPEED, pic: cycle[Math.floor(s * 7.5) % 4] });
        if (walk.x < END) raf = requestAnimationFrame(step); else { raf = 0; walk.on = false; }
      })(t0);
    }
    watch(walkable, on => { if (on) playWalk(); });

    // ── done: one size, feet on the lower edge, then for everyone ──
    async function setForAll() {
      if (!ready.value) return say(st.name.trim() ? t('fm.err.files') : t('fm.err.name'), true);
      st.saving = true; say('');
      let r;
      try {
        const imgs = {};
        for (const k of SHOWN) {
          if (!st.pics[k]) continue;
          const img = new Image(); img.src = st.pics[k].url; await img.decode();
          imgs[k] = { img };
        }
        const files = await makeReady(imgs);
        r = await api.platformCompanyMascotSet({ name: st.name.trim(), files }).catch(() => ({ ok: false, error: 'unreachable' }));
      } catch { r = { ok: false, error: 'read' }; }
      st.saving = false;
      if (!r.ok) {
        const d = (r.details || [])[0];
        return say(d === 'same-size' ? t('fm.err.size') : SHOWN.includes(d) ? t('fm.err.pic', { pic: picName(d) }) : r.error === 'not-admin' ? t('fm.err.admin') : t('fm.err.server'), true);
      }
      st.saved = true;
      await loadCompanyMascot();
      mascotNow.notice = t('fm.done', { name: st.name.trim() });
      mascotNow.builder = false;
    }
    async function back() { if (await leaveOk()) mascotNow.builder = false; }
    const connName = computed(() => ((st.drawers || []).find(d => d.id === st.conn) || {}).name || '');
    const toAi = () => openSettings('ai');
    return { t, st, scroller, title, ready, ORDER, SHOWN, picName, tileState, attach, send, undo, key, anyPic, replace, walk, walkable, playWalk, setForAll, back, connName, toAi };
  },
  template: `
  <div class="bb mb" data-trinity="workbench.mascot-builder">
    <div class="page-head ue-bbhead">
      <button class="link back-link" type="button" @click="back"><span aria-hidden="true">‹</span> {{ t('settings.nav.look') }}</button>
      <div class="pd-top">
        <div class="ag-head"><h3 class="h">{{ title }}</h3><span class="hintline">{{ t('mb.hint') }}</span></div>
        <span class="pd-acts"><button class="btn primary" type="button" :disabled="!ready || st.saving" @click="setForAll">{{ st.saving ? t('fm.busy') : t('fm.set') }}</button></span>
      </div>
    </div>
    <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
    <div class="bb-meta locks mb-meta">
      <label class="bb-name">{{ t('fm.name') }}<input class="inp b" v-model="st.name" maxlength="40" :placeholder="t('fm.name.ph')"></label>
      <label>{{ t('mb.with') }}<select class="inp" v-model="st.conn" :disabled="!st.drawers || !st.drawers.length || st.busy"><option v-for="d in st.drawers || []" :key="d.id" :value="d.id">{{ d.name }}</option><option v-if="st.drawers && !st.drawers.length" value="">–</option></select></label>
      <div class="mb-tpl"><span>{{ t('mb.tpl') }}</span><b>{{ t('mb.tpl.v') }}</b></div>
    </div>

    <div class="mb-tiles">
      <section class="bb-tile locks mb-tile wide">
        <div class="bb-th"><span class="bb-tn"><b>{{ t('mb.bar') }}</b><small>{{ t('mb.bar.d') }}</small></span></div>
        <div class="mb-bar" aria-hidden="true">
          <span class="mb-chip" style="inset-inline-start: 12px; width: 150px"></span><span class="mb-chip" style="inset-inline-start: 174px; width: 72px"></span>
          <span class="mb-word now" style="inset-inline-start: 44%">Workbench</span><span class="mb-word" style="inset-inline-start: 53%">trinity-internal</span><span class="mb-word" style="inset-inline-start: 64%">trinity-community</span>
          <img v-if="walk.on && st.pics[walk.pic]" :src="st.pics[walk.pic].url" alt="" :style="{ insetInlineStart: walk.x + '%' }">
        </div>
        <div class="bb-tf"><span>{{ walkable ? t('mb.bar.how') : t('mb.bar.wait') }}</span><button v-if="walkable" class="link accent" type="button" @click="playWalk">{{ t('mb.bar.go') }} ›</button></div>
      </section>
      <section v-for="k in SHOWN" :key="k" class="bb-tile locks mb-tile" :class="tileState(k)">
        <div class="bb-th"><span class="bb-tn"><b>{{ picName(k) }}</b><small>{{ k === 'front' || k === 'wave' ? t('fm.front') : t('fm.side') }}{{ k === 'wave' ? '' : ' · ' + t('mb.must') }}</small></span></div>
        <div class="mb-fr">
          <img v-if="st.pics[k]" :src="st.pics[k].url" alt="">
          <span v-else class="mb-empty">{{ tileState(k) === 'now' ? t('mb.t.drawing') : t('mb.t.empty') }}</span>
        </div>
        <div class="bb-tf"><span>{{ tileState(k) === 'now' ? t('mb.t.drawing') : st.pics[k] ? t('mb.t.done') : t('mb.t.wait') }}</span>
          <label class="link accent mb-own">{{ st.pics[k] ? t('mb.t.replace') : t('mb.t.upload') }} ›<input type="file" accept="image/png,image/webp" hidden :disabled="st.busy" @change="replace(k, $event)"></label></div>
      </section>
    </div>

    <div class="locks bc mb-chat">
      <h4>{{ t('mb.chat') }}<span>{{ t('mb.chat.d') }}</span></h4>
      <div v-if="st.log.length" ref="scroller" class="bc-log">
        <template v-for="(m, i) in st.log" :key="i">
          <div v-if="m.role === 'user'" class="aic-u">{{ m.text }}<img v-if="m.pic" class="mb-att" :src="m.pic" alt=""></div>
          <div v-else class="aic-a plain"><div class="aic-body">
            <span class="bc-text" :class="{ err: m.error }">{{ m.text }}</span>
            <span v-if="m.pics.length" class="mb-pics"><img v-for="k in m.pics" :key="k" :src="st.pics[k] ? st.pics[k].url : ''" :alt="picName(k)"></span>
            <span v-if="m.pics.length" class="bc-files"><span class="bc-file"><code>{{ m.pics.map(picName).join(' · ') }}</code> {{ m.undone ? t('mb.undone') : t('mb.drawn') }}</span><button v-if="!m.undone" class="link" type="button" :disabled="st.busy" @click="undo(m)">{{ t('mb.undo') }}</button></span>
          </div></div>
        </template>
        <WorkRoll v-if="st.busy" />
      </div>
      <p v-else class="hintline bc-empty">{{ t('mb.empty') }}</p>
      <div v-if="st.drawers && !st.drawers.length" class="mb-none"><span>{{ t('mb.none') }}</span><button class="btn sm" type="button" @click="toAi">{{ t('mb.none.go') }}</button></div>
      <div v-else class="bc-in">
        <div class="bc-pick" role="group" :aria-label="t('mb.pick')">
          <span>{{ t('mb.pick') }}</span>
          <button v-for="k in SHOWN" :key="k" class="bc-chip" type="button" :aria-pressed="String(st.chips[k])" :disabled="st.busy || !st.pics.front" @click="st.chips[k] = !st.chips[k]">{{ picName(k) }}</button>
          <small>{{ t('mb.pick.d') }}</small>
        </div>
        <div class="aic-comp ue-comp">
          <div v-if="st.attach" class="mb-attach"><img :src="st.attach.url" alt=""><span>{{ st.attach.name }}</span><button class="link" type="button" :aria-label="t('mb.attach.drop')" @click="st.attach = null">✕</button></div>
          <textarea class="aic-ta" v-model="st.text" rows="2" :placeholder="st.pics.front ? t('mb.ph.more') : t('mb.ph.first')" :aria-label="st.pics.front ? t('mb.ph.more') : t('mb.ph.first')" :disabled="!st.conn" @keydown="key"></textarea>
          <div class="aic-row">
            <label class="icon-btn mb-plus" :title="t('mb.attach')" :aria-label="t('mb.attach')">+<input type="file" accept="image/png,image/webp,image/jpeg" hidden :disabled="st.busy" @change="attach"></label>
            <span class="aic-sp"></span>
            <span v-if="connName" class="aic-conn ue-connname">{{ connName }}</span>
            <button v-if="st.busy" class="aic-send" type="button" :aria-label="t('mb.stop')" :title="t('mb.stop')" @click="st.stop = true">■</button>
            <button v-else class="aic-send" type="button" :aria-label="t('mb.send')" :title="t('mb.send')" :disabled="(!st.text.trim() && !st.attach) || !st.conn" @click="send">↑</button>
          </div>
        </div>
      </div>
    </div>
  </div>`,
};
