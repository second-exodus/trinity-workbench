import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import ConfirmRow from './ConfirmRow.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Projekt › Speicherort (design entwicklung/design/seiten-speicherort.html, task T-DX9D):
 * where Trinity keeps each kind of data of this project — in the project (git), only on this machine
 * (~/.trinity) or in trinity-internal. One layer for the whole app (engine/lib/storage-location.js); files are
 * not here but per file type in Einstellungen › Assets (one switch per thing, never two).
 * Knowledge about the code (docs, modules, rules, skills) stays in the project: it moves with the code.
 * Changing where the runs live asks first and moves the existing ones (one commit of only those paths).
 */
const GROUPS = [
  { id: 'code', rows: [{ fixed: 'docs' }, { fixed: 'brain' }, { kind: 'tasks' }] },
  { id: 'pages', rows: [{ kind: 'pages' }, { kind: 'databases' }] },
  { id: 'runs', rows: [{ kind: 'runs' }] },
  { id: 'files', rows: [{ link: 'assets' }] },
  { id: 'made', rows: [{ fixed: 'made' }] },
];

export default {
  name: 'SettingsStorage',
  components: { ConfirmRow, StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', connected: false, kinds: {}, ask: null, busy: false, msg: '', bad: false });
    const take = r => { st.connected = !!r.connected; st.kinds = Object.fromEntries((r.kinds || []).map(k => [k.id, k])); };
    async function load() {
      st.loading = true; st.error = '';
      try { const r = await api.storageList(); if (r.ok === false) throw new Error(r.error || ''); take(r); }
      catch (e) { st.error = e.message || '?'; } finally { st.loading = false; }
    }
    onMounted(load);
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    // internal always shows (greyed while it cannot be picked), so everyone sees where it will go
    const choices = k => (k ? [...new Set([...(k.choices || ['git', 'local']), 'internal'])] : []);
    // internal is listed always, but can be picked only when it is connected and its adapter exists
    const offInternal = k => !st.connected || !k.internalReady;
    const label = (k, w) => t('sst.where.' + w) + (w === 'internal' && offInternal(k) ? ' ' + t(st.connected ? 'sst.internal.later' : 'sst.internal.off') : '');
    async function save(kind, where, move) {
      st.busy = true; say('');
      try {
        const r = await api.storageSet(kind, where, move);
        if (r.ok === false) { say(t('sst.err.' + (r.error || 'value'), { kind: t('sst.kind.' + kind) }), true); return; }
        take(r);
        say(r.moved && r.moved.files ? t('sst.moved', { n: r.moved.files }) : t('kn.saved'));
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); } finally { st.busy = false; st.ask = null; }
    }
    // the runs: ask first when there are some to move; pages and databases are saved at once
    async function pick(kind, where) {
      const k = st.kinds[kind];
      if (!k || where === k.where) return;
      if (kind !== 'runs') return save(kind, where, false);
      try {
        const r = await api.storagePlan(kind, where);
        const n = (r && r.move && r.move.files) || 0;
        if (!n) return save(kind, where, false);
        st.ask = { kind, where, n };
      } catch (e) { say(t('ep.failed', { msg: e.message || '' }), true); }
    }
    const askText = computed(() => (st.ask ? t('sst.move.ask', { n: st.ask.n, to: t('sst.where.' + st.ask.where) }) : ''));
    const toSharing = () => { app.settingsSection = 'sharing'; };
    const toAssets = () => { app.settingsSection = 'assets'; };
    return { st, t, GROUPS, choices, offInternal, label, pick, save, askText, load, toSharing, toAssets };
  },
  template: `
  <div class="ep-stack">
    <p class="ep-lead">{{ t('sst.intro') }}</p>
    <StateLine v-if="st.loading" loading framed />
    <div v-else-if="st.error" class="ep-err"><p class="err" role="alert">{{ t('ep.loadfail', { msg: st.error }) }}</p><button class="btn sm" type="button" @click="load">{{ t('ep.reload') }}</button></div>
    <template v-else>
      <div class="locks">
        <h4>{{ t('sst.g.conn') }}</h4>
        <div class="srow">
          <b class="sst-conn"><i class="sst-dot" :class="{ on: st.connected }" aria-hidden="true"></i>trinity-internal</b>
          <small>{{ t(st.connected ? 'sst.conn.on' : 'sst.conn.off') }}</small>
          <span class="ep-ctl"><button class="link" type="button" @click="toSharing">{{ t(st.connected ? 'sst.conn.see' : 'sst.conn.go') }}</button></span>
        </div>
      </div>
      <div v-for="g in GROUPS" :key="g.id" class="locks">
        <h4>{{ t('sst.g.' + g.id) }}<span>{{ t('sst.g.' + g.id + '.why') }}</span></h4>
        <template v-for="(r, i) in g.rows" :key="i">
          <div v-if="r.fixed" class="srow">
            <b>{{ t('sst.fixed.' + r.fixed) }}</b><small>{{ t('sst.fixed.' + r.fixed + '.where') }}</small>
            <span class="ep-ctl sst-fix">{{ t(r.fixed === 'made' ? 'sst.fix.made' : 'sst.fix.git') }}</span>
          </div>
          <div v-else-if="r.link" class="srow">
            <b>{{ t('sst.link.assets') }}</b><small>{{ t('sst.link.assets.where') }}</small>
            <span class="ep-ctl"><button class="link" type="button" @click="toAssets">{{ t('sst.link.assets.go') }}</button></span>
          </div>
          <template v-else-if="st.kinds[r.kind]">
            <div class="srow">
              <b>{{ t('sst.kind.' + r.kind) }}</b>
              <small class="mono-path">{{ st.kinds[r.kind].path }}<template v-if="r.kind === 'runs'"> · {{ t('sst.runs.note') }}</template></small>
              <span class="ep-ctl">
                <span v-if="st.kinds[r.kind].fixed" class="sst-fix">{{ t('sst.fix.git') }}</span>
                <select v-else :id="'sst-' + r.kind" class="inp sst-sel" :value="st.kinds[r.kind].where" :disabled="st.busy || !!st.ask" :aria-label="t('sst.kind.' + r.kind)"
                  @change="pick(r.kind, $event.target.value); $event.target.value = st.kinds[r.kind].where">
                  <option v-for="w in choices(st.kinds[r.kind])" :key="w" :value="w" :disabled="w === 'internal' && offInternal(st.kinds[r.kind])">{{ label(st.kinds[r.kind], w) }}</option>
                </select>
              </span>
            </div>
            <ConfirmRow v-if="st.ask && st.ask.kind === r.kind" :question="askText" :yes="t('sst.move.yes')" :third="t('sst.move.new')" :danger="false" :busy="st.busy"
              @yes="save(st.ask.kind, st.ask.where, true)" @third="save(st.ask.kind, st.ask.where, false)" @no="st.ask = null" />
          </template>
        </template>
      </div>
      <small class="hintline">{{ t('sst.foot') }}</small>
      <p v-if="st.msg && st.bad" class="err" role="alert">{{ st.msg }}</p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </template>
  </div>`,
};
