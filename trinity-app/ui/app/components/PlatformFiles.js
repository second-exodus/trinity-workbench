import { reactive, computed, onMounted, watch, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, browserBase } from '../core/platform.js';
import { useLayer } from '../core/layers.js';
import { Icon } from './Icon.js';

/**
 * internal › Projekt › Dateien (Thema D step 4, T-Z3HC; design entwicklung/design/dateiablage.html; engine/lib/platform-files.js,
 * server A14): the project's file store — what does not belong in the repo. It looks like Workbench › Memory › Assets
 * (components/AssetsView.js, its asv-* classes): chips by kind with counts, tiles with a picture (a video shows its first
 * frame), and on a click the large view with ‹ › — there who may see it (me / team / company), open it in a new tab,
 * copy its company link, delete it. Files come through the workbench's platform routes (/api/platform/file), which have
 * the key — in the browser the platform's bridge runs the same routes.
 * In the preview (no server) made-up files show how it will look.
 */
const KINDS = { image: /^image\//, video: /^video\//, audio: /^audio\//, doc: /^(application\/(pdf|vnd\.|msword)|text\/)/ };
const mb = n => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1).replace('.', ',') + ' GB' : n >= 1024 ** 2 ? Math.round(n / 1024 ** 2) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

export default {
  components: { Icon },
  props: { id: { type: String, required: true } },
  setup(props) {
    const st = reactive({ loading: true, error: '', files: [], used: 0, limit: 0, preview: false, kind: '', busy: '', copied: '', msg: '', sel: null });
    async function load() {
      try {
        // the preview (a per-person choice) shows example files where there is nothing real to show
        const r = await api.platformProjectFiles(props.id, platform.preview);
        if (r.error) st.error = r.error;
        else Object.assign(st, { files: r.files || [], used: r.used || 0, limit: r.limit || 0, preview: !!r.preview, error: '' });
      } catch (e) { st.error = 'unreachable'; }
      st.loading = false;
      if (st.sel) st.sel = st.files.find(f => f.id === st.sel.id) || null;
    }
    onMounted(load);
    watch(() => props.id, load);
    const kindOf = f => Object.keys(KINDS).find(k => KINDS[k].test(f.mime)) || 'other';
    const all = computed(() => [...st.files].sort((a, b) => String(b.at).localeCompare(String(a.at))));
    const counts = computed(() => all.value.reduce((n, f) => { const k = kindOf(f); n[k] = (n[k] || 0) + 1; return n; }, {}));
    const shown = computed(() => all.value.filter(f => !st.kind || kindOf(f) === st.kind));
    const pct = computed(() => (st.limit ? Math.min(100, Math.round(st.used / st.limit * 100)) : 0));
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' }); };
    const dayLong = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    // where the content comes from: through the workbench (it has the key); the preview's examples carry a drawing
    // through the workbench's platform routes (they have the key), the same in the workbench and in the browser
    const src = f => (f.demo ? f.demo : st.preview || !f.link ? '' : browserBase() + '/api/platform/file?url=' + encodeURIComponent(f.link));
    const ext = f => (String(f.name).split('.').pop() || '').toUpperCase();
    function open(f) { st.sel = f; nextTick(() => document.getElementById('pff-full-x')?.focus()); }
    function close() { st.sel = null; }
    function step(by) { const l = shown.value, i = st.sel ? l.findIndex(f => f.id === st.sel.id) : -1; if (i >= 0 && l.length) st.sel = l[(i + by + l.length) % l.length]; }
    useLayer(() => !!st.sel, close);
    function onKey(e) { if (!st.sel || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) return; if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); }
    async function setShare(f, to) {
      if (st.preview) { f.share = to; return; }
      st.busy = f.id; st.msg = '';
      try { const r = await api.platformFileShare(props.id, f.id, to); if (r.ok) f.share = to; else st.msg = t('pff.err'); } catch { st.msg = t('pff.err'); }
      st.busy = '';
    }
    async function remove(f) {
      if (st.preview) { st.files = st.files.filter(x => x !== f); st.sel = null; return; }
      st.busy = f.id; st.msg = '';
      try { const r = await api.platformFileRemove(props.id, f.id); if (r.ok) { st.sel = null; await load(); } else st.msg = t('pff.err'); } catch { st.msg = t('pff.err'); }
      st.busy = '';
    }
    async function copy(f) {
      try { await navigator.clipboard.writeText(f.link || ''); st.copied = f.id; setTimeout(() => { if (st.copied === f.id) st.copied = ''; }, 1600); } catch { /* no clipboard */ }
    }
    return { t, st, all, counts, shown, pct, mb, day, dayLong, src, ext, open, close, step, onKey, setShare, remove, copy, kindOf };
  },
  template: `
  <div class="pff" @keydown="onKey">
    <div class="pff-head">
      <div class="pff-txt"><b>{{ t('pff.title') }}</b><span class="hintline">{{ t('pff.sub') }}</span></div>
      <span v-if="st.limit" class="pff-room"><span class="pff-bar" aria-hidden="true"><i :style="{ width: pct + '%' }"></i></span><small class="hintline">{{ t('pff.room', { used: mb(st.used), limit: mb(st.limit) }) }}</small></span>
    </div>
    <p v-if="st.preview" class="hintline">{{ t('pff.preview') }}</p>
    <p v-if="st.msg && !st.sel" class="err" role="alert">{{ st.msg }}</p>
    <p v-if="st.loading" class="hintline">{{ t('pff.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert">{{ t('pff.err.' + (['missing', 'unreachable'].includes(st.error) ? st.error : 'other')) }}</p>
    <template v-else>
      <div v-if="all.length" class="me-chips"><span class="me-chipset" role="group" :aria-label="t('pff.kinds')">
        <button class="chip" type="button" :aria-pressed="String(!st.kind)" @click="st.kind = ''">{{ t('pff.k.all') }} <i>{{ all.length }}</i></button>
        <button v-for="k in ['image', 'video', 'audio', 'doc', 'other'].filter(k => counts[k])" :key="k" class="chip" type="button" :aria-pressed="String(st.kind === k)" @click="st.kind = k">{{ t('pff.k.' + k) }} <i>{{ counts[k] }}</i></button>
      </span></div>
      <div v-if="shown.length" class="asv-grid">
        <button v-for="f in shown" :key="f.id" type="button" class="asv-tile" :aria-label="f.name" @click="open(f)">
          <span class="asv-thumb">
            <img v-if="f.demo" :src="f.demo" alt="">
            <img v-else-if="kindOf(f) === 'image' && src(f)" :src="src(f)" alt="" loading="lazy" decoding="async">
            <video v-else-if="kindOf(f) === 'video' && src(f)" :src="src(f) + '#t=0.1'" muted preload="metadata" tabindex="-1" aria-hidden="true"></video>
            <span v-else class="asv-icon">{{ ext(f) }}</span>
            <span class="asv-ty">{{ t('pff.k.' + kindOf(f) + '.one') }}</span>
          </span>
          <span class="asv-tt"><b>{{ f.name }}</b>
            <small>{{ mb(f.size) }} · {{ t('pff.by', { name: f.by.name, day: day(f.at) }) }}</small>
            <small>{{ t('pff.s.' + f.share) }}</small></span>
        </button>
      </div>
      <p v-else class="tf-empty framed">{{ all.length ? t('pff.none.kind') : t('pff.none') }}</p>
    </template>

    <!-- the large view, as in Memory › Assets -->
    <div v-if="st.sel" class="asv-full" role="dialog" aria-modal="true" :aria-label="st.sel.name">
      <div class="asv-full-pv">
        <img v-if="st.sel.demo" :src="st.sel.demo" :alt="st.sel.name">
        <img v-else-if="kindOf(st.sel) === 'image' && src(st.sel)" :src="src(st.sel)" :alt="st.sel.name">
        <video v-else-if="kindOf(st.sel) === 'video' && src(st.sel)" :src="src(st.sel)" controls preload="metadata"></video>
        <audio v-else-if="kindOf(st.sel) === 'audio' && src(st.sel)" :src="src(st.sel)" controls preload="metadata"></audio>
        <span v-else class="asv-icon big">{{ ext(st.sel) }}</span>
        <button v-if="shown.length > 1" type="button" class="asv-full-nav l" :aria-label="t('pff.prev')" @click="step(-1)">‹</button>
        <button v-if="shown.length > 1" type="button" class="asv-full-nav r" :aria-label="t('pff.next')" @click="step(1)">›</button>
      </div>
      <div class="asv-full-info">
        <div class="asv-ph"><b>{{ st.sel.name }}</b><button id="pff-full-x" type="button" class="icon-btn" :aria-label="t('lv.close')" :title="t('lv.close')" @click="close"><Icon name="close" /></button></div>
        <dl class="asv-kv">
          <dt>{{ t('asv.f.type') }}</dt><dd>{{ t('pff.k.' + kindOf(st.sel) + '.one') }} · {{ mb(st.sel.size) }}</dd>
          <dt>{{ t('pff.f.by') }}</dt><dd>{{ st.sel.by.name }}, {{ dayLong(st.sel.at) }}</dd>
          <dt>{{ t('pff.f.share') }}</dt><dd><select class="inp pff-share" :value="st.sel.share" :disabled="st.busy === st.sel.id" :aria-label="t('pff.share', { name: st.sel.name })" @change="setShare(st.sel, $event.target.value)">
            <option v-for="s in ['me', 'team', 'company']" :key="s" :value="s">{{ t('pff.s.' + s) }}</option></select></dd>
          <template v-if="st.sel.link"><dt>{{ t('pff.f.link') }}</dt><dd><code>{{ st.sel.link }}</code></dd></template>
        </dl>
        <p v-if="st.msg" class="err" role="alert">{{ st.msg }}</p>
        <div class="row pff-acts">
          <a v-if="src(st.sel) && !st.sel.demo" class="btn" :href="src(st.sel)" target="_blank" rel="noopener">{{ t('pff.open') }}</a>
          <button class="btn" type="button" :disabled="st.preview" @click="copy(st.sel)">{{ st.copied === st.sel.id ? t('pff.copied') : t('pff.copy') }}</button>
          <span class="sp"></span>
          <button class="link" type="button" :disabled="st.busy === st.sel.id" @click="remove(st.sel)">{{ t('pff.remove') }}</button>
        </div>
      </div>
    </div>
  </div>`,
};
