import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import StateLine from './StateLine.js';

/**
 * Settings of trinity-internal › Admin › Personen: who is on the platform, for when someone leaves. Blocking takes effect
 * at once and can be undone. Anonymizing comes after blocking and is final, so it asks in the row first. There is no
 * "last seen" here on purpose: the platform keeps none.
 */
export default {
  components: { StateLine },
  setup() {
    const st = reactive({ loading: true, error: '', people: [], busy: '', ask: '', rowError: '' });
    async function load() {
      try { const r = await api.platformAdminPeople(); if (r.ok) { st.people = r.people; st.error = ''; } else st.error = r.error; }
      catch { st.error = 'unreachable'; }
      finally { st.loading = false; }
    }
    onMounted(load);
    async function act(p, run) {
      st.busy = p.id; st.rowError = ''; st.ask = '';
      try {
        const r = await run();
        if (r.ok) await load(); else st.rowError = r.error;
      } catch { st.rowError = 'unreachable'; }
      finally { st.busy = ''; }
    }
    const block = (p, on) => act(p, () => api.platformAdminBlock(p.id, on));
    const anonymize = p => act(p, () => api.platformAdminAnonymize(p.id));
    const day = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }); };
    const stateText = p => (p.state === 'blocked' ? t('pfa.people.blocked', { date: day(p.blockedAt) }) : t('pfa.people.' + p.state));
    return { t, st, platform, block, anonymize, stateText };
  },
  template: `
  <div class="locks cn-box">
    <h4>{{ t('pfset.people') }}<span>{{ t('pfa.only') }}</span></h4>
    <StateLine v-if="st.loading" loading />
    <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('pfa.err.' + st.error) }}</p></div>
    <template v-else>
      <div v-for="p in st.people" :key="p.id" class="srow">
        <b>{{ p.name }}<small v-if="p.role === 'admin'" class="ag-tag">{{ t('cn.role.admin') }}</small></b>
        <small>{{ stateText(p) }}</small>
        <span v-if="st.ask === p.id" class="ep-ctl">
          <button type="button" class="link" @click="st.ask = ''">{{ t('pst.cancel') }}</button>
          <button type="button" class="btn sm primary" :disabled="!!st.busy" @click="anonymize(p)">{{ t('pfa.people.anon.yes') }}</button>
        </span>
        <span v-else-if="p.state === 'active' && !(platform.me && platform.me.id === p.id)" class="ep-ctl"><button type="button" class="btn sm" :disabled="!!st.busy" @click="block(p, true)">{{ t('pfa.people.block') }}</button></span>
        <span v-else-if="p.state === 'blocked'" class="ep-ctl">
          <button type="button" class="link" :disabled="!!st.busy" @click="block(p, false)">{{ t('pfa.people.unblock') }}</button>
          <button type="button" class="btn sm" :disabled="!!st.busy" @click="st.ask = p.id">{{ t('pfa.people.anon') }}</button>
        </span>
        <small v-if="st.ask === p.id" class="foreign" role="alert">{{ t('pfa.people.anon.ask') }}</small>
      </div>
      <div v-if="st.rowError" class="cn-in"><p class="err" role="alert">{{ t('pfa.err.' + st.rowError) }}</p></div>
    </template>
  </div>`,
};
