import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › trinity-core: everything Trinity brings into the project (engine/lib/core.js, setup/core/SUITE.json),
 * the same rows as the setup slide, one box per group (design standard A, ep-kern). A switch acts at once: it writes
 * where that kind keeps its switch (hooks.off, mcp.off, kern.off, Copilot as an AI system), then the project's files
 * are brought in line and the settings are committed (engine/lib/core-actions.js); „Gespeichert“ shows at the row.
 * Details per hook or server stay on their own pages (the link at the row).
 */
const PAGE = { rules: 'rules', hooks: 'hooks', mcp: 'mcp', skills: 'skills', agents: 'agents', 'agent-roles': 'agents', templates: 'tasks' };

export default {
  components: { StateLine },
  setup() {
    const st = reactive({ list: null, busy: '', msg: '', at: '', error: '', loading: true });
    async function load() {
      st.loading = true; st.error = '';
      try { const r = await api.kern(); if (r && r.groups) st.list = r; else st.error = t('ks.err'); } catch (e) { st.error = t('ep.loadfail', { msg: e.message }); }
      st.loading = false;
    }
    async function setRow(r, on) {
      if (st.busy) return;
      st.busy = r.row; st.msg = ''; st.error = ''; st.at = r.row;
      try {
        const res = await api.kernSet(r.row, on);
        if (res && res.ok) { st.list = res.list; st.msg = t(res.committed ? 'ks.saved' : 'ks.savedNoCommit'); }
        else st.error = t('ks.err');
      } catch (e) { st.error = t('ep.failed', { msg: e.message }); }
      st.busy = '';
    }
    const pageOf = r => { const k = (r.parts.find(p => PAGE[p.kind]) || {}).kind; return k ? PAGE[k] : ''; };
    const open = id => { app.settingsSection = id; };
    onMounted(load);
    return { t, st, setRow, pageOf, open, load };
  },
  template: `
  <div class="ep-stack ep-kern">
    <p class="p ep-lead">{{ t('ks.sub') }}</p>
    <StateLine v-if="st.loading && !st.list" loading framed />
    <div v-if="st.error" class="ep-err"><p class="err" role="alert">{{ st.error }}</p><button class="btn sm" type="button" @click="load">{{ t('ep.reload') }}</button></div>
    <template v-if="st.list">
      <p class="hintline">{{ t('ep.ag.kern.line', { v: st.list.chosen || st.list.version, n: st.list.on, of: st.list.of }) }}
        <span v-if="st.list.chosen && st.list.chosen < st.list.version" class="ag-tag acc">{{ t('ks.update', { v: st.list.version }) }}</span></p>
      <div v-for="g in st.list.groups" :key="g.group" class="locks">
        <h4>{{ t('ks.g.' + g.group) }}<span>{{ g.group === 'project' ? t('ks.g.project.d') : t('ks.of', { n: g.on, of: g.of }) }}</span></h4>
        <div v-for="r in g.rows" :key="r.row" class="srow" :class="{ 'ep-off': !r.on }">
          <b>{{ t('ks.row.' + r.row) }}<span v-if="r.fixed" class="ag-tag">{{ t('ks.fixed') }}</span><span v-else-if="r.some && !r.on" class="ag-tag warn">{{ t('ks.partly') }}</span></b>
          <small>{{ t('ks.row.' + r.row + '.d') }}<template v-if="pageOf(r)"> · <button class="link" type="button" @click="open(pageOf(r))">{{ t('settings.nav.' + pageOf(r)) }} ›</button></template></small>
          <span v-if="!r.fixed" class="ep-ctl">
            <span v-if="st.msg && st.at === r.row" class="ep-saved" role="status">{{ st.msg }}</span>
            <button class="sw" type="button" role="switch" :aria-checked="String(r.on)" :aria-label="t('ks.row.' + r.row)" :disabled="!!st.busy" @click="setRow(r, !r.on)"></button>
          </span>
        </div>
      </div>
      <div class="locks">
        <h4>{{ t('ks.writes.now') }}<span>{{ t('ks.writes.d') }}</span></h4>
        <div v-for="w in st.list.writes" :key="w.path" class="srow"><b><code>{{ w.path }}</code></b><small>{{ t('ks.why.' + w.why) }}</small></div>
      </div>
    </template>
  </div>`,
};
