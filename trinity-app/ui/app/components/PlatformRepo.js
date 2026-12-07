import { reactive, computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';

/**
 * Projekt › Repo in trinity-internal (F, T-CGPW, design entwicklung/design/repo-lesen.html, contract A13): where the
 * internal reads this project's main repo from. The repo is the truth; the server keeps only a read copy and reads
 * it again on every push (webhook), every 5 minutes and on „Jetzt lesen“. Left: provider, address, branch, access,
 * the webhook; right: the state of the last read. Who may not write in the project sees only the state.
 */
const PROVIDERS = ['github', 'azure-devops', 'gitlab', 'git'];
const ERRORS = ['provider', 'url', 'branch', 'repo-not-allowed', 'vault-read-only', 'not-in-team', 'unreachable', 'internal-not-built', 'missing'];
const errText = c => t(ERRORS.includes(c) ? 'rpx.err.' + c : 'rpx.err.x');

export default {
  // back: the panel opened from the tab Repo's content („Verbindung“), with the way back
  props: { id: { type: String, required: true }, repo: { type: String, default: '' }, back: Boolean },
  emits: ['back', 'changed'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, data: null, error: '', busy: '', msg: '', edit: false, copied: false,
      form: { provider: 'github', url: '', branch: 'main', access: 'company', secret: '', write: 'pr', writeSecret: '' } });
    // writing back as a Pull Request from the start (decided 2026-11-26): nothing lands in the repo without a person's yes
    const firstWrite = provider => (['github', 'gitlab', 'azure-devops'].includes(provider) ? 'pr' : 'off');
    const guess = url => (/github\.com/i.test(url) ? 'github' : /dev\.azure\.com|visualstudio\.com/i.test(url) ? 'azure-devops' : /gitlab/i.test(url) ? 'gitlab' : 'git');
    async function load() {
      st.loading = true; st.error = '';
      try {
        const r = await api.platformRepo(props.id);
        if (r.ok) { st.data = r; if (!r.connected) Object.assign(st.form, { url: props.repo || '', provider: guess(props.repo || ''), branch: 'main', access: 'company', secret: '', write: firstWrite(guess(props.repo || '')), writeSecret: '' }); }
        else st.error = errText(r.error);
      } catch (e) { st.error = e.message; }
      st.loading = false;
    }
    onMounted(load);
    watch(() => props.id, load);
    const connected = computed(() => !!(st.data && st.data.connected));
    // a failed read in plain words: what to do (the guide docs/anleitungen/repo-verbinden.md says it step by step)
    const fix = computed(() => {
      const e = String((st.data && st.data.repo && st.data.repo.state && st.data.repo.state.error) || '');
      if (!e) return '';
      if (/could not read Username|Authentication failed|terminal prompts disabled|\b403\b|\b401\b/i.test(e)) return 'auth';
      if (/certificate/i.test(e)) return 'cert';
      if (/not found|\b404\b/i.test(e)) return 'notfound';
      return '';
    });
    const may = computed(() => !!(st.data && st.data.hookUrl));
    function change() {
      const r = st.data.repo;
      Object.assign(st.form, { provider: r.provider, url: r.url, branch: r.branch, access: r.access, secret: '', write: r.write || 'off', writeSecret: '' });
      st.edit = true;
    }
    async function save() {
      st.busy = 'save'; st.msg = ''; st.error = '';
      try {
        const r = await api.platformRepoSave({ id: props.id, ...st.form });
        if (r.ok) { st.edit = false; st.msg = t('rpx.saved'); await load(); setTimeout(load, 4000); emit('changed'); }
        else st.error = errText(r.error);
      } catch (e) { st.error = e.message; }
      st.busy = '';
    }
    async function readNow() {
      st.busy = 'read'; st.msg = ''; st.error = '';
      try { const r = await api.platformRepoRead(props.id); if (!r.ok && r.error) st.error = errText(r.error); await load(); } catch (e) { st.error = e.message; }
      st.busy = '';
    }
    async function remove() {
      st.busy = 'remove'; st.error = '';
      try { const r = await api.platformRepoRemove(props.id); if (r.ok) { st.edit = false; await load(); emit('changed'); } else st.error = t('rpx.err.x'); } catch (e) { st.error = e.message; }
      st.busy = '';
    }
    async function copyHook() {
      try { await navigator.clipboard.writeText(st.data.hookUrl); st.copied = true; setTimeout(() => { st.copied = false; }, 1500); } catch { /* the field can be selected */ }
    }
    const ago = at => { if (!at) return ''; const m = Math.round((Date.now() - Date.parse(at)) / 60000); return m < 1 ? t('rpx.now') : m < 60 ? t('rpx.min', { n: m }) : m < 1440 ? t('rpx.h', { n: Math.round(m / 60) }) : t('rpx.d', { n: Math.round(m / 1440) }); };
    return { t, st, PROVIDERS, connected, fix, may, change, save, readNow, remove, copyHook, ago, load };
  },
  template: `
  <div class="rpx">
    <button v-if="back" class="link rpx-back" type="button" @click="$emit('back')">‹ {{ t('rpx.back') }}</button>
    <template v-if="!st.loading && !connected"><h3 class="rpx-h">{{ t('rpx.connect.h') }}</h3><p class="p rpx-lead">{{ t('rpx.connect.lead') }}</p></template>
    <p v-else class="p rpx-lead">{{ t('rpx.lead') }}</p>
    <p v-if="st.loading" class="hintline">{{ t('rpx.loading') }}</p>
    <div v-else class="rpx-grid">
      <div v-if="!connected || st.edit" class="locks">
        <h4>{{ t('rpx.repo') }}<span>{{ t('rpx.anywhere') }}</span></h4>
        <div class="srow rpx-row"><b>{{ t('rpx.provider') }}</b>
          <div class="seg" role="radiogroup" :aria-label="t('rpx.provider')"><button v-for="p in PROVIDERS" :key="p" type="button" role="radio" :aria-checked="String(st.form.provider === p)" @click="st.form.provider = p">{{ t('rpx.p.' + p) }}</button></div></div>
        <div class="srow rpx-row"><label for="rpx-url"><b>{{ t('rpx.url') }}</b></label><input id="rpx-url" v-model="st.form.url" class="inp mono" spellcheck="false" placeholder="https://…"></div>
        <div class="srow rpx-row"><label for="rpx-branch"><b>{{ t('rpx.branch') }}</b></label><input id="rpx-branch" v-model="st.form.branch" class="inp mono" spellcheck="false"><small>{{ t('rpx.branch.hint') }}</small></div>
        <div class="srow rpx-row"><b>{{ t('rpx.access') }}</b>
          <div class="seg" role="radiogroup" :aria-label="t('rpx.access')"><button type="button" role="radio" :aria-checked="String(st.form.access === 'company')" @click="st.form.access = 'company'">{{ t('rpx.access.company') }}</button><button type="button" role="radio" :aria-checked="String(st.form.access === 'project')" @click="st.form.access = 'project'">{{ t('rpx.access.project') }}</button></div>
          <small>{{ st.form.access === 'company' ? t('rpx.access.company.hint') : t('rpx.access.project.hint') }}</small>
          <input v-if="st.form.access === 'project'" v-model="st.form.secret" type="password" class="inp mono" autocomplete="off" :placeholder="t('rpx.secret')" :aria-label="t('rpx.secret')"></div>
        <div class="srow rpx-row"><b>{{ t('rpx.write') }}</b>
          <div class="seg" role="radiogroup" :aria-label="t('rpx.write')"><button v-for="w in ['off', 'direct', 'pr']" :key="w" type="button" role="radio" :aria-checked="String(st.form.write === w)" :disabled="w === 'pr' && !['github', 'gitlab', 'azure-devops'].includes(st.form.provider)" @click="st.form.write = w">{{ t('rpx.write.' + w) }}</button></div>
          <small>{{ t('rpx.write.' + st.form.write + '.hint', { branch: st.form.branch || 'main' }) }}</small>
          <input v-if="st.form.write !== 'off' && st.form.access === 'project'" v-model="st.form.writeSecret" type="password" class="inp mono" autocomplete="off" :placeholder="t('rpx.writeSecret')" :aria-label="t('rpx.writeSecret')"></div>
        <div class="share-btns rpx-btns"><button class="btn primary" type="button" :disabled="!!st.busy || !st.form.url.trim()" @click="save">{{ connected ? t('rpx.save') : t('rpx.connect') }}</button><button v-if="st.edit" class="btn" type="button" @click="st.edit = false">{{ t('ssk.cancel') }}</button></div>
      </div>
      <div v-else class="locks">
        <h4>{{ t('rpx.repo') }}<span>{{ t('rpx.p.' + st.data.repo.provider) }}</span></h4>
        <div class="srow"><b>{{ t('rpx.url') }}</b><small class="mono">{{ st.data.repo.url }}</small></div>
        <div class="srow"><b>{{ t('rpx.branch') }}</b><small class="mono">{{ st.data.repo.branch }}</small></div>
        <div class="srow"><b>{{ t('rpx.access') }}</b><small>{{ st.data.repo.access === 'project' ? t('rpx.access.project') : t('rpx.access.company') }}</small></div>
        <div class="srow"><b>{{ t('rpx.write') }}</b><small>{{ t('rpx.write.' + (st.data.repo.write || 'off')) }}</small></div>
        <div v-if="may" class="srow rpx-row"><b>{{ t('rpx.hook') }}</b><div class="rpx-hook"><input class="inp mono" :value="st.data.hookUrl" readonly @focus="$event.target.select()"><button class="btn" type="button" @click="copyHook">{{ st.copied ? t('rpx.copied') : t('rpx.copy') }}</button></div><small>{{ t('rpx.hook.hint') }}</small></div>
        <div v-if="may" class="share-btns rpx-btns"><button class="btn" type="button" @click="change">{{ t('rpx.change') }}</button><button class="btn" type="button" :disabled="!!st.busy" @click="remove">{{ t('rpx.remove') }}</button></div>
      </div>
      <div class="locks rpx-state">
        <h4>{{ t('rpx.state') }}<span :class="{ ok: connected && st.data.repo.state && !st.data.repo.state.error, bad: connected && st.data.repo.state && st.data.repo.state.error }">{{ !connected ? t('rpx.notConnected') : !st.data.repo.state ? t('rpx.reading') : st.data.repo.state.error ? t('rpx.failed') : t('rpx.read') }}</span></h4>
        <template v-if="connected && st.data.repo.state">
          <div class="srow"><b>{{ t('rpx.last') }}</b><small>{{ ago(st.data.repo.state.at) }}</small></div>
          <div v-if="st.data.repo.state.commit" class="srow"><b>{{ t('rpx.commit') }}</b><small class="mono">{{ st.data.repo.state.commit.slice(0, 7) }} · {{ st.data.repo.state.message }}</small></div>
          <div v-if="st.data.repo.state.error" class="srow"><b>{{ t('rpx.why') }}</b><small class="err">{{ st.data.repo.state.error }}</small></div>
          <div v-if="fix" class="srow"><b>{{ t('rpx.fix') }}</b><small>{{ t('rpx.fix.' + fix) }}</small></div>
          <div v-if="st.data.repo.state.error && st.data.repo.state.lastGood" class="srow"><b>{{ t('rpx.shown') }}</b><small>{{ t('rpx.shown.hint', { when: ago(st.data.repo.state.lastGood) }) }}</small></div>
        </template>
        <p v-else-if="!connected" class="hintline rpx-pad">{{ t('rpx.notConnected.hint') }}</p>
        <div v-if="connected && may" class="share-btns rpx-btns"><button class="btn primary" type="button" :disabled="!!st.busy" @click="readNow">{{ st.busy === 'read' ? t('rpx.reading') : t('rpx.readNow') }}</button></div>
      </div>
    </div>
    <p v-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
  </div>`,
};
