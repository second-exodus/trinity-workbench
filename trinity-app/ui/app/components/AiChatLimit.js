import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { resendLast } from '../core/chat.js';

/**
 * Trinity-Chat: the answer stopped at a limit (entwicklung/design/workbench-luecken.html, part B).
 * With a Team-Topf the person is in (Einstellungen › Connectoren › Team-Topf) and none switched on
 * yet, „Mit Team-Topf weiter“ switches it on for this project until midnight (the same switch as
 * there: Claude Code and the Anthropic chats go through the pool) and sends the last question again.
 * Without a pool, or with one already on, only the message stays (the error line below the answer).
 */
export default {
  props: { message: { type: Object, required: true }, conn: { type: Object, default: null }, last: { type: Boolean, default: false } },
  setup(props) {
    const st = reactive({ pools: [], currency: 'EUR', pick: '', busy: false, msg: '', hidden: false, loaded: false });
    onMounted(async () => {
      if (!props.last || !props.conn || props.conn.via !== 'anthropic') return;
      try {
        const r = await api.pools();
        // only pools that can carry a request now (the server says why not: no key, open sign-in …)
        const pools = (r.pools || []).filter(p => p.usable !== false);
        if (!r.ok || r.using || !pools.length) return;
        Object.assign(st, { pools, currency: r.currency || 'EUR', pick: pools[0].id, loaded: true });
      } catch { /* no platform: only the message */ }
    });
    const pool = computed(() => st.pools.find(p => p.id === st.pick) || null);
    const money = v => (v === null || v === undefined ? '–' : new Intl.NumberFormat(undefined, { style: 'currency', currency: st.currency }).format(v));
    const share = (used, limit) => (limit ? Math.min(100, Math.round(100 * used / limit)) : 0);
    const free = computed(() => { const d = new Date(props.message.until || ''); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); });
    async function go() {
      st.busy = true; st.msg = '';
      try {
        const r = await api.poolUse(st.pick);
        if (!r.ok) { st.msg = t('tp.err.' + r.error); return; }
        st.hidden = true;
        await resendLast();
      } catch { st.msg = t('tp.err.unreachable'); } finally { st.busy = false; }
    }
    return { t, props, st, pool, money, share, free, go };
  },
  template: `
  <div v-if="st.loaded && !st.hidden && pool" class="aic-limit" role="status">
    <p><b>{{ t('aic.limit.title', { name: props.conn.name || props.conn.id }) }}</b><template v-if="free">{{ ' ' + t('aic.limit.free', { time: free }) }}</template></p>
    <label v-if="st.pools.length > 1" class="aic-limit-pick">{{ t('tp.title') }}<select v-model="st.pick" class="inp"><option v-for="p in st.pools" :key="p.id" :value="p.id">{{ p.name }}</option></select></label>
    <small>{{ t('aic.limit.pool', { name: pool.name, used: money(pool.mine && pool.mine.today), limit: money(pool.limits && pool.limits.dayPerson) }) }}</small>
    <div v-if="pool.limits && pool.limits.dayPerson" class="tp-meter" role="meter" :aria-valuenow="share(pool.mine.today, pool.limits.dayPerson)" aria-valuemin="0" aria-valuemax="100" :aria-label="t('tp.meter')"><i :style="{ width: share(pool.mine.today, pool.limits.dayPerson) + '%' }"></i></div>
    <div class="aic-limit-acts"><button class="btn primary" type="button" :disabled="st.busy" @click="go">{{ t('aic.limit.go') }}</button><button class="btn" type="button" :disabled="st.busy" @click="st.hidden = true">{{ t('aic.limit.wait') }}</button></div>
    <small>{{ t('aic.limit.how') }}</small>
    <small v-if="st.msg" class="aic-err" role="alert">{{ st.msg }}</small>
  </div>`,
};
