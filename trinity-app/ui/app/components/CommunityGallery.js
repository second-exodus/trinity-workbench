import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { api } from '../core/api.js';
import { community } from '../core/community.js';
import { I18n, t } from '../core/i18n.js';

const MB = 1024 * 1024;
const image = /\.(png|jpe?g|webp|gif)$/i;
const video = /\.(mp4|mov|webm)$/i;
const vtt = /\.vtt$/i;
const pending = row => ['queued', 'processing'].includes(row.state);
const unavailable = { ok: false, error: 'unreachable' };
const communityCall = (action, body) => api.community(action, body).catch(() => unavailable);
const mt = (key, args) => t('cmw.media.' + key, args);

async function transfer(action, params, body) {
  try {
    const json = action === 'begin' || action === 'status';
    const response = await fetch('/api/community/media/' + action + '?' + new URLSearchParams(params), {
      method: 'POST',
      headers: { 'Content-Type': json ? 'application/json' : 'application/octet-stream' },
      body: json ? JSON.stringify(body || {}) : body,
    });
    return await response.json();
  } catch { return unavailable; }
}

function inspectVideo(src, metadata, preview, cleanup) {
  const player = document.createElement('video');
  const done = () => {
    clearTimeout(timer);
    player.onloadedmetadata = player.onloadeddata = player.onerror = null;
    player.removeAttribute('src');
    player.load();
    cleanup();
  };
  let seconds = NaN;
  const failed = () => { metadata(seconds); done(); };
  const timer = setTimeout(failed, 8000);
  player.preload = 'auto';
  player.muted = true;
  player.onloadedmetadata = () => {
    seconds = player.duration;
    metadata(seconds);
  };
  player.onloadeddata = () => {
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 320 / Math.max(player.videoWidth, player.videoHeight));
      canvas.width = Math.max(1, Math.round(player.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(player.videoHeight * scale));
      canvas.getContext('2d').drawImage(player, 0, 0, canvas.width, canvas.height);
      preview(canvas.toDataURL('image/jpeg', 0.82));
    } catch { /* Keep the video placeholder if the frame cannot be drawn. */ }
    done();
  };
  player.onerror = failed;
  player.src = src;
  return done;
}

export default {
  props: { id: { type: String, required: true } },
  emits: ['finish'],
  setup(props, { emit, expose }) {
    const st = reactive({ gallery: null, rows: [], busy: true, error: '', drag: null, result: null });
    const picker = ref(null);
    const urls = new Set();
    const inspections = new Map();
    const captions = new Map();
    let sequence = 0;
    let closed = false;
    let poll;
    const id = props.id;

    function remote(entry) {
      const src = entry.kind === 'video' ? entry.posterSmall || entry.poster : entry.small || entry.url;
      return { ...entry, key: entry.ref, src: src ? new URL(src, community.url).href : '', name: entry.name || entry.path };
    }
    async function refresh(initial = false) {
      const r = await communityCall('gallery', { id });
      if (closed) return false;
      if (!r.ok) { st.error = r.error; return false; }
      st.error = '';
      st.gallery = r;
      if (initial) {
        st.rows = r.media.map(remote);
        st.result = st.rows.find(row => row.result)?.key || null;
      } else {
        const entries = new Map(r.media.map(entry => [entry.ref, entry]));
        for (const row of st.rows) {
          const entry = entries.get(row.ref);
          if (entry) Object.assign(row, { state: entry.state, error: entry.error, src: remote(entry).src || row.src, duration: entry.duration || row.duration });
        }
      }
      return true;
    }
    function watchProgress() {
      clearTimeout(poll);
      if (!closed && st.rows.some(pending)) poll = setTimeout(async () => {
        if (!st.busy) await refresh();
        watchProgress();
      }, 1200);
    }
    async function load() {
      st.busy = true;
      st.error = '';
      await refresh(!st.gallery);
      st.busy = false;
      watchProgress();
    }
    onMounted(load);
    onUnmounted(() => {
      closed = true;
      clearTimeout(poll);
      for (const stop of inspections.values()) stop();
      for (const src of urls) URL.revokeObjectURL(src);
    });

    const totals = computed(() => {
      const added = st.rows.filter(row => !row.ref);
      const used = st.gallery?.used || { bytes: 0, media: 0, videos: 0 };
      return {
        media: used.media + added.length,
        videos: used.videos + added.filter(row => row.kind === 'video').length,
        bytes: used.bytes + added.reduce((sum, row) => sum + row.file.size, 0),
      };
    });
    const limits = computed(() => st.gallery?.limits || {});
    const numbers = computed(() => new Intl.NumberFormat(I18n.state.lang, { maximumFractionDigits: 1 }));
    const clockSeconds = computed(() => new Intl.NumberFormat(I18n.state.lang, { minimumIntegerDigits: 2, useGrouping: false }));
    const number = value => numbers.value.format(value);
    const mb = bytes => number(bytes / MB);
    const clock = seconds => number(Math.floor(seconds / 60)) + ':' + clockSeconds.value.format(Math.floor(seconds % 60));
    function issue(row) {
      if (row.state === 'failed') return { key: 'failure', args: { error: row.error || 'failed' } };
      if (row.subtitleError) return { key: 'failure', args: { error: row.subtitleError } };
      if (row.sendError) return { key: 'failure', args: { error: row.sendError } };
      if (row.ref) return '';
      const l = limits.value;
      const isVideo = row.kind === 'video';
      if ((!isVideo && !image.test(row.name)) || (isVideo && !st.gallery.videos)) return { key: 'type' };
      const max = isVideo ? l.videoMb : l.imageMb;
      if (!row.file.size || row.file.size > max * MB) return { key: 'size', args: { max: number(max) } };
      if (isVideo && row.duration !== null && !Number.isFinite(row.duration)) return { key: 'duration' };
      if (isVideo && row.duration > l.videoSeconds) return { key: 'long', args: { max: number(l.videoSeconds / 60) } };
      if (row.caption?.size > 256 * 1024) return { key: 'vttLimit' };
      if (totals.value.media > l.media) return { key: 'count', args: { max: number(l.media) } };
      if (isVideo && totals.value.videos > l.videos) return { key: 'countVideo', args: { max: number(l.videos) } };
      if (totals.value.bytes > l.puzzleMb * MB) return { key: 'size', args: { max: number(l.puzzleMb) } };
      return '';
    }
    const problem = row => {
      const error = issue(row);
      return error ? mt(error.key, error.args) : '';
    };
    const reading = row => row.kind === 'video' && row.duration === null && !row.ref && !issue(row);
    const blockReason = computed(() => {
      if (!st.gallery) return st.busy ? mt('loading') : mt('blockedLoad');
      if (st.busy) return mt('blockedBusy');
      const error = st.rows.map(issue).find(Boolean);
      if (error) return mt('blocked', { reason: mt(error.key, error.args) });
      if (st.rows.some(reading)) return mt('reading');
      if (st.rows.some(pending)) return mt('processing');
      return '';
    });
    const blocked = computed(() => st.rows.some(row => issue(row) || reading(row) || pending(row)));
    function add(files) {
      if (st.busy || !st.gallery) return;
      for (const file of Array.from(files)) {
        if (vtt.test(file.name) && st.gallery.videos) captions.set(file.name.toLowerCase(), file);
        else {
          const kind = video.test(file.name) ? 'video' : 'image';
          if (kind === 'video' && !st.gallery.videos) continue;
          const src = URL.createObjectURL(file);
          urls.add(src);
          const key = 'local-' + ++sequence;
          const row = reactive({ key, file, kind, name: file.name, src: kind === 'image' ? src : '', objectUrl: src, title: '', duration: null, sound: true });
          st.rows.push(row);
          if (kind === 'video') inspections.set(key, inspectVideo(src,
            seconds => { row.duration = seconds; },
            frame => { row.src = frame; },
            () => inspections.delete(key)));
        }
      }
      for (const row of st.rows.filter(row => row.kind === 'video' && !row.ref)) {
        const stem = row.name.toLowerCase().replace(video, '');
        row.caption = captions.get(stem + '.vtt') || [...captions].find(([name]) => name.startsWith(stem + '.'))?.[1];
      }
    }
    function move(key, index) {
      if (st.busy || index < 0 || index >= st.rows.length) return;
      const old = st.rows.findIndex(row => row.key === key);
      if (old >= 0) st.rows.splice(index, 0, st.rows.splice(old, 1)[0]);
    }
    async function remove(row) {
      if (st.busy) return;
      if (row.ref) {
        st.busy = true;
        const r = await communityCall('gallery-remove', { id, mediaRef: row.ref });
        st.busy = false;
        if (!r.ok) { st.error = r.error; return; }
        st.gallery = r;
      }
      inspections.get(row.key)?.();
      if (row.objectUrl) {
        URL.revokeObjectURL(row.objectUrl);
        urls.delete(row.objectUrl);
      }
      st.dirty = true;
      st.rows.splice(st.rows.indexOf(row), 1);
      if (st.result === row.key) st.result = null;
    }

    function removeCaption(row) {
      captions.delete(row.caption.name.toLowerCase());
      row.caption = null;
      row.subtitleError = '';
    }
    async function sendVideo(row) {
      const up = row.upload ? await transfer('status', { id: row.upload }) :
        await transfer('begin', { id }, { name: row.name, size: row.file.size, sound: row.sound, title: row.title });
      if (!up.ok) return up;
      row.upload = up.id;
      let offset = up.offset;
      let retries = 0;
      while (!closed && Number.isSafeInteger(offset) && offset >= 0 && offset < row.file.size && up.part > 0) {
        const part = await transfer('part', { id: up.id, offset }, row.file.slice(offset, offset + up.part));
        if (part.ok && part.media) return part;
        if (!part.ok && (!Number.isSafeInteger(part.offset) || ++retries > 3)) return part;
        if (part.ok && part.offset <= offset) break;
        offset = part.offset;
        row.progress = offset;
      }
      return { ok: false, error: 'upload-offset' };
    }
    async function save() {
      st.busy = true;
      st.error = '';
      try {
        for (const row of st.rows) {
          if (closed) return;
          if (!row.ref) {
            const sent = row.kind === 'video' ? await sendVideo(row) :
              await transfer('image', { id, name: row.name, title: row.title }, row.file);
            if (!sent.ok) { row.sendError = sent.error; return; }
            Object.assign(row, { ref: sent.media.ref, id: sent.media.id, state: sent.media.state });
            st.gallery.used.media++;
            st.gallery.used.bytes += sent.media.bytes || row.file.size;
            if (row.kind === 'video') st.gallery.used.videos++;
          }

        }
        if (st.rows.length || st.result || st.dirty) {
          const r = await communityCall('gallery-set', {
            id, order: st.rows.map(row => row.ref),
            titles: Object.fromEntries(st.rows.map(row => [row.ref, row.title])),
            result: st.rows.find(row => row.key === st.result)?.ref || null,
          });
          if (!r.ok) { st.error = r.error; return; }
        }
        while (!closed) {
          if (!await refresh()) return;
          if (!st.rows.some(pending)) break;
          await new Promise(resolve => setTimeout(resolve, 1200));
        }
        for (const row of st.rows) {
          if (closed) return;
          if (!row.caption || row.captionSent || row.state === 'failed') continue;
          const sub = await transfer('subtitles', { id: row.id }, row.caption);
          if (!sub.ok) { row.subtitleError = sub.error; return; }
          row.captionSent = true;
        }
        if (!closed && !blocked.value && !st.rows.some(row => row.state === 'review')) emit('finish');
        else if (!closed && !blocked.value) st.saved = true;
      } finally {
        st.busy = false;
        watchProgress();
      }
    }
    function next() {
      if (st.saved) emit('finish');
      else if (!st.busy && !blocked.value) save();
    }
    function retry(row) {
      row.sendError = row.subtitleError = '';
      if (!st.busy && !blocked.value) save();
    }
    expose({ next, busy: computed(() => st.busy), canContinue: computed(() => !blockReason.value), blockReason });
    return { st, picker, totals, limits, mb, number, clock, problem, reading, pending, load, add, move, remove, removeCaption, retry, mt };
  },
  template: `
  <section class="cmw-gallery">
    <p v-if="!st.gallery && st.busy" class="hintline" role="status">{{ mt('loading') }}</p>
    <p v-if="st.error" class="err" role="alert">{{ mt('failure', { error: st.error }) }}
      <button class="btn" type="button" :disabled="st.busy" @click="load">{{ mt('retry') }}</button>
    </p>
    <template v-if="st.gallery">
      <div class="cmw-gallery-list">
      <div v-for="(row, i) in st.rows" :key="row.key" class="cmw-media-row cmw-box" :class="{ 'cmw-media-error': problem(row) }"
           @dragover.prevent @drop.prevent.stop="move(st.drag, i); st.drag = null; st.saved = false">
        <span :draggable="!st.busy" @dragstart="st.drag = row.key; $event.dataTransfer.setData('text/plain', row.key)" @dragend="st.drag = null" aria-hidden="true">⋮⋮</span>
        <span class="cmw-media-thumb" aria-hidden="true">
          <span>{{ row.kind === 'video' ? '▶' : '▧' }}</span>
          <img v-if="row.src && row.brokenSrc !== row.src" :src="row.src" alt="" @error="row.brokenSrc = row.src">
          <span v-if="row.duration > 0 && row.duration < Infinity" class="cmw-media-duration" dir="ltr">{{ clock(row.duration) }}</span>
        </span>
        <div class="cmw-media-details">
          <div class="cmw-media-heading">
            <strong>{{ row.name }}</strong>
            <div class="cmw-media-badges">
              <span v-if="i === 0">{{ mt('cover') }}</span>
              <span v-if="st.result === row.key">{{ mt('result') }}</span>
              <span v-if="row.source === 'repo'" class="repo">{{ mt('repo') }}</span>
            </div>
          </div>
          <small>{{ mt(row.source === 'repo' ? 'repo' : row.ref ? 'upload' : 'toUpload') }} · {{ mt(row.kind) }}
            <template v-if="row.duration > 0 && row.duration < Infinity"> · {{ clock(row.duration) }}</template>
            <template v-if="row.file || row.bytes"> · {{ mb(row.file?.size || row.bytes) }} MB</template>
          </small>
          <small v-if="problem(row)" class="cmw-media-problem" role="alert">{{ problem(row) }}</small>
          <small v-else-if="reading(row)" role="status">{{ mt('reading') }}</small>
          <input v-model="row.title" class="inp" maxlength="200" :aria-label="mt('sentence')" :placeholder="mt('sentence')" :disabled="st.busy" @input="st.saved = false">
          <div class="cmw-media-controls">
            <button type="button" class="btn" :aria-label="mt('up')" :disabled="st.busy || !i" @click="move(row.key, i - 1); st.saved = false">↑</button>
            <button type="button" class="btn" :aria-label="mt('down')" :disabled="st.busy || i === st.rows.length - 1" @click="move(row.key, i + 1); st.saved = false">↓</button>
            <label><input type="checkbox" :checked="st.result === row.key" :disabled="st.busy" @change="st.result = $event.target.checked ? row.key : null; st.saved = false"> {{ mt('result') }}</label>
            <button v-if="row.source !== 'repo'" class="btn" type="button" :disabled="st.busy" @click="remove(row); st.saved = false">{{ mt('remove') }}</button>
          </div>
          <progress v-if="st.busy && row.progress && !row.ref" :value="row.progress" :max="row.file.size" :aria-label="mt('processing')"></progress>
          <small v-if="pending(row)" role="status">{{ mt('processing') }}</small>
          <small v-if="row.state === 'review'" role="status">{{ mt('review') }}</small>
          <button v-if="row.sendError || row.subtitleError" type="button" class="btn" :disabled="st.busy" @click="retry(row)">{{ mt('retry') }}</button>
        </div>
      </div>
      <div class="cmw-media-drop" @dragover.prevent @drop.prevent="add($event.dataTransfer.files); st.saved = false">
        <span>{{ mt(st.gallery.videos ? 'drop' : 'dropImages') }}</span>
        <input ref="picker" type="file" hidden multiple :accept="'.png,.jpg,.jpeg,.webp,.gif' + (st.gallery.videos ? ',.mp4,.mov,.webm,.vtt' : '')" @change="add($event.target.files); $event.target.value = ''; st.saved = false">
        <button type="button" class="btn" :disabled="st.busy" @click="picker.click()">{{ mt('choose') }}</button>
      </div>
      </div>
      <div class="cmw-gallery-info">
      <div class="cmw-box"><b>{{ mt('where') }}</b>
        <ul class="cmw-media-ticks">
          <li><span aria-hidden="true">✓</span><span>{{ mt('whereRepo') }}</span></li>
          <li><span aria-hidden="true">✓</span><span>{{ mt(st.gallery.videos ? 'whereBoth' : 'whereImages') }}</span></li>
          <li><span aria-hidden="true">✓</span><span>{{ mt('wherePrivacy') }}</span></li>
        </ul>
      </div>
      <div class="cmw-box"><b>{{ mt('space') }}</b>
        <div class="cmw-media-counts">
          <strong>{{ mt('used', { media: number(totals.media), max: number(limits.media) }) }}</strong>
          <small v-if="st.gallery.videos">{{ mt('usedVideos', { videos: number(totals.videos), max: number(limits.videos) }) }}</small>
        </div>
        <progress :value="totals.media" :max="limits.media" :aria-label="mt('space')"></progress>
        <small>{{ mt('usedBytes', { bytes: mb(totals.bytes), space: number(limits.puzzleMb) }) }}</small>
      </div>
      <div v-if="st.rows.some(row => row.kind === 'video' && row.file)" class="cmw-box">
        <b>{{ mt('soundAndCaptions') }}</b>
        <div v-for="row in st.rows.filter(row => row.kind === 'video' && row.file)" :key="row.key">
          <label v-if="!row.ref"><input type="checkbox" v-model="row.sound" :disabled="st.busy || !!row.upload"> {{ mt('sound') }} · {{ row.name }}</label>
          <div v-if="row.caption" class="cmw-media-caption">
            <small>{{ mt('caption', { name: row.caption.name }) }}</small>
            <button v-if="!row.captionSent" type="button" class="btn" :disabled="st.busy" @click="removeCaption(row)">{{ mt('remove') }}</button>
          </div>
        </div>
      </div>
      <small v-if="st.gallery.mine?.firstVideoWaits && st.gallery.videos" class="hintline">{{ mt('first') }}</small>
      </div>

    </template>
  </section>`,
};
