import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { chat } from '../core/chat.js';
import { preview, pagesOf, framed, openInTab, closePreview, showPage, keepWidth, go, step, appUrl } from '../core/preview.js';
import { Icon } from './Icon.js';
import LiveCanvas from './LiveCanvas.js';

/**
 * LivePreview — the column beside Trinity's big chat (design entwicklung/design/live-vorschau.html, core/preview.js).
 *   Seiten  a page she wrote in this chat: Vorschau | Code, its versions, neu laden, in den Artifacts ablegen,
 *           im Browser öffnen, groß, schließen. While she writes it shows the page that is coming (code first,
 *           the preview every half second).
 *   Leinwand  every page of the chat side by side in its format (LiveCanvas.js).
 *   App     a small browser for the project's running app: back, forward, reload, the address (localhost only).
 * Head and buttons are the app's own (seg, icon-btn, aic-rbtn, tflt-pop); the grip on the left sets the width.
 */
export default {
  components: { Icon, LiveCanvas },
  setup() {
    const pages = computed(() => pagesOf(chat.cur.messages));
    const page = computed(() => pages.value.find(p => p.name === preview.name) || pages.value[0] || null);
    const writing = computed(() => !!preview.live && (!preview.name || preview.live.name === preview.name || !page.value));
    const verIx = computed(() => (page.value ? (preview.ver < 0 || preview.ver >= page.value.versions.length ? page.value.versions.length - 1 : preview.ver) : -1));
    const html = computed(() => (writing.value ? preview.live.html : page.value ? page.value.versions[verIx.value].html : ''));
    const name = computed(() => (writing.value ? preview.live.name : page.value ? page.value.name : ''));
    // the frame gets the page at most every half second while she writes, at once otherwise
    const shown = ref('');
    let timer = 0, lastAt = 0;
    watch(html, v => {
      const now = Date.now();
      clearTimeout(timer);
      if (!writing.value || now - lastAt > 500) { shown.value = framed(v); lastAt = now; } else timer = setTimeout(() => { shown.value = framed(html.value); lastAt = Date.now(); }, 500 - (now - lastAt));
    }, { immediate: true });
    const reloadKey = ref(0);
    const reload = () => { if (preview.mode === 'app') preview.frame++; else reloadKey.value++; };

    const dd = ref('');
    const flip = k => { dd.value = dd.value === k ? '' : k; };
    const outside = e => { if (dd.value && !e.target.closest?.('.tflt-dd')) dd.value = ''; };
    const esc = e => { if (e.key === 'Escape' && dd.value) dd.value = ''; };
    onMounted(() => { document.addEventListener('click', outside); document.addEventListener('keydown', esc); });
    onBeforeUnmount(() => { document.removeEventListener('click', outside); document.removeEventListener('keydown', esc); clearTimeout(timer); });
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    const pickView = v => { preview.view = v; preview.picked = true; };

    const msg = ref(''), bad = ref(false);
    async function keep() {
      if (!html.value) return;
      try {
        const data = btoa(unescape(encodeURIComponent(html.value)));
        const r = await api.assetUpload({ name: name.value, data, title: name.value.replace(/\.html?$/, '') });
        if (!r.ok) throw new Error(t('pv.keep.err'));
        msg.value = t('pv.keep.done', { path: r.file || name.value }); bad.value = false;
      } catch (e) { msg.value = e.message || t('pv.keep.err'); bad.value = true; }
      setTimeout(() => { msg.value = ''; }, 4000);
    }

    // the address bar of the app
    const addr = ref(preview.url);
    watch(() => preview.url, v => { addr.value = v; });
    const addrBad = ref(false);
    function submitAddr() { addrBad.value = !go(addr.value); }
    function toApp() { preview.mode = 'app'; if (preview.at < 0) submitAddr(); }

    // the grip: dragging sets the width of the column (kept in the browser)
    const el = ref(null);
    function grip(e) {
      if (e.button !== 0) return;
      const host = el.value && el.value.parentElement; if (!host) return;
      const r = host.getBoundingClientRect();
      e.target.setPointerCapture(e.pointerId);
      const move = ev => keepWidth(Math.min(Math.max(320, r.right - ev.clientX), r.width - 420));
      const up = () => { e.target.removeEventListener('pointermove', move); e.target.removeEventListener('pointerup', up); };
      e.target.addEventListener('pointermove', move); e.target.addEventListener('pointerup', up);
    }
    function gripKey(e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const now = preview.width || (el.value ? el.value.getBoundingClientRect().width : 600);
      keepWidth(Math.max(320, now + (e.key === 'ArrowLeft' ? 40 : -40)));
    }
    return { t, preview, pages, page, writing, verIx, html, name, shown, reloadKey, reload, dd, flip, when, pickView, keep, msg, bad, addr, addrBad, submitAddr, toApp, el, grip, gripKey, closePreview, showPage, openInTab, step, appUrl };
  },
  template: `
  <section ref="el" class="pv" :aria-label="t('pv.title')">
    <div class="pv-grip" role="separator" tabindex="0" aria-orientation="vertical" :aria-label="t('pv.width')" :title="t('pv.width')" @pointerdown="grip" @keydown="gripKey"></div>
    <div class="pv-head">
      <span v-if="preview.mode === 'pages'" class="tflt-dd">
        <button class="pv-t" type="button" aria-haspopup="menu" :aria-expanded="String(dd === 'page')" @click="flip('page')">{{ name || t('pv.none.t') }}<i aria-hidden="true">▾</i></button>
        <div v-if="dd === 'page'" class="tflt-pop" role="menu">
          <button v-for="p in pages" :key="p.name" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(page && p.name === page.name)" @click="showPage(p.name); dd = ''"><span class="cbx"></span>{{ p.name }}<em>{{ t('pv.vers.n', { n: p.versions.length }) }}</em></button>
          <div v-if="pages.length" class="tflt-sep"></div>
          <button class="tflt-opt" type="button" role="menuitem" @click="dd = ''; toApp()">{{ t('pv.app') }}<em>localhost</em></button>
        </div>
      </span>
      <b v-else-if="preview.mode === 'canvas'" class="pv-t">{{ t('cvs.title', { n: pages.length }) }}</b>
      <b v-else class="pv-t">{{ t('pv.app') }}</b>
      <span class="sp"></span>
      <span class="seg" role="radiogroup" :aria-label="t('pv.mode')">
        <button type="button" role="radio" :aria-checked="String(preview.mode === 'pages')" @click="preview.mode = 'pages'">{{ t('pv.pages') }}</button>
        <button type="button" role="radio" :aria-checked="String(preview.mode === 'canvas')" @click="preview.mode = 'canvas'">{{ t('cvs.s') }}</button>
        <button type="button" role="radio" :aria-checked="String(preview.mode === 'app')" @click="toApp()">{{ t('pv.app.s') }}</button>
      </span>
      <template v-if="preview.mode === 'pages' && html">
        <span class="seg" role="radiogroup" :aria-label="t('pv.view')">
          <button type="button" role="radio" :aria-checked="String(preview.view === 'preview')" @click="pickView('preview')">{{ t('pv.preview') }}</button>
          <button type="button" role="radio" :aria-checked="String(preview.view === 'code')" @click="pickView('code')">{{ t('pv.code') }}</button>
        </span>
        <span v-if="page && !writing" class="tflt-dd">
          <button class="aic-rbtn" type="button" aria-haspopup="menu" :aria-expanded="String(dd === 'ver')" @click="flip('ver')">{{ t('pv.vers', { n: verIx + 1, m: page.versions.length }) }} ▾</button>
          <div v-if="dd === 'ver'" class="tflt-pop pv-pop-r" role="menu">
            <button v-for="(v, i) in page.versions.slice().reverse()" :key="i" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(page.versions.length - 1 - i === verIx)" @click="preview.ver = page.versions.length - 1 - i; dd = ''"><span class="cbx"></span>{{ t('pv.ver', { n: page.versions.length - i }) }}<em>{{ when(v.at) }}</em></button>
          </div>
        </span>
      </template>
      <button v-if="preview.mode === 'pages' && html" class="icon-btn" type="button" :title="t('pv.reload')" :aria-label="t('pv.reload')" @click="reload"><Icon name="replay" /></button>
      <button v-if="preview.mode === 'pages' && html && !writing" class="icon-btn" type="button" :title="t('pv.keep')" :aria-label="t('pv.keep')" @click="keep"><Icon name="save" /></button>
      <button v-if="preview.mode === 'pages' && html" class="icon-btn" type="button" :title="t('pv.tab')" :aria-label="t('pv.tab')" @click="openInTab(name, html)"><Icon name="open" /></button>
      <a v-if="preview.mode === 'app' && preview.at >= 0" class="icon-btn" :href="preview.url" target="_blank" rel="noopener noreferrer" :title="t('pv.tab')" :aria-label="t('pv.tab')"><Icon name="open" /></a>
      <button class="icon-btn" type="button" :aria-pressed="String(preview.big)" :title="t(preview.big ? 'pv.small' : 'pv.big')" :aria-label="t(preview.big ? 'pv.small' : 'pv.big')" @click="preview.big = !preview.big"><Icon name="windows" /></button>
      <button class="icon-btn" type="button" :title="t('pv.close')" :aria-label="t('pv.close')" @click="closePreview"><Icon name="close" /></button>
    </div>

    <LiveCanvas v-if="preview.mode === 'canvas'" />
    <template v-else-if="preview.mode === 'app'">
      <form class="pv-addr" @submit.prevent="submitAddr">
        <button class="icon-btn" type="button" :disabled="preview.at <= 0" :title="t('pv.back')" :aria-label="t('pv.back')" @click="step(-1)"><Icon name="chevron-left" /></button>
        <button class="icon-btn" type="button" :disabled="preview.at >= preview.hist.length - 1" :title="t('pv.fwd')" :aria-label="t('pv.fwd')" @click="step(1)"><Icon name="chevron-right" /></button>
        <button class="icon-btn" type="button" :disabled="preview.at < 0" :title="t('pv.reload')" :aria-label="t('pv.reload')" @click="reload"><Icon name="replay" /></button>
        <label class="search pv-url" :class="{ bad: addrBad }"><span class="pv-dot" :class="{ off: preview.at < 0 }" aria-hidden="true"></span><input id="pv-url" v-model="addr" :aria-label="t('pv.addr')" :placeholder="t('pv.addr.ph')" autocomplete="off" spellcheck="false" @input="addrBad = false"></label>
      </form>
      <p v-if="addrBad" class="hintline pv-note bad" role="alert">{{ t('pv.addr.bad') }}</p>
      <iframe v-if="preview.at >= 0" :key="'app' + preview.frame" class="pv-frame" :src="preview.url" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" :title="t('pv.app')"></iframe>
      <div v-else class="pv-empty"><b>{{ t('pv.app.none.t') }}</b><p>{{ t('pv.app.none.d') }}</p></div>
    </template>

    <template v-else-if="html">
      <div v-if="preview.view === 'code'" class="pv-code"><pre>{{ html }}<span v-if="writing" class="pv-caret" aria-hidden="true"></span></pre></div>
      <iframe v-else :key="'page' + reloadKey" class="pv-frame" :srcdoc="shown" sandbox="allow-scripts allow-modals" :title="name"></iframe>
      <div v-if="writing" class="pv-foot" role="status"><span class="pv-roll" aria-hidden="true"></span>{{ t('pv.writing', { name, n: html.split('\\n').length }) }}</div>
      <div v-else-if="msg" class="pv-foot" :class="{ bad }" role="status">{{ msg }}</div>
    </template>
    <div v-else class="pv-empty"><b>{{ t('pv.none.t') }}</b><p>{{ t('pv.none.d') }}</p></div>
  </section>`,
};
