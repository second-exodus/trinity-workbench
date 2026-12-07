import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Connectoren › Team-Topf (A5): the company's AI account through the platform's
 * gateway instead of shared logins (entwicklung/design/team-compute.html, step 3).
 *
 * Everyone: the pools one is in, what one used today and the team this month, and the switch
 * that points Claude Code in this project at a pool until midnight (engine/lib/platform.js usePool).
 * Admins, folded: pools with provider, limits and members; prices per model; keys go into the
 * server's vault and never come back.
 */
const PROVIDERS = ['anthropic', 'azure', 'bedrock', 'vertex', 'openai'];
const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));

export default {
  components: { StateLine },
  props: { admin: { type: Boolean, default: false } },
  setup(props) {
    const st = reactive({ loading: true, error: '', pools: [], currency: 'EUR', using: null, busy: false, msg: '' });
    const ad = reactive({ open: false, loading: false, error: '', pools: [], prices: [], currency: 'EUR', vault: null, keys: {}, people: [], newKey: {}, busy: false, saved: false, saveError: '' });

    async function load() {
      try {
        const r = await api.pools();
        st.using = r.using || null;
        if (!r.ok) { st.error = r.error; return; }
        Object.assign(st, { pools: r.pools, currency: r.currency, error: '' });
      } catch { st.error = 'unreachable'; } finally { st.loading = false; }
    }
    onMounted(load);
    const money = v => (v === null || v === undefined ? '–' : new Intl.NumberFormat(undefined, { style: 'currency', currency: st.currency || 'EUR' }).format(v));
    const share = (used, limit) => (limit ? Math.min(100, Math.round(100 * used / limit)) : 0);
    const until = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };

    async function use(id) {
      st.busy = true; st.msg = '';
      try {
        const r = await api.poolUse(id);
        if (!r.ok) { st.msg = t('tp.err.' + r.error); return; }
        st.using = r.using;
        st.msg = id ? t('tp.on.done') : t('tp.off.done');
      } catch { st.msg = t('tp.err.unreachable'); } finally { st.busy = false; }
    }

    // admin: pools, prices and keys
    async function openAdmin() {
      ad.open = !ad.open;
      if (!ad.open || ad.pools.length || ad.loading) return;
      ad.loading = true;
      try {
        const r = await api.poolSettings();
        if (!r.ok) { ad.error = r.error; return; }
        fillAdmin(r.settings);
        ad.people = r.people;
      } catch { ad.error = 'unreachable'; } finally { ad.loading = false; }
    }
    function fillAdmin(s) {
      Object.assign(ad, {
        pools: s.pools.map(p => ({ ...p, all: p.members.includes('*'), members: p.members.filter(m => m !== '*'), fresh: false })),
        prices: Object.entries(s.prices).map(([model, p]) => ({ model, ...p })),
        currency: s.currency, vault: s.vault, keys: s.keys || {}, error: '',
      });
    }
    function addPool() { ad.pools.push({ id: '', name: '', provider: 'anthropic', limitDayPerson: null, limitMonth: null, all: true, members: [], fresh: true }); ad.saved = false; }
    // who may use a pool: the app's checkboxes (a choice until „Speichern“, design standard C)
    function toggleMember(p, id) { p.members = p.members.includes(id) ? p.members.filter(m => m !== id) : [...p.members, id]; ad.saved = false; }
    function addPrice() { ad.prices.push({ model: '', input: null, output: null }); ad.saved = false; }
    const idOf = name => String(name || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    async function save() {
      ad.busy = true; ad.saveError = ''; ad.saved = false;
      const body = {
        currency: ad.currency.trim() || 'EUR',
        pools: ad.pools.filter(p => p.name.trim()).map(p => ({
          id: p.fresh ? (p.id.trim() || idOf(p.name)) : p.id, name: p.name.trim(), provider: p.provider,
          limitDayPerson: num(p.limitDayPerson), limitMonth: num(p.limitMonth), members: p.all ? ['*'] : p.members,
        })),
        prices: Object.fromEntries(ad.prices.filter(x => x.model.trim() && num(x.input) !== null && num(x.output) !== null)
          .map(x => [x.model.trim(), Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite'].filter(k => num(x[k]) !== null).map(k => [k, num(x[k])]))])),
      };
      try {
        const r = await api.poolSaveSettings(body);
        if (r.ok) { fillAdmin(r.settings); ad.saved = true; await load(); } else ad.saveError = r.error;
      } catch { ad.saveError = 'unreachable'; } finally { ad.busy = false; }
    }
    async function setKey(p) {
      const key = String(ad.newKey[p.id] || '').trim();
      if (!key) return;
      ad.busy = true; ad.saveError = '';
      try {
        const r = await api.poolKey(p.id, key);
        if (r.ok) { ad.keys[p.id] = true; ad.newKey[p.id] = ''; await load(); } else ad.saveError = r.error;
      } catch { ad.saveError = 'unreachable'; } finally { ad.busy = false; }
    }
    const usingName = computed(() => (st.pools.find(p => p.id === st.using?.pool) || {}).name || st.using?.pool || '');
    return { toggleMember, t, props, st, ad, PROVIDERS, money, share, until, use, openAdmin, addPool, addPrice, save, setKey, usingName };
  },
  template: `
  <div class="locks cn-box">
    <h4>{{ t('tp.title') }}<span>{{ st.using ? t('tp.using', { name: usingName, time: until(st.using.until) }) : t('settings.who.me') }}</span></h4>
    <StateLine v-if="st.loading" loading />
    <div v-else class="cn-in">
      <small class="hintline">{{ t('tp.desc') }}</small>
      <p v-if="st.error" class="err" role="alert">{{ t('tp.err.' + st.error) }}</p>
      <p v-else-if="!st.pools.length" class="tf-empty">{{ t('tp.none') }}</p>
      <div v-for="p in st.pools" :key="p.id" class="tp-pool">
        <div class="cn-row">
          <span class="cn-name"><b>{{ p.name }}</b><small>{{ t('tp.today', { used: money(p.mine.today), limit: money(p.limits.dayPerson) }) }} · {{ t('tp.month', { used: money(p.team ? p.team.month : 0), limit: money(p.limits.month) }) }}</small></span>
          <button v-if="st.using && st.using.pool === p.id" type="button" class="btn" :disabled="st.busy" @click="use(null)">{{ t('tp.off') }}</button>
          <button v-else-if="p.usable" type="button" class="btn primary" :disabled="st.busy" @click="use(p.id)">{{ t('tp.on') }}</button>
          <small v-else class="hintline">{{ t('tp.blocked.' + p.blocked) }}</small>
        </div>
        <div v-if="p.limits.dayPerson" class="tp-meter" role="meter" :aria-valuenow="share(p.mine.today, p.limits.dayPerson)" aria-valuemin="0" aria-valuemax="100" :aria-label="t('tp.meter')"><i :style="{ width: share(p.mine.today, p.limits.dayPerson) + '%' }"></i></div>
      </div>
      <small v-if="st.pools.length" class="hintline">{{ t('tp.how') }}</small>
      <p v-if="st.msg" class="note" aria-live="polite">{{ st.msg }}</p>
      <template v-if="props.admin">
        <button type="button" class="link accent tp-adm" :aria-expanded="String(ad.open)" @click="openAdmin">{{ ad.open ? '▾' : '▸' }} {{ t('tp.admin') }}</button>
        <div v-if="ad.open" class="cn-sub">
          <StateLine v-if="ad.loading" loading />
          <p v-else-if="ad.error" class="err" role="alert">{{ t('tp.err.' + ad.error) }}</p>
          <form v-else class="cn-setup-form" @submit.prevent="save" @input="ad.saved = false">
            <label class="cn-field">{{ t('tp.currency') }}<input v-model="ad.currency" class="inp" type="text" maxlength="3"></label>
            <small class="hintline">{{ ad.vault ? t('tp.vault.' + ad.vault.adapter) : '' }}</small>
            <div v-for="(p, i) in ad.pools" :key="i" class="tp-edit cn-wide">
              <label class="cn-field">{{ t('tp.name') }}<input v-model="p.name" class="inp" type="text" :placeholder="t('tp.name.ph')"></label>
              <label class="cn-field">{{ t('tp.provider') }}<select v-model="p.provider" class="inp"><option v-for="x in PROVIDERS" :key="x" :value="x">{{ t('tp.provider.' + x) }}</option></select></label>
              <label class="cn-field">{{ t('tp.limitDay') }}<input v-model="p.limitDayPerson" class="inp" type="number" min="0" step="any" :placeholder="t('tp.noLimit')"></label>
              <label class="cn-field">{{ t('tp.limitMonth') }}<input v-model="p.limitMonth" class="inp" type="number" min="0" step="any" :placeholder="t('tp.noLimit')"></label>
              <div class="cn-wide tp-members">
                <span class="tp-cb"><button class="cb" type="button" role="checkbox" :aria-checked="String(p.all)" :aria-label="t('tp.members.all')" @click="p.all = !p.all; ad.saved = false"></button>{{ t('tp.members.all') }}</span>
                <template v-if="!p.all"><span v-for="x in ad.people" :key="x.id" class="tp-cb"><button class="cb" type="button" role="checkbox" :aria-checked="String(p.members.includes(x.id))" :aria-label="x.name" @click="toggleMember(p, x.id)"></button>{{ x.name }}</span></template>
              </div>
              <div v-if="!p.fresh" class="cn-wide cn-row">
                <small class="hintline">{{ ad.keys[p.id] ? t('tp.key.set') : t('tp.key.missing') }}</small>
                <span v-if="ad.vault && ad.vault.writable" class="cn-form">
                  <input v-model="ad.newKey[p.id]" class="inp mono" type="password" autocomplete="off" :placeholder="t('tp.key.ph')">
                  <button type="button" class="btn" :disabled="ad.busy || !(ad.newKey[p.id] || '').trim()" @click="setKey(p)">{{ t('tp.key.save') }}</button>
                </span>
                <small v-else class="hintline mono">PLATTFORM_KI_KEY_{{ p.id.toUpperCase().replace(/[^A-Z0-9]/g, '_') }}</small>
              </div>
            </div>
            <button type="button" class="link accent cn-wide" @click="addPool">+ {{ t('tp.addPool') }}</button>
            <div class="cn-wide cn-sub">
              <b class="cn-subh">{{ t('tp.prices') }}</b>
              <small class="hintline">{{ t('tp.prices.desc', { cur: ad.currency || 'EUR' }) }}</small>
              <div v-for="(x, i) in ad.prices" :key="i" class="tp-price">
                <input v-model="x.model" class="inp mono" type="text" :placeholder="t('tp.price.model')" :aria-label="t('tp.price.model')">
                <input v-model="x.input" class="inp" type="number" min="0" step="any" :placeholder="t('tp.price.input')" :aria-label="t('tp.price.input')">
                <input v-model="x.output" class="inp" type="number" min="0" step="any" :placeholder="t('tp.price.output')" :aria-label="t('tp.price.output')">
              </div>
              <button type="button" class="link accent" @click="addPrice">+ {{ t('tp.addPrice') }}</button>
            </div>
            <div class="cn-row cn-wide">
              <span></span>
              <span class="cn-save">
                <small v-if="ad.saved" class="note" role="status">{{ t('cn.setup.saved') }}</small>
                <button type="submit" class="btn primary" :disabled="ad.busy">{{ t('cn.setup.save') }}</button>
              </span>
            </div>
            <p v-if="ad.saveError" class="err cn-wide" role="alert">{{ t('tp.err.' + ad.saveError) }}</p>
          </form>
        </div>
      </template>
    </div>
  </div>`,
};
