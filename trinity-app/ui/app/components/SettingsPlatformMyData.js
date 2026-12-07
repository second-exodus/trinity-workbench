import { reactive } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';

/**
 * Settings of trinity-internal › Nur für dich › Meine Daten: what is stored about me as a file to take along, and
 * deleting my profile. Messages stay under my name; anonymizing someone is for an admin when a person leaves.
 */
export default {
  setup() {
    const st = reactive({ ask: false, busy: false, done: false, error: '' });
    async function remove() {
      st.busy = true; st.error = ''; st.ask = false;
      try { const r = await api.platformProfileDelete(); if (r.ok) st.done = true; else st.error = r.error; }
      catch { st.error = 'unreachable'; }
      finally { st.busy = false; }
    }
    return { t, st, remove };
  },
  template: `
  <div class="locks cn-box">
    <h4>{{ t('pfset.mydata') }}<span>{{ t('settings.who.me') }}</span></h4>
    <div class="srow"><b>{{ t('pfa.my.file') }}</b><small>{{ t('pfa.my.file.d') }}</small><span class="ep-ctl"><a class="btn sm" href="/api/platform/my-data.json" download="meine-daten.json">{{ t('pfa.log.download') }}</a></span></div>
    <div class="srow">
      <b>{{ t('pfa.my.del') }}</b><small>{{ st.done ? t('pfa.my.del.done') : st.ask ? t('pfa.my.del.ask') : t('pfa.my.del.d') }}</small>
      <span v-if="st.ask" class="ep-ctl"><button type="button" class="link" @click="st.ask = false">{{ t('pst.cancel') }}</button><button type="button" class="btn sm primary" :disabled="st.busy" @click="remove">{{ t('pfa.my.del.yes') }}</button></span>
      <span v-else-if="!st.done" class="ep-ctl"><button type="button" class="btn sm" @click="st.ask = true">{{ t('pfa.my.del.btn') }}</button></span>
    </div>
    <div v-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('pfa.err.' + st.error) }}</p></div>
  </div>`,
};
