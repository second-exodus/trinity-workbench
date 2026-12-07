import { reactive, computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, makeThumb, photoUrl, reloadFaces, loadConnection, inBrowser, browserBase } from '../core/platform.js';
import { useUnsaved } from '../core/leave.js';
import { tone, initials } from '../core/people.js';
import DialogShell from './DialogShell.js';
import PlatformError from './PlatformError.js';
import StateLine from './StateLine.js';

/**
 * trinity-internal › Einstellungen › Mein Profil (contract 1.33, design entwicklung/design/internal-zugang-profil.html,
 * part 3). Everything about one's own profile in one place, with a preview of how the others see it:
 *   picture      cropped and saved after confirmation (drawn at most 480 px in the browser); without one
 *                the circle with initials
 *   @handle      the fixed name from the company account (or from joining), shown, never changed here
 *   displayName  one's own name; it is how one appears everywhere (chat, calls, news); empty = the account's name
 *   bio          "Was ich mache", one line on the card in Personen (160)
 *   about        "Über mich" on one's page (2000), only while the profile is on
 *   trades       the Gewerke (D), git addresses (J, kept on this machine, the server gets hashes), visible
 * Everything but the picture waits for Speichern; leaving with changes asks first (core/leave.js).
 * 1.34 "Angemeldet": where one is signed in (this workbench, other machines with their date), signing another one out,
 * and "Überall abmelden" (asks once; afterwards the part shows its connection to sign in again).
 * 1.35: browser sessions are listed as Browser; "Im Browser anmelden" opens trinity-internal in the browser with a
 * one-time link (five minutes), signed in as oneself.
 */
const MAX = { display: 60, bio: 160, about: 2000 };
const MIME = { webp: 'image/webp', jpg: 'image/jpeg' };

export default {
  components: { DialogShell, PlatformError, StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', me: null, trades: [], f: null, addrsDirty: false, busy: false, failed: '', saved: false, pic: '', picBusy: false, picFailed: '' });
    const file = ref(null);
    const crop = reactive({ url: '', w: 0, h: 0, zoom: 1, x: 0, y: 0 });
    const side = computed(() => Math.min(crop.w, crop.h) / crop.zoom);
    const clamp = (value, limit) => Math.min(limit, Math.max(0, value));
    const moveCrop = (x, y) => {
      crop.x = clamp(x, crop.w - side.value);
      crop.y = clamp(y, crop.h - side.value);
    };
    const cropStyle = computed(() => ({
      width: (100 * crop.w / side.value) + '%',
      height: (100 * crop.h / side.value) + '%',
      left: (-100 * crop.x / side.value) + '%',
      top: (-100 * crop.y / side.value) + '%',
    }));
    function zoomCrop(value) {
      const oldSide = side.value;
      crop.zoom = Math.round(clamp(value - 1, 2) * 100) / 100 + 1;
      const shift = (oldSide - side.value) / 2;
      moveCrop(crop.x + shift, crop.y + shift);
    }
    let drag = null;
    function grab(e) {
      if (st.picBusy || drag || e.button !== 0) return;
      e.preventDefault();
      const el = e.currentTarget;
      el.focus();
      el.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
    function slide(e) {
      if (drag?.id !== e.pointerId) return;
      const scale = side.value / e.currentTarget.getBoundingClientRect().width;
      moveCrop(crop.x - (e.clientX - drag.x) * scale, crop.y - (e.clientY - drag.y) * scale);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
    function release(e) { if (drag?.id === e.pointerId) drag = null; }
    function cropKey(e) {
      if (st.picBusy || e.altKey || e.ctrlKey || e.metaKey) return;
      const n = side.value / 40;
      switch (e.key) {
        case 'ArrowLeft': moveCrop(crop.x + n, crop.y); break;
        case 'ArrowRight': moveCrop(crop.x - n, crop.y); break;
        case 'ArrowUp': moveCrop(crop.x, crop.y + n); break;
        case 'ArrowDown': moveCrop(crop.x, crop.y - n); break;
        case '+': zoomCrop(crop.zoom + 0.1); break;
        case '-': zoomCrop(crop.zoom - 0.1); break;
        default: return;
      }
      e.preventDefault();
    }
    let pending = '';
    function closeCrop() {
      URL.revokeObjectURL(crop.url);
      URL.revokeObjectURL(pending);
      crop.url = ''; pending = ''; drag = null;
    }
    onBeforeUnmount(closeCrop);
    const blank = me => ({
      displayName: me.displayName || '', bio: me.bio || '', about: me.about || '', visible: !!me.visible,
      trades: Array.isArray(me.trades) ? [...me.trades] : [], addrs: (me.gitAddresses || []).join('\n'),
    });
    async function load() {
      st.loading = true; st.error = '';
      try {
        const [people, trades] = await Promise.all([api.platformPeople(), api.platformTrades().catch(() => ({ trades: [] }))]);
        if (!people.me) { st.error = people.error || 'sign-in'; return; }
        st.me = people.me; st.trades = trades.trades || []; st.f = blank(people.me); st.addrsDirty = false;
      } catch { st.error = 'server'; } finally { st.loading = false; }
    }
    onMounted(load);

    // 1.34: where I am signed in
    const ses = reactive({ list: [], error: '', ask: false, busy: false, linkError: '' });
    async function openBrowser() {
      ses.linkError = '';
      try {
        const r = await api.platformBrowserLink();
        if (r.ok && /^https?:\/\//.test(r.url)) { window.open(r.url, '_blank', 'noopener'); setTimeout(loadSessions, 4000); }
        else ses.linkError = r.error || 'server';
      } catch { ses.linkError = 'server'; }
    }
    async function loadSessions() {
      try { const r = await api.platformSessions(); ses.list = r.ok ? r.sessions : []; ses.error = r.ok ? '' : r.error || 'server'; } catch { ses.error = 'server'; }
    }
    onMounted(loadSessions);
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };
    async function endOne(id) {
      ses.busy = true;
      try { await api.platformSessionEnd(id); } catch { /* the list says what is left */ }
      await loadSessions(); ses.busy = false;
    }
    async function everywhere() {
      ses.busy = true;
      if (inBrowser()) {
        try { await fetch(browserBase() + '/api/v1/me/sessions', { method: 'DELETE' }); } catch { /* the page below asks again */ }
        location.href = browserBase() + '/anmelden';
        return;
      }
      try { await api.platformLeave(true); await loadConnection(); platform.settings = 'connection'; } catch { ses.error = 'server'; }
      ses.busy = false; ses.ask = false;
    }

    const dirty = computed(() => {
      if (!st.f || !st.me) return false;
      const b = blank(st.me);
      return st.f.displayName !== b.displayName || st.f.bio !== b.bio || st.f.about !== b.about || st.f.visible !== b.visible
        || st.f.trades.slice().sort().join() !== b.trades.slice().sort().join() || st.addrsDirty;
    });
    useUnsaved(() => dirty.value);
    const shownName = computed(() => (st.f && st.f.displayName.trim()) || (st.me && st.me.name) || '');
    const picture = computed(() => st.pic || (st.me && st.me.photo ? photoUrl(st.me.id, st.me.photo.hash) : ''));
    const toggleTrade = id => { st.f.trades = st.f.trades.includes(id) ? st.f.trades.filter(x => x !== id) : [...st.f.trades, id]; };
    const tradeName = id => (st.trades.find(x => x.id === id) || { name: id }).name;

    async function save() {
      st.busy = true; st.failed = ''; st.saved = false;
      const body = { displayName: st.f.displayName.trim(), bio: st.f.bio.trim(), about: st.f.about.trim(), visible: st.f.visible, trades: st.f.trades };
      if (st.addrsDirty) body.gitAddresses = st.f.addrs.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
      try {
        const r = await api.platformSaveProfile(body);
        if (!r.ok) st.failed = r.error || 'server';
        else {
          st.me = { ...st.me, ...r.profile, id: st.me.id };
          st.f = blank(st.me); st.addrsDirty = false; st.saved = true;
          reloadFaces();
        }
      } catch { st.failed = 'server'; }
      st.busy = false;
    }
    const discard = () => { st.f = blank(st.me); st.addrsDirty = false; st.failed = ''; };

    // Decode before opening the crop dialog. Replacing an image keeps the current crop until decoding succeeds.
    async function picked(e) {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f || st.picBusy) return;
      st.picFailed = '';
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { st.picFailed = 'type'; return; }
      URL.revokeObjectURL(pending);
      const url = pending = URL.createObjectURL(f);
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
        if (pending !== url) return;
        URL.revokeObjectURL(crop.url);
        Object.assign(crop, { url, w: image.naturalWidth, h: image.naturalHeight, zoom: 1 });
        pending = '';
        moveCrop((crop.w - side.value) / 2, (crop.h - side.value) / 2);
      } catch {
        if (pending !== url) return;
        URL.revokeObjectURL(url);
        pending = '';
        st.picFailed = 'type';
      }
    }
    async function applyCrop() {
      if (st.picBusy || !crop.url) return;
      URL.revokeObjectURL(pending);
      pending = '';
      st.picBusy = true;
      st.picFailed = '';
      try {
        const small = await makeThumb(crop.url, 'image', { x: crop.x, y: crop.y, width: side.value, height: side.value });
        if (!small) { st.picFailed = 'type'; return; }
        const r = await api.platformProfilePhoto({ mime: MIME[small.ext], data: small.data });
        if (!r.ok) { st.picFailed = r.error || 'server'; return; }
        st.me = { ...st.me, photo: r.photo };
        st.pic = 'data:' + MIME[small.ext] + ';base64,' + small.data;
        closeCrop();
        reloadFaces();
      } catch { st.picFailed = 'server'; } finally { st.picBusy = false; }
    }
    async function removePic() {
      st.picBusy = true; st.picFailed = '';
      try {
        const r = await api.platformProfilePhoto({ remove: true });
        if (!r.ok) st.picFailed = r.error || 'server';
        else { const { photo: _p, ...rest } = st.me; st.me = rest; st.pic = ''; reloadFaces(); }
      } catch { st.picFailed = 'server'; }
      st.picBusy = false;
    }
    return { crop, cropStyle, zoomCrop, grab, slide, release, cropKey, closeCrop, applyCrop, inBrowser, openBrowser, ses, day, endOne, everywhere, t, platform, st, file, MAX, dirty, shownName, picture, toggleTrade, tradeName, save, discard, picked, removePic, tone, initials, load };
  },
  template: `
  <div class="locks cn-box mpf">
    <h4>{{ t('mpf.h') }}<span>{{ t('settings.who.me') }}</span></h4>
    <div class="cn-in">
      <StateLine v-if="st.loading" loading />
      <PlatformError v-else-if="st.error" :what="t('mpf.err.load')" :code="st.error" :todo="t('dsp.load.todo')" />
      <div v-else class="mpf-grid">
        <div class="mpf-fields">
          <div class="mpf-f">
            <span class="mpf-l">{{ t('mpf.pic') }}</span>
            <div class="mpf-pic">
              <span class="ppl-av mpf-av" :class="'pfx-k' + tone(st.me.id)"><img v-if="picture" :src="picture" alt=""><span v-else>{{ initials(shownName) }}</span></span>
              <div class="mpf-pic-a">
                <div class="mpf-row">
                  <button type="button" class="btn sm" :disabled="st.picBusy" @click="file.click()">{{ t('mpf.pic.pick') }}</button>
                  <button v-if="picture" type="button" class="link" :disabled="st.picBusy" @click="removePic">{{ t('mpf.pic.remove') }}</button>
                  <input ref="file" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="picked">
                </div>
                <small>{{ st.picBusy ? t('mpf.pic.busy') : t('mpf.pic.note') }}</small>
                <p v-if="st.picFailed && !crop.url" class="err" role="alert">{{ t('mpf.pic.err.' + (['type', 'big'].includes(st.picFailed) ? st.picFailed : 'server')) }}</p>
              </div>
            </div>
          </div>

          <div v-if="st.me.handle" class="mpf-f">
            <span class="mpf-l">{{ t('mpf.handle') }}</span>
            <span class="mpf-handle mono">@{{ st.me.handle }}</span>
            <small>{{ t('mpf.handle.note', { name: st.me.name }) }}</small>
          </div>

          <label class="mpf-f" for="mpf-dn">
            <span class="mpf-l">{{ t('mpf.display') }}</span>
            <input id="mpf-dn" v-model="st.f.displayName" class="inp" :maxlength="MAX.display" :placeholder="st.me.name">
            <small>{{ t('mpf.display.note') }}</small>
          </label>

          <label class="mpf-f" for="mpf-bio">
            <span class="mpf-l">{{ t('mpf.bio') }}</span>
            <input id="mpf-bio" v-model="st.f.bio" class="inp" :maxlength="MAX.bio" :placeholder="t('ppl.bio.ph')">
            <small>{{ t('mpf.bio.note') }}</small>
          </label>

          <label class="mpf-f" for="mpf-about">
            <span class="mpf-l">{{ t('mpf.about') }}</span>
            <textarea id="mpf-about" v-model="st.f.about" class="inp mpf-about" :maxlength="MAX.about" rows="5"></textarea>
            <small class="mpf-count">{{ st.f.about.length }} / {{ MAX.about }}</small>
          </label>

          <div v-if="st.trades.length" class="mpf-f">
            <span class="mpf-l">{{ t('plat.gewerk.mine') }} <small>{{ t('plat.gewerk.several') }}</small></span>
            <div class="pac-groups" role="group" :aria-label="t('plat.gewerk.mine')"><button v-for="g in st.trades" :key="g.id" type="button" class="chip" :aria-pressed="String(st.f.trades.includes(g.id))" @click="toggleTrade(g.id)">{{ g.name }}</button></div>
            <small>{{ t('plat.gewerk.note') }}</small>
          </div>

          <label class="mpf-f" for="mpf-git">
            <span class="mpf-l">{{ t('plat.gitaddr.mine') }}</span>
            <textarea id="mpf-git" v-model="st.f.addrs" class="inp mono" rows="2" spellcheck="false" :placeholder="t('plat.gitaddr.ph')" @input="st.addrsDirty = true"></textarea>
            <small>{{ t('plat.gitaddr.note') }}</small>
          </label>

          <div class="mpf-f mpf-vis">
            <button class="sw" type="button" role="switch" :aria-checked="String(st.f.visible)" :aria-label="t('mpf.visible')" @click="st.f.visible = !st.f.visible"></button>
            <span><b>{{ t('mpf.visible') }}</b><small>{{ st.f.visible ? t('mpf.visible.on') : t('mpf.visible.off') }}</small></span>
          </div>
        </div>

        <aside class="mpf-prev" :aria-label="t('mpf.prev')">
          <div class="eyebrow">{{ t('mpf.prev') }}</div>
          <div class="mpf-card" :class="'pfx-k' + tone(st.me.id)">
            <span class="ppl-av"><img v-if="picture" :src="picture" alt=""><span v-else>{{ initials(shownName) }}</span></span>
            <b>{{ shownName }}</b>
            <small v-if="st.me.handle" class="mono">@{{ st.me.handle }}</small>
            <p v-if="st.f.visible && st.f.bio">{{ st.f.bio }}</p>
            <span v-if="st.f.visible && st.f.trades.length" class="mpf-tr">{{ st.f.trades.map(tradeName).join(' · ') }}</span>
            <small v-if="!st.f.visible" class="mpf-off">{{ t('mpf.prev.off') }}</small>
          </div>
          <div class="mpf-chat" :class="'pfx-k' + tone(st.me.id)">
            <span class="ppl-av sm"><img v-if="picture" :src="picture" alt=""><span v-else>{{ initials(shownName) }}</span></span>
            <span><b>{{ shownName }}</b><br>{{ t('mpf.prev.chat') }}</span>
          </div>
        </aside>
      </div>
      <template v-if="st.f && !st.loading && !st.error">
        <PlatformError v-if="st.failed" :what="t('dsp.fail.save')" :text="t(st.failed === 'git-invalid' ? 'plat.gitaddr.invalid' : 'ppl.err.' + st.failed)" todo="-" />
        <div class="mpf-acts">
          <span v-if="st.saved && !dirty" class="mpf-saved" role="status">{{ t('mpf.saved') }}</span>
          <button type="button" class="btn" :disabled="!dirty || st.busy" @click="discard">{{ t('mpf.discard') }}</button>
          <button type="button" class="btn primary" :disabled="!dirty || st.busy" @click="save">{{ t('mpf.save') }}</button>
        </div>
      </template>
    </div>
  </div>
  <DialogShell v-if="crop.url" :title="t('mpf.pic.crop')" :dismiss="!st.picBusy" @close="closeCrop">
    <div class="mpf-crop-stage" tabindex="0" autofocus role="group" :aria-label="t('mpf.pic.crop')" aria-describedby="mpf-crop-keys"
      @pointerdown="grab" @pointermove="slide" @pointerup="release" @pointercancel="release" @lostpointercapture="release" @keydown="cropKey">
      <img :src="crop.url" :style="cropStyle" alt="" draggable="false">
    </div>
    <p id="mpf-crop-keys" class="hintline">{{ t('mpf.pic.keys') }}</p>
    <div class="mpf-crop-tools">
      <label>{{ t('ag.zoom') }} <input type="range" min="1" max="3" step="0.01" :value="crop.zoom" :disabled="st.picBusy" @input="zoomCrop(Number($event.target.value))"></label>
      <span class="mpf-crop-preview" role="img" :aria-label="t('mpf.prev')"><img :src="crop.url" :style="cropStyle" alt=""></span>
    </div>
    <p v-if="st.picFailed" class="err" role="alert">{{ t('mpf.pic.err.' + (['type', 'big'].includes(st.picFailed) ? st.picFailed : 'server')) }}</p>
    <template #foot>
      <button type="button" class="btn" :disabled="st.picBusy" @click="file.click()">{{ t('mpf.pic.other') }}</button>
      <button type="button" class="btn" :disabled="st.picBusy" @click="closeCrop">{{ t('ds.cancel') }}</button>
      <button type="button" class="btn primary" :disabled="st.picBusy" @click="applyCrop">{{ t(st.picBusy ? 'mpf.pic.busy' : 'fo.apply') }}</button>
    </template>
  </DialogShell>
  <div v-if="!st.loading && !st.error" class="locks cn-box mpf-ses">
    <h4>{{ t('mpf.sess.h') }}<span>{{ t('settings.who.me') }}</span></h4>
    <p v-if="ses.error" class="cn-in hintline">{{ t(ses.error === 'server-old' ? 'mpf.sess.old' : 'mpf.sess.err') }}</p>
    <div v-for="x in ses.list" :key="x.id" class="srow">
      <b>{{ x.kind === 'browser' ? t('mpf.sess.browser') : x.current ? t('mpf.sess.this') : t('mpf.sess.other') }}</b>
      <small>{{ x.since ? t('mpf.sess.since', { date: day(x.since) }) : t('mpf.sess.nodate') }} · <span class="mono">{{ x.id.slice(0, 6) }}</span></small>
      <span v-if="!x.current" class="ep-ctl"><button type="button" class="btn sm" :disabled="ses.busy" @click="endOne(x.id)">{{ t('mpf.sess.end') }}</button></span>
    </div>
    <div v-if="platform.auth !== 'open' && !inBrowser()" class="srow">
      <b>{{ t('mpf.sess.open') }}</b>
      <small>{{ ses.linkError ? t(ses.linkError === 'server-old' ? 'mpf.sess.old' : 'mpf.sess.open.err') : t('mpf.sess.open.d') }}</small>
      <span class="ep-ctl"><button type="button" class="btn sm" @click="openBrowser">{{ t('mpf.sess.open') }}</button></span>
    </div>
    <div class="srow">
      <b>{{ t('mpf.sess.all') }}</b>
      <small>{{ ses.ask ? t('mpf.sess.all.ask') : t('mpf.sess.all.d') }}</small>
      <span v-if="ses.ask" class="ep-ctl"><button type="button" class="link" @click="ses.ask = false">{{ t('pst.cancel') }}</button><button type="button" class="btn sm primary bad" :disabled="ses.busy" @click="everywhere">{{ t('mpf.sess.all') }}</button></span>
      <span v-else class="ep-ctl"><button type="button" class="btn sm" @click="ses.ask = true">{{ t('mpf.sess.all') }}</button></span>
    </div>
  </div>`,
};
