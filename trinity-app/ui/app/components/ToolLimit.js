import { reactive, computed, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, labelOf } from '../core/tools.js';

/**
 * The line above the Konsolen-Board while consoles on it are at their limit (entwicklung/design/konsolen-limit.html).
 * One line for all of them: how many, when they are free again, and with a Team-Topf the person is in (or one already
 * on) „Mit Team-Topf weiter“: the pool is switched on for this project until midnight and every such console whose
 * agent can go through it (Claude) starts again in the same conversation (engine/lib/tools-http.js limitContinue).
 * „Warten“ hides the line until another console reaches its limit. Without a pool only the line stays.
 */
export default {
  props: { ids: { type: Array, default: () => [] } },
  setup(props) {
    const st = reactive({ pools: [], using: null, currency: 'EUR', pick: '', loaded: false, busy: false, msg: '', hidden: '' });
    const at = computed(() => props.ids.filter(id => tools.status[id] === 'limit'));
    const key = computed(() => at.value.slice().sort().join(' '));
    const poolable = computed(() => at.value.filter(id => (tools.limits[id] || {}).pool));
    // the earliest time one of them is free again
    const free = computed(() => {
      const ts = at.value.map(id => Date.parse((tools.limits[id] || {}).until || '')).filter(n => !isNaN(n));
      return ts.length ? new Date(Math.min(...ts)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    });
    async function loadPools() {
      if (st.loaded || !poolable.value.length) return;
      st.loaded = true;
      try {
        const r = await api.pools();
        if (!r.ok) return;
        // only pools that can carry a request now (the server says why not: no key, open sign-in …)
        const pools = (r.pools || []).filter(p => p.usable !== false);
        Object.assign(st, { pools, using: r.using || null, currency: r.currency || 'EUR', pick: (r.using && r.using.pool) || (pools[0] || {}).id || '' });
      } catch { /* no platform: only the line */ }
    }
    // again when a console reaches its limit, or turns out to be one that can go through the pool
    watch(() => key.value + '|' + poolable.value.length, () => { if (key.value) loadPools(); else st.loaded = false; }, { immediate: true });
    const pool = computed(() => st.pools.find(p => p.id === st.pick) || null);
    const canGo = computed(() => poolable.value.length && (st.using || pool.value));
    const money = v => (v === null || v === undefined ? '–' : new Intl.NumberFormat(undefined, { style: 'currency', currency: st.currency }).format(v));
    const head = computed(() => (at.value.length === 1 ? t('tl.limit.one', { name: labelOf(at.value[0]) }) : t('tl.limit.n', { n: at.value.length })));
    async function go() {
      st.busy = true; st.msg = '';
      try {
        const r = await api.toolPost('limit/continue', { ids: poolable.value, pool: st.using ? '' : st.pick }, tools.key);
        const k = 'tl.limit.err.' + (r.error || 'other');
        if (!r.ok) st.msg = t(k) === k ? t('tl.limit.err.other') : t(k);
        else st.loaded = false;
      } catch { st.msg = t('tl.limit.err.other'); } finally { st.busy = false; }
    }
    return { t, st, at, key, free, pool, canGo, money, head, go };
  },
  template: `
  <div v-if="at.length && st.hidden !== key" class="kb-limit" role="status">
    <i class="kb-lsq" aria-hidden="true"></i>
    <span><b>{{ head }}</b><template v-if="free"> · {{ t('tl.limit.free', { time: free }) }}</template></span>
    <small v-if="!st.msg && pool && pool.limits && pool.limits.dayPerson">{{ t('aic.limit.pool', { name: pool.name, used: money(pool.mine && pool.mine.today), limit: money(pool.limits.dayPerson) }) }}</small>
    <select v-if="canGo && !st.using && st.pools.length > 1" v-model="st.pick" class="kb-gsel" :aria-label="t('tp.title')"><option v-for="p in st.pools" :key="p.id" :value="p.id">{{ p.name }}</option></select>
    <span class="kb-sp"></span>
    <small v-if="st.msg" class="kb-lerr" role="alert">{{ st.msg }}</small>
    <button v-if="canGo" class="btn primary" type="button" :disabled="st.busy" @click="go">{{ st.busy ? t('tl.limit.busy') : t('aic.limit.go') }}</button>
    <button class="link" type="button" :disabled="st.busy" @click="st.hidden = key">{{ t('aic.limit.wait') }}</button>
  </div>`,
};
