import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { stage, closeStage, continueSketch } from '../core/stage.js';
import { tools, loadTools, openInEditor, readText } from '../core/tools.js';
import { mdToHtml } from '../core/tasks.js';
import { boxOf, linkGeo, linkBox, paintLink, paintLabel } from '../core/sketch.js';
import { loadLook, fontOf, paintRough, ROUGH } from '../core/rough-paint.js';
import DialogShell from './DialogShell.js';

/**
 * Trinity's stage (design entwicklung/design/buehne-fokus.html): a large window over the workbench, one tab
 * per item (core/stage.js, engine/lib/stage.js). A sketch is drawn stroke by stroke in the drawing board's
 * format (with its connections and block names, core/sketch.js) and fitted to the window; slides and text are markdown like the chat; a website is asked first
 * whether it may be shown in a frame (tools.frameOf), else it says so with "Im Browser öffnen".
 * A file from the chat (kind file, core/stage.js showFile): Markdown as a page, other text as text, a PDF in the
 * browser's viewer, anything else to download; a text file can go on in the editor.
 * Esc or ✕ closes; the chat goes on underneath.
 */
const MARK = '<svg viewBox="46 27 164 164" aria-hidden="true"><polygon class="left" points="128,44 53,173.9 87.64,153.9 128,84"/><polygon class="base" points="53,173.9 203,173.9 168.36,153.9 87.64,153.9"/><polygon class="right" points="203,173.9 128,44 128,84 168.36,153.9"/></svg>';
const STEP = 380;   // ms per shape while she draws

export default {
  components: { DialogShell },
  setup() {
    const cv = ref(null), box = ref(null);
    const slide = ref(0), frame = ref({});
    const item = computed(() => stage.items[stage.at] || null);
    const srcOf = x => (x.local ? '/api/assets/file?path=' + encodeURIComponent(x.src) : x.src);
    const md = s => mdToHtml(s, { chat: true });
    const label = x => x.title || t('st.kind.' + x.kind);

    // ── the sketch, drawn stroke by stroke ──
    const token = n => getComputedStyle(document.documentElement).getPropertyValue('--' + n).trim();
    let raf = 0, ro = null;
    // the board's stroke (core/rough-paint.js): handwriting and pen-like lines, or clean
    const font = size => fontOf(size, token);
    const measurer = c => (txt, size) => { c.font = font(size); return c.measureText(txt).width; };
    const finder = all => id => all.find(x => x.id === id && x.t !== 'link');
    function bounds(s, c, all = []) {
      if (s.t === 'link') return linkBox(linkGeo(s, finder(all), measurer(c))) || boxOf(finder(all)(s.a && s.a.id) || { t: 'rect', p: [0, 0, 0, 0] }, measurer(c));
      if (s.t === 'pen') { const xs = s.pts.map(p => p[0]), ys = s.pts.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
      if (s.t === 'text') { c.font = font(s.size); const ls = String(s.s).split('\n'); return [s.x, s.y, s.x + Math.max(...ls.map(l => c.measureText(l).width)), s.y + ls.length * s.size * 1.25]; }
      const [a, b, d, e] = s.p; return [Math.min(a, d), Math.min(b, e), Math.max(a, d), Math.max(b, e)];
    }
    // one shape, `k` = how much of it is there (0…1); the text in its middle comes when the shape is complete
    function paint(c, s, k, all = [], rels = []) {
      if (s.t === 'link') return paintLink(c, s, linkGeo(s, finder(all), measurer(c)), { color: token(s.c) || token('text'), surface: token('surface'), font, rel: rels.find(r => r.id === s.rel) || null, k });
      const tip = paintShape(c, s, k);
      if (s.label && k >= 1) paintLabel(c, s, boxOf(s, measurer(c)), { color: token(s.c) || token('text'), surface: token('surface'), font });
      return tip;
    }
    function paintShape(c, s, k) {
      c.strokeStyle = c.fillStyle = token(s.c) || token('text'); c.lineWidth = s.w; c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath();
      if (s.t === 'pen') { const n = Math.max(2, Math.ceil(s.pts.length * k)); s.pts.slice(0, n).forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); return s.pts[n - 1]; }
      if (s.t === 'text') { c.font = font(s.size); c.textBaseline = 'top'; const all = String(s.s), shown = all.slice(0, Math.ceil(all.length * k)); shown.split('\n').forEach((ln, i) => c.fillText(ln, s.x, s.y + i * s.size * 1.25)); return [s.x + c.measureText(shown.split('\n').pop()).width, s.y + s.size / 2]; }
      if (ROUGH.includes(s.t)) return paintRough(c, s, token(s.c) || token('text'), k);
      const [x1, y1, x2, y2] = s.p;
      if (s.t === 'line' || s.t === 'arrow') {
        const ex = x1 + (x2 - x1) * k, ey = y1 + (y2 - y1) * k;
        c.moveTo(x1, y1); c.lineTo(ex, ey); c.stroke();
        if (s.t === 'arrow' && k >= 1) {
          const a = Math.atan2(y2 - y1, x2 - x1), l = 8 + s.w * 2.5;
          c.beginPath(); c.moveTo(x2, y2); c.lineTo(x2 - l * Math.cos(a - .45), y2 - l * Math.sin(a - .45));
          c.moveTo(x2, y2); c.lineTo(x2 - l * Math.cos(a + .45), y2 - l * Math.sin(a + .45)); c.stroke();
        }
        return [ex, ey];
      }
      if (s.t === 'rect') {
        const l = Math.min(x1, x2), tp = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1), per = 2 * (w + h);
        const pts = [[l, tp], [l + w, tp], [l + w, tp + h], [l, tp + h], [l, tp]];
        let left = per * k, at = pts[0];
        c.moveTo(...pts[0]);
        for (let i = 1; i < pts.length && left > 0; i++) {
          const [ax, ay] = pts[i - 1], [bx, by] = pts[i], seg = Math.hypot(bx - ax, by - ay), f = Math.min(1, left / seg);
          at = [ax + (bx - ax) * f, ay + (by - ay) * f]; c.lineTo(...at); left -= seg;
        }
        c.stroke(); return at;
      }
      const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2, end = -Math.PI / 2 + Math.PI * 2 * k;
      c.ellipse(cx, cy, rx, ry, 0, -Math.PI / 2, end); c.stroke();
      return [cx + rx * Math.cos(end), cy + ry * Math.sin(end)];
    }
    function drawSketch(animate = true) {
      cancelAnimationFrame(raf);
      const x = item.value, el = cv.value, wrap = box.value;
      if (!x || x.kind !== 'sketch' || !el || !wrap) return;
      const r = wrap.getBoundingClientRect(), dpr = devicePixelRatio || 1;
      el.width = Math.round(r.width * dpr); el.height = Math.round(r.height * dpr);
      const c = el.getContext('2d');
      // fit what she drew into the window, with room around it
      const bb = x.shapes.map(s => bounds(s, c, x.shapes)).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
      const pad = 36, sc = Math.min(2, (r.width - pad * 2) / Math.max(1, bb[2] - bb[0]), (r.height - pad * 2) / Math.max(1, bb[3] - bb[1]));
      const ox = (r.width - (bb[2] - bb[0]) * sc) / 2 - bb[0] * sc, oy = (r.height - (bb[3] - bb[1]) * sc) / 2 - bb[1] * sc;
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const t0 = performance.now(), total = x.shapes.length * STEP;
      const frameOnce = now => {
        const done = !animate || reduce ? total : Math.min(total, now - t0);
        c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, r.width, r.height);
        c.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * ox, dpr * oy);
        let tip = null;
        x.shapes.forEach((s, i) => { const k = Math.max(0, Math.min(1, (done - i * STEP) / STEP)); if (k > 0) tip = paint(c, s, k, x.shapes, x.relations || []) || tip; });
        // her pen, while she draws
        if (done < total && tip) { c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = token('accent'); c.beginPath(); c.arc(ox + tip[0] * sc, oy + tip[1] * sc, 5, 0, Math.PI * 2); c.fill(); }
        if (done < total) raf = requestAnimationFrame(frameOnce);
      };
      raf = requestAnimationFrame(frameOnce);
    }

    // ── a file from the chat: what it is decides how it shows ──
    // how: wait · md · text · pdf · other (to download) · gone; edit: the editor can open it; dl: it can be downloaded
    // `of`: the stage item it belongs to — each opening is a new item, so a file is read fresh every time
    // (her proposal and the written file share a path, but not an item)
    const file = ref({ of: null, how: 'wait', text: '', edit: false, dl: false });
    const ext = p => (String(p).match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
    const MAX = 1500000;   // bytes shown as text; a bigger file is downloaded
    async function readFile(x) {
      if (!x || x.kind !== 'file' || file.value.of === x) return;
      const set = v => { if (file.value.of === x) file.value = { of: x, text: '', edit: false, dl: false, ...v }; };
      file.value = { of: x, how: 'wait', text: '', edit: false, dl: false };
      const e = ext(x.path), md = /^(md|markdown|mdx)$/.test(e);
      // a text given along (her proposal, not written yet): shown as it is
      if (typeof x.text === 'string') return set({ how: md ? 'md' : 'text', text: x.text });
      // a text file of the project: read the editor's way (code too, which is no material to download)
      if (e !== 'pdf') { const f = await readText(x.path); if (f) return set({ how: md ? 'md' : 'text', text: f.text, edit: true }); }
      // material (PDF, documents, text outside an editor's folder): through the assets
      try {
        const r = await fetch(x.src);
        if (!r.ok) return set({ how: 'gone' });
        if (e === 'pdf') return set({ how: 'pdf', dl: true });
        const buf = new Uint8Array(await r.arrayBuffer());
        // text: not too big, no NUL byte at the start (binary files have them)
        if (buf.length > MAX || buf.subarray(0, 8000).includes(0)) return set({ how: 'other', dl: true });
        set({ how: md ? 'md' : 'text', text: new TextDecoder().decode(buf), dl: true });
      } catch { set({ how: 'gone' }); }
    }
    async function toEditor(x) { if (await openInEditor(x.path)) closeStage(); }

    // ── a website: may it be framed? ──
    async function check(x) {
      if (!x || x.kind !== 'web' || frame.value[x.url]) return;
      frame.value = { ...frame.value, [x.url]: 'wait' };
      try {
        if (!tools.key) await loadTools();
        const r = await api.toolGet('frame-url', { url: x.url }, tools.key);
        frame.value = { ...frame.value, [x.url]: r.ok ? r.frame : 'ok' };
      } catch { frame.value = { ...frame.value, [x.url]: 'ok' }; }
    }

    watch(() => [stage.open, stage.at, stage.run], () => {
      slide.value = 0;
      if (!stage.open) { cancelAnimationFrame(raf); return; }
      nextTick(() => { drawSketch(true); check(item.value); readFile(item.value); });
    });
    onMounted(() => {
      loadLook();
      ro = new ResizeObserver(() => { if (stage.open && item.value && item.value.kind === 'sketch') drawSketch(false); });
      watch(box, el => { ro.disconnect(); if (el) ro.observe(el); });
    });
    onBeforeUnmount(() => { cancelAnimationFrame(raf); if (ro) ro.disconnect(); });
    const pick = i => { stage.at = i; };
    return { t, stage, item, cv, box, slide, frame, file, toEditor, srcOf, md, label, pick, closeStage, again: () => drawSketch(true), continueSketch, MARK };
  },
  template: `
  <DialogShell v-if="stage.open" :title="t('st.title')" size="tall" :close-label="t('st.close')" @close="closeStage">
    <template #head>
      <span class="abl-stghead"><span class="stg-mark" v-html="MARK"></span><b>{{ t('st.title') }}</b><small v-if="stage.title">{{ t('st.shows', { title: stage.title }) }}</small></span>
    </template>
    <div class="abl-stg">
      <div v-if="stage.items.length > 1" class="vtabs abl-stgtabs" role="tablist">
        <button v-for="(x, i) in stage.items" :key="i" class="vt" type="button" role="tab" :aria-selected="String(stage.at === i)" @click="pick(i)">{{ label(x) }}</button>
      </div>
      <div class="stg-body" v-if="item">
        <div v-if="item.kind === 'sketch'" ref="box" class="stg-board"><canvas ref="cv"></canvas></div>
        <div v-else-if="item.kind === 'slides'" class="stg-deck">
          <article class="stg-slide">
            <h2 v-if="item.slides[slide].title" class="h">{{ item.slides[slide].title }}</h2>
            <div class="stg-md aic-a" v-html="md(item.slides[slide].text)"></div>
          </article>
          <div class="stg-nav">
            <button class="btn" type="button" :disabled="slide === 0" @click="slide--">{{ t('st.prev') }}</button>
            <div class="dots" role="img" :aria-label="t('st.slide', { n: slide + 1, of: item.slides.length })"><i v-for="(s, j) in item.slides" :key="j" :class="{ on: j === slide }"></i></div>
            <button class="btn primary" type="button" :disabled="slide >= item.slides.length - 1" @click="slide++">{{ t('st.next') }}</button>
          </div>
        </div>
        <div v-else-if="item.kind === 'text'" class="stg-page"><div class="stg-md aic-a" v-html="md(item.text)"></div></div>
        <div v-else-if="item.kind === 'web'" class="stg-web">
          <div class="stg-url"><code>{{ item.url }}</code><a class="btn" :href="item.url" target="_blank" rel="noopener noreferrer">{{ t('st.open') }}</a></div>
          <div v-if="frame[item.url] === 'blocked' || frame[item.url] === 'down'" class="tl-noframe" role="status"><p class="p">{{ t('st.web.' + frame[item.url]) }}</p></div>
          <iframe v-else-if="frame[item.url] && frame[item.url] !== 'wait'" :src="item.url" :title="label(item)" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerpolicy="no-referrer"></iframe>
        </div>
        <template v-else-if="item.kind === 'file'">
          <div v-if="file.how === 'md'" class="stg-page"><div class="stg-md aic-a" v-html="md(file.text)"></div></div>
          <div v-else-if="file.how === 'text'" class="stg-page"><pre class="md-code stg-code">{{ file.text }}</pre></div>
          <div v-else-if="file.how === 'pdf'" class="stg-web stg-pdf"><iframe :src="item.src" :title="label(item)"></iframe></div>
          <div v-else class="tl-noframe" role="status"><p class="p">{{ file.how === 'wait' ? t('tasks.loading') : t('st.file.' + file.how, { name: item.title || item.path }) }}</p></div>
        </template>
        <div v-else-if="item.kind === 'image'" class="stg-media"><img :src="srcOf(item)" :alt="label(item)" referrerpolicy="no-referrer"></div>
        <div v-else-if="item.kind === 'video'" class="stg-media"><video :src="srcOf(item)" controls autoplay></video></div>
        <div v-else-if="item.kind === 'audio'" class="stg-media stg-audio"><b>{{ label(item) }}</b><audio :src="srcOf(item)" controls autoplay></audio></div>
      </div>
    </div>
    <template #foot>
        <span class="hintline abl-footleft">{{ t('st.foot') }}</span>
        <button v-if="item && item.kind === 'sketch'" class="btn" type="button" @click="again">{{ t('st.again') }}</button>
        <button v-if="item && item.kind === 'sketch' && stage.chats" class="btn primary" type="button" @click="continueSketch(item)">{{ t('st.continue') }}</button>
        <template v-if="item && item.kind === 'file'">
          <button v-if="file.edit" class="btn" type="button" @click="toEditor(item)">{{ t('st.file.edit') }}</button>
          <a v-if="file.dl" class="btn" :href="item.src" :download="item.path.split('/').pop()">{{ t('st.file.download') }}</a>
        </template>
    </template>
  </DialogShell>`,
};
