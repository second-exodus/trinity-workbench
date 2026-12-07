import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { verlauf } from '../core/history.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Live (engine/lib/history.js): whether every session is recorded, and when the
 * Live screen opens by itself — never, when a session starts, when an agent starts. Opening
 * works with the workbench open (it switches) and without (a browser opens on Live).
 * One value for the project, in config.json → verlauf.
 * Design standard: one box, the switch first (cause before effect), „Lädt …“ until the real values are there.
 */
const OPEN = ['never', 'session', 'agent'];

export default {
  components: { StateLine },
  setup() {
    const st = reactive({ loaded: false, fail: false, on: true, open: 'never', saving: false, msg: '', bad: false });
    async function load() {
      st.fail = false;
      try { Object.assign(st, await api.verlaufConfig()); st.loaded = true; } catch { st.fail = true; }
    }
    onMounted(load);
    async function save(change) {
      if (st.saving) return;
      st.saving = true; st.msg = ''; st.bad = false;
      try {
        const r = await api.verlaufConfigSet(change);
        if (!r.ok) throw new Error(r.error);
        st.on = r.on; st.open = r.open; verlauf.on = r.on; verlauf.open = r.open;
        if (app.server) app.server.config = r.config;
        st.msg = t(r.committed ? 'lv.set.saved' : 'lv.set.savedLocal');
      } catch { st.bad = true; st.msg = t('lv.set.fail'); }
      st.saving = false;
    }
    return { t, st, save, load, OPEN };
  },
  template: `
  <p class="p ea-lead">{{ t('ea.live.lead') }}</p>
  <StateLine v-if="!st.loaded && !st.fail" loading framed />
  <div v-else-if="st.fail" class="ea-err">
    <p class="err" role="alert"><b>{{ t('ea.live.loadFail') }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <button class="btn" type="button" @click="load">{{ t('ea.retry') }}</button>
  </div>
  <div v-else class="locks">
    <h4>{{ t('ea.live.box') }}</h4>
    <div class="srow">
      <b>{{ t('lv.set.on') }}<span class="who">{{ t('settings.who.project') }}</span></b>
      <small>{{ t('lv.set.on.text') }}</small>
      <button class="sw" type="button" role="switch" :aria-checked="String(st.on)" :aria-label="t('lv.set.on')" :disabled="st.saving" @click="save({ on: !st.on })"></button>
    </div>
    <div class="srow">
      <b>{{ t('lv.set.open') }}<span class="who">{{ t('settings.who.project') }}</span></b>
      <small>{{ t('ea.live.open.text') }}</small>
      <div class="seg settings-options" role="radiogroup" :aria-label="t('lv.set.open')">
        <button v-for="o in OPEN" :key="o" type="button" role="radio" :aria-checked="String(st.open === o)" :disabled="st.saving || !st.on" @click="save({ open: o })">{{ t('lv.set.open.' + o) }}</button>
      </div>
    </div>
    <div v-if="st.msg" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
  </div>`,
};
