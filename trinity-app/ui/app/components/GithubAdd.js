import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { inBrowser } from '../core/platform.js';
import DialogShell from './DialogShell.js';

/**
 * „+ Von GitHub“ in Entdecken (design entwicklung/design/puzzles-beschreibung.html, S3; contract 1.41). An address —
 * a repo, a folder, a file in it, a Marketplace page — Trinity reads what lies there and shows it: what it is, from
 * whom, the licence, the skill check. A skill with a free licence is taken into the brain of this project with its
 * licence file (engine/lib/github-source.js take); everything else becomes a reference in the catalogue: a card that
 * points to the source (refer). One dialog for both, the same size; only the box about the licence differs.
 * The AI does the same with trinity_internal github and trinity_share github-take / github-refer.
 *   <GithubAdd @done="reload" />
 */
export default {
  components: { DialogShell },
  // link: a plain link (Entdecken, at the end of the filter row) instead of a small button
  props: { link: { type: Boolean, default: false } },
  emits: ['done'],
  setup(_, { emit }) {
    const st = reactive({ open: false, url: '', busy: false, found: null, error: '', errName: '', topic: '', topics: [], done: '' });
    const flat = (nodes, depth = 0) => (nodes || []).flatMap(n => [{ id: n.id, name: ' '.repeat(depth) + (n.name || n.id) }, ...flat(n.children, depth + 1)]);
    async function open() {
      Object.assign(st, { open: true, url: '', busy: false, found: null, error: '', topic: '', done: '' });
      try { st.topics = flat((await api.platformTopics()).topics); } catch { st.topics = []; }
    }
    async function read(url = st.url) {
      st.url = url; st.busy = true; st.error = ''; st.found = null; st.done = '';
      try { const r = await api.githubRead(url.trim()); if (r.ok) st.found = r; else st.error = r.error || 'unreachable'; }
      catch { st.error = 'unreachable'; }
      st.busy = false;
    }
    // what may be done, and why not take: in the words of the dialog
    const why = computed(() => {
      const f = st.found;
      if (!f) return '';
      if (f.may === 'take') return 'take';
      if (f.kind !== 'skill') return 'kind';
      if (f.check && f.check.result === 'stop') return 'stop';
      if (f.tooBig) return 'big';
      if (f.copyleft) return 'copyleft';
      return f.license ? 'unclear' : 'none';
    });
    const canTake = computed(() => why.value === 'take' && !inBrowser());
    const licenseText = f => (!f.license ? t('ghd.license.none') : f.free ? f.license.id : t('ghd.license.unclear', { name: f.license.name }));
    function checkText(f) {
      if (!f.check) return '—';
      if (f.check.result === 'stop') return t('ghd.check.stop', { why: f.check.secrets ? t('ghd.check.secret') : t('ghd.check.script') });
      return f.check.notes === 0 ? t('ghd.check.ok') : f.check.notes === 1 ? t('ghd.check.one') : t('ghd.check.notes', { n: f.check.notes });
    }
    const err = (code, vars = {}) => { const k = 'ghd.err.' + code; const s = t(k, vars); return s === k ? t('ghd.err.other', { code }) : s; };
    async function take() {
      st.busy = true; st.error = '';
      try {
        const r = await api.githubTake(st.found.url);
        if (r.ok) { st.done = t('ghd.done.take', { name: r.name, path: r.path }); emit('done'); }
        else { st.error = r.error || 'unreachable'; st.errName = r.name || ''; }
      } catch { st.error = 'unreachable'; }
      st.busy = false;
    }
    async function refer() {
      if (!st.topic) { st.error = 'topic'; return; }
      st.busy = true; st.error = '';
      try {
        const r = await api.githubRefer(st.found.url, st.topic);
        if (r.ok) { st.done = r.ref && r.ref.state === 'open' ? t('ghd.done.open') : t('ghd.done.refer'); emit('done'); }
        else st.error = r.error || 'unreachable';
      } catch { st.error = 'unreachable'; }
      st.busy = false;
    }
    return { st, t, open, read, why, canTake, licenseText, checkText, err, take, refer, inBrowser };
  },
  template: `
  <button type="button" :class="link ? 'link ghd-link' : 'btn sm'" @click="open">{{ t('ghd.open') }}</button>
  <DialogShell v-if="st.open" :title="t('ghd.title')" size="md" @close="st.open = false">
    <div class="ghd">
      <label class="psd-field"><span>{{ t('ghd.url') }}</span>
        <span class="ghd-urlrow"><input v-model="st.url" class="inp" type="url" :placeholder="t('ghd.url.ph')" :aria-label="t('ghd.url')" @keydown.enter.prevent="st.url.trim() && read()"><button type="button" class="btn sm" :disabled="st.busy || !st.url.trim()" @click="read()">{{ t('ghd.read') }}</button></span>
      </label>
      <p v-if="st.busy && !st.found" class="hintline" role="status">{{ t('ghd.reading') }}</p>
      <template v-if="st.found">
        <div class="ghd-kv">
          <span>{{ t('ghd.found') }}</span><span>{{ t('ghd.k.' + st.found.kind) }} <b>{{ st.found.name }}</b><small v-if="st.found.readme" class="hintline"> · {{ t('ghd.withReadme') }}</small></span>
          <span>{{ t('ghd.from') }}</span><span><a :href="st.found.source" target="_blank" rel="noopener noreferrer">{{ st.found.owner }}/{{ st.found.repo }} ↗</a></span>
          <span>{{ t('ghd.license') }}</span><span :class="{ 'ghd-bad': !st.found.free }">{{ licenseText(st.found) }}</span>
          <span>{{ t('ghd.check') }}</span><span :class="{ 'ghd-bad': st.found.check && st.found.check.result === 'stop' }">{{ checkText(st.found) }}</span>
        </div>
        <p v-if="st.found.description" class="ghd-desc">{{ st.found.description }}</p>
        <div class="ghd-may" :class="why === 'take' ? 'ok' : 'ref'" role="status">{{ t('ghd.may.' + why) }}<template v-if="why === 'take' && inBrowser()"> {{ t('ghd.wbonly') }}</template></div>
        <div v-if="st.found.skills && st.found.skills.length" class="ghd-skills">
          <span class="hintline">{{ t('ghd.skills') }}</span>
          <span class="ghd-chips"><button v-for="s in st.found.skills" :key="s.path" type="button" class="chip" :disabled="st.busy" @click="read(s.url)">{{ s.name }}</button></span>
        </div>
        <label v-if="!canTake" class="psd-field"><span>{{ t('ghd.topic') }}</span>
          <select v-model="st.topic" class="inp" :aria-label="t('ghd.topic')"><option value="" disabled>{{ t('ghd.topic.ph') }}</option><option v-for="x in st.topics" :key="x.id" :value="x.id">{{ x.name }}</option></select>
        </label>
      </template>
      <p v-if="st.error" class="err" role="alert">{{ err(st.error, { name: st.errName }) }}</p>
      <p v-if="st.done" class="note" role="status">{{ st.done }}</p>
    </div>
    <template #foot>
      <button class="btn" type="button" @click="st.open = false">{{ st.done ? t('ds.close') : t('ghd.cancel') }}</button>
      <template v-if="st.found && !st.done">
        <button v-if="canTake" class="btn primary" type="button" :disabled="st.busy" @click="take">{{ t('ghd.take') }}</button>
        <button v-else class="btn primary" type="button" :disabled="st.busy" @click="refer">{{ t('ghd.refer') }}</button>
      </template>
    </template>
  </DialogShell>`,
};
