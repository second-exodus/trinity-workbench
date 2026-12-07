import { computed, onMounted, reactive } from 'vue';
import { t } from '../core/i18n.js';
import { arText as tr, arRequest } from '../core/agent-runs.js';
import { onAgentRuns } from '../core/live.js';

/**
 * Brain › Agents › Speicher (task T-AL6J, design entwicklung/design/agent-laeufe-internal.html, user's yes 2026-11-22).
 * Where the results of the background agents lie. Like the Runners, a storage is made once and set up in full — kind
 * (an adapter), where to, what (report, steps, artifacts, change), how long, and for a cloud its address and sign-in;
 * every agent picks its storages in its settings („Ablegen in“), apart from where it runs. Key values go into the .env
 * here; Brain and the internal only get the names. Engine: lib/agent-storages.js, routes lib/agent-storages-http.js.
 */
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const KEEPS = [0, 7, 30, 90, 365];
const KEYS_OF = { keypair: ['id', 'secret'], token: ['token'], basic: ['password'] };

export default {
  setup() {
    const st = reactive({ info: null, loading: true, error: '', notice: '', busy: false, open: '', draft: null, was: '', checks: {}, values: {}, removing: false, secretNames: [] });
    async function load() {
      try { st.info = await arRequest('/storages'); st.error = ''; }
      catch (e) { st.error = e.message; }
      // the names to pick the access from (Memory › Secrets; then what stands only in this .env)
      try { const r = await fetch('/api/secrets').then(x => x.json()); st.secretNames = r.ok ? [...r.secrets.map(x => x.name), ...(r.envOnly || []).map(x => x.name)] : []; } catch { st.secretNames = []; }
      st.loading = false;
    }
    onMounted(load);
    onAgentRuns(load);
    const list = computed(() => st.info?.storages || []);
    const def = computed(() => st.info?.default || []);
    const nameOf = s => s.name || (s.builtIn ? tr('sp.builtIn.' + s.id) : s.id);
    const kindName = k => tr('sp.kind.' + k);
    function placeOf(s) {
      if (s.kind === 'project') return tr('sp.place.project');
      if (s.kind === 'internal') return tr('sp.place.internal');
      if (s.kind === 'assets') return tr('sp.place.assets');
      if (s.kind === 'folder') return s.path || '—';
      if (s.kind === 's3') return [s.bucket, s.folder].filter(Boolean).join('/') || '—';
      return [s.url, s.folder].filter(Boolean).join('/') || '—';
    }
    function subOf(s) {
      const host = s.url ? s.url.replace(/^https?:\/\//, '').split('/')[0] : '';
      return [host, s.kind === 'project' ? (s.branch ? tr('sp.branchOn') : tr('sp.branchOff')) : '', s.keep ? tr('sp.keepDays', { n: s.keep }) : tr('sp.keepAlways')].filter(Boolean).join(' · ');
    }
    function stateOf(s) {
      const c = st.checks[s.id];
      if (c) return c.ok ? { cls: 'done', text: tr('sp.reachable') } : { cls: 'failed', text: tr('sp.notReachable') };
      if (s.keysHere && s.keysHere.some(k => !k.here)) return { cls: 'waiting', text: tr('sp.keysMissing') };
      return { cls: 'idle', text: tr('sp.ready') };
    }

    function open(s) {
      if (st.open === s.id) { st.open = ''; st.draft = null; return; }
      st.open = s.id; st.was = s.id; st.removing = false; st.values = {};
      st.draft = JSON.parse(JSON.stringify({ ...s, keys: { ...(s.keys || {}) } }));
    }
    function add() {
      st.open = '+'; st.was = ''; st.removing = false; st.values = {};
      st.draft = { id: '', name: '', kind: 'folder', what: [...(st.info?.what || [])], keep: 0, auth: 'none', keys: {}, path: '', url: '', folder: '', bucket: '', region: '', user: '' };
    }
    const kindOf = id => (st.info?.kinds || []).find(k => k.id === id) || { fields: [], auths: ['none'] };
    function setKind(k) { st.draft.kind = k; const auths = kindOf(k).auths; if (!auths.includes(st.draft.auth)) st.draft.auth = auths[0]; }
    function toggle(list, x) { const i = list.indexOf(x); if (i < 0) list.push(x); else list.splice(i, 1); }
    const keySlots = computed(() => (st.draft ? KEYS_OF[st.draft.auth] || [] : []));
    function suggestKey(slot) { const base = slug(st.draft.name || st.draft.id || 'speicher').toUpperCase().replace(/-/g, '_') || 'STORAGE'; return base + '_' + { id: 'KEY_ID', secret: 'SECRET', token: 'TOKEN', password: 'PASSWORD' }[slot]; }
    const hasHere = name => !!(list.value.find(s => s.id === st.was)?.keysHere || []).find(k => k.name === name && k.here);
    const keysOn = computed(() => (list.value.find(s => s.id === st.was)?.keysOn || []));

    async function act(route, body, done) {
      st.busy = true; st.error = ''; st.notice = '';
      try { const r = await arRequest(route, { body }); if (done) await done(r); await load(); }
      catch (e) { st.error = e.message; }
      finally { st.busy = false; }
    }
    function save() {
      const d = st.draft;
      if (!d.id) d.id = slug(d.name) || 'speicher';
      for (const slot of keySlots.value) if (!d.keys[slot]) d.keys[slot] = suggestKey(slot);
      return act('/storage', { storage: d, was: st.was || null }, async r => {
        // values typed here go into the .env (never into Brain); the field empties again
        for (const slot of keySlots.value) { const v = st.values[slot]; if (v) { await arRequest('/storage/secret', { body: { name: d.keys[slot], value: v } }); } }
        st.values = {};
        st.notice = tr('sp.saved'); st.open = r.id; st.was = r.id;
      });
    }
    const check = id => act('/storage/check', { id }, r => { st.checks[id] = r; }).catch(() => {});
    async function checkNow(id) {
      st.busy = true; st.error = '';
      try { st.checks[id] = await arRequest('/storage/check', { body: { id } }); }
      catch (e) { st.checks[id] = { ok: false, message: e.message }; }
      finally { st.busy = false; }
    }
    const remove = id => act('/storage/remove', { id }, () => { st.open = ''; st.draft = null; st.notice = tr('sp.removed'); });
    function toggleDefault(id) {
      const next = def.value.includes(id) ? def.value.filter(x => x !== id) : [...def.value, id];
      if (!next.length) return;
      return act('/storage/default', { store: next }, () => { st.notice = tr('sp.defaultSaved'); });
    }
    const checkText = id => { const c = st.checks[id]; if (!c) return ''; return c.ok ? tr(c.write ? 'sp.checkWrite' : 'sp.checkOk') : (c.message || tr('sp.notReachable')); };

    return { st, t, tr, list, def, nameOf, kindName, placeOf, subOf, stateOf, open, add, kindOf, setKind, toggle, keySlots, suggestKey, hasHere, keysOn,
      save, check, checkNow, remove, toggleDefault, checkText, KEEPS };
  },
  template: `
  <section class="ar-view rt-view sp-view">
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
    <p v-if="st.notice" class="hintline" role="status">{{ st.notice }}</p>
    <p v-if="st.loading" class="hintline" role="status">{{ t('ds.loading') }}</p>
    <template v-else-if="st.info">
      <div class="ar-heading">
        <h4>{{ tr('sp.where') }}</h4>
        <span class="sp-default"><span class="hintline">{{ tr('sp.default') }}</span>
          <button v-for="s in list" :key="s.id" type="button" class="chip" :aria-pressed="String(def.includes(s.id))" :disabled="st.busy || (def.length === 1 && def.includes(s.id))" @click="toggleDefault(s.id)">{{ def.includes(s.id) ? '✓ ' : '' }}{{ nameOf(s) }}</button>
        </span>
      </div>

      <section v-for="s in list" :key="s.id" class="rt-box">
        <header><b>{{ nameOf(s) }}</b><span v-if="def.includes(s.id)" class="ag-tag acc">{{ tr('rt.isDefault') }}</span><span class="hintline">{{ kindName(s.kind) }}</span></header>
        <button type="button" class="rt-row rt-click" :aria-expanded="String(st.open === s.id)" @click="open(s)">
          <span class="ar-status" :class="'ar-status-' + stateOf(s).cls"><i></i>{{ stateOf(s).text }}</span>
          <span class="rt-main"><b class="sp-place">{{ placeOf(s) }}</b><small>{{ subOf(s) }}</small></span>
          <span class="rt-can"><span v-for="w in st.info.what" :key="w" class="chip rt-chip" :class="{ 'sp-off': !s.what.includes(w) }">{{ tr('sp.what.' + w) }}</span></span>
          <span class="rt-right"><span class="hintline">{{ s.uses.length ? tr('rt.usedBy', { list: s.uses.join(', ') }) : tr('sp.unused') }}</span></span>
        </button>
        <div v-if="st.open === s.id && st.draft" class="rt-detail sp-detail">
          <form class="ar-column sp-form" @submit.prevent="save">
            <fieldset class="rt-fields" :disabled="st.busy">
              <div class="ar-field"><label :for="'sp-name-' + s.id">{{ tr('sp.name') }}</label><div class="ar-column"><input :id="'sp-name-' + s.id" v-model.trim="st.draft.name" class="ar-input" maxlength="80" :placeholder="nameOf(s)"></div></div>
              <div class="ar-field"><b>{{ tr('sp.kindLabel') }}</b><div class="ar-column">
                <select class="ar-input" :value="st.draft.kind" :disabled="s.builtIn" :aria-label="tr('sp.kindLabel')" @change="setKind($event.target.value)">
                  <option v-for="k in st.info.kinds" :key="k.id" :value="k.id" :disabled="!!k.builtIn && !s.builtIn">{{ kindName(k.id) }}</option>
                  <option v-for="k in st.info.soon" :key="k" disabled>{{ kindName(k) }} · {{ tr('where.soon') }}</option>
                </select>
                <span class="hintline">{{ tr('sp.kindHint') }}</span>
              </div></div>
              <template v-if="st.draft.kind === 'project'">
                <div class="ar-field"><b>{{ tr('sp.branch') }}</b><div class="ar-column"><label class="rt-check"><input v-model="st.draft.branch" type="checkbox"> {{ tr('sp.branchLabel') }}</label></div></div>
              </template>
              <div v-if="st.draft.kind === 'folder'" class="ar-field"><label :for="'sp-path-' + s.id">{{ tr('sp.path') }}</label><div class="ar-column"><input :id="'sp-path-' + s.id" v-model.trim="st.draft.path" class="ar-input mono sp-wide" required placeholder="C:\\Agent-Ergebnisse"><span class="hintline">{{ tr('sp.pathHint') }}</span></div></div>
              <div v-if="st.draft.kind === 's3' || st.draft.kind === 'webdav'" class="ar-field"><label :for="'sp-url-' + s.id">{{ tr('sp.address') }}</label><div class="ar-column">
                <input :id="'sp-url-' + s.id" v-model.trim="st.draft.url" class="ar-input mono sp-wide" required type="url" :placeholder="st.draft.kind === 's3' ? 'https://s3.eu-central-1.amazonaws.com' : 'https://cloud.example.com/remote.php/dav/files/ada'">
                <span class="sp-pair"><input v-if="st.draft.kind === 's3'" v-model.trim="st.draft.bucket" class="ar-input mono" required :aria-label="tr('sp.bucket')" :placeholder="tr('sp.bucket')"><input v-model.trim="st.draft.folder" class="ar-input mono" :aria-label="tr('sp.folder')" :placeholder="tr('sp.folder')"><input v-if="st.draft.kind === 's3'" v-model.trim="st.draft.region" class="ar-input mono" :aria-label="tr('sp.region')" :placeholder="tr('sp.region')"></span>
                <span class="hintline">{{ tr('sp.addressHint.' + st.draft.kind) }}</span>
              </div></div>
              <div v-if="kindOf(st.draft.kind).auths.some(a => a !== 'none') || st.draft.auth !== 'none'" class="ar-field"><b>{{ tr('sp.signIn') }}</b><div class="ar-column">
                <select v-model="st.draft.auth" class="ar-input" :aria-label="tr('sp.signIn')">
                  <option v-for="a in kindOf(st.draft.kind).auths" :key="a" :value="a">{{ tr('sp.auth.' + a) }}</option>
                  <option disabled>{{ tr('sp.auth.oauth') }} · {{ tr('where.soon') }}</option>
                </select>
                <div v-if="st.draft.auth === 'basic'" class="sp-cred"><span class="sp-k">{{ tr('sp.user') }}</span><input v-model.trim="st.draft.user" class="ar-input" required :aria-label="tr('sp.user')"></div>
                <div v-for="slot in keySlots" :key="slot" class="sp-cred">
                  <span class="sp-k">{{ tr('sp.slot.' + slot) }}</span>
                  <select v-model="st.draft.keys[slot]" class="ar-input mono sp-keyname" required :aria-label="tr('sp.keyName', { slot: tr('sp.slot.' + slot) })"><option value="" disabled>{{ t('sec.pick') }}</option><option v-for="n in [...new Set([...st.secretNames, st.draft.keys[slot]].filter(Boolean))]" :key="n" :value="n">{{ n }}</option></select>
                  <span v-if="st.draft.keys[slot] && hasHere(st.draft.keys[slot])" class="ar-status ar-status-done"><i></i>{{ tr('sp.set') }}</span>
                </div>
                <span class="hintline">{{ t('sec.pickHint') }}</span>
                <div v-if="keysOn.length" class="sp-cred"><span class="sp-k">{{ tr('sp.on') }}</span><span class="rt-can">
                  <span class="chip rt-chip" :class="{ 'sp-miss': keySlots.some(x => st.draft.keys[x] && !hasHere(st.draft.keys[x])) }">{{ keySlots.some(x => st.draft.keys[x] && !hasHere(st.draft.keys[x])) ? '! ' : '✓ ' }}{{ tr('where.here') }}</span>
                  <span v-for="r in keysOn" :key="r.runner" class="chip rt-chip" :class="{ 'sp-miss': r.missing.length }">{{ r.missing.length ? '! ' : '✓ ' }}{{ r.runner }}</span>
                </span></div>
                <span v-if="keysOn.length" class="hintline">{{ tr('sp.onHint') }}</span>
              </div></div>
              <div class="ar-field"><b>{{ tr('sp.whatLabel') }}</b><div class="ar-column"><span class="rt-can">
                <button v-for="w in st.info.what" :key="w" type="button" class="chip" :aria-pressed="String(st.draft.what.includes(w))" @click="toggle(st.draft.what, w)">{{ st.draft.what.includes(w) ? '✓ ' : '' }}{{ tr('sp.what.' + w) }}</button>
              </span></div></div>
              <div class="ar-field"><b>{{ tr('sp.keep') }}</b><div class="ar-column">
                <select v-model.number="st.draft.keep" class="ar-input sp-narrow" :aria-label="tr('sp.keep')"><option v-for="k in KEEPS" :key="k" :value="k">{{ k ? tr('sp.keepDays', { n: k }) : tr('sp.keepAlways') }}</option></select>
                <span v-if="st.draft.kind === 's3' || st.draft.kind === 'webdav' || st.draft.kind === 'assets'" class="hintline">{{ tr('sp.keepCloud') }}</span>
              </div></div>
              <div class="ar-actions">
                <button class="btn primary sm" type="submit">{{ tr('sp.save') }}</button>
                <button class="btn sm" type="button" @click="checkNow(s.id)">{{ tr('sp.check') }}</button>
                <span class="hintline" role="status">{{ checkText(s.id) }}</span>
                <template v-if="!st.removing"><button class="btn sm" type="button" @click="st.removing = true">{{ s.builtIn ? tr('sp.reset') : tr('sp.remove') }}</button></template>
                <span v-else class="rt-confirm" role="group"><span>{{ s.builtIn ? tr('sp.resetQ') : tr('sp.removeQ') }}</span><button class="btn sm" type="button" @click="st.removing = false">{{ tr('rt.cancel') }}</button><button class="btn sm" type="button" @click="remove(s.id)">{{ s.builtIn ? tr('sp.reset') : tr('sp.remove') }}</button></span>
              </div>
            </fieldset>
          </form>
        </div>
      </section>

      <section v-if="st.open === '+' && st.draft" class="rt-box">
        <header><b>{{ tr('sp.new') }}</b></header>
        <div class="rt-detail sp-detail">
          <form class="ar-column sp-form" @submit.prevent="save">
            <fieldset class="rt-fields" :disabled="st.busy">
              <div class="ar-field"><label for="sp-name-new">{{ tr('sp.name') }}</label><div class="ar-column"><input id="sp-name-new" v-model.trim="st.draft.name" class="ar-input" maxlength="80" required :placeholder="tr('sp.namePh')"></div></div>
              <div class="ar-field"><b>{{ tr('sp.kindLabel') }}</b><div class="ar-column">
                <select class="ar-input" :value="st.draft.kind" :aria-label="tr('sp.kindLabel')" @change="setKind($event.target.value)">
                  <option v-for="k in st.info.kinds.filter(k => !k.builtIn)" :key="k.id" :value="k.id">{{ kindName(k.id) }}</option>
                  <option v-for="k in st.info.soon" :key="k" disabled>{{ kindName(k) }} · {{ tr('where.soon') }}</option>
                </select>
              </div></div>
              <div v-if="st.draft.kind === 'folder'" class="ar-field"><label for="sp-path-new">{{ tr('sp.path') }}</label><div class="ar-column"><input id="sp-path-new" v-model.trim="st.draft.path" class="ar-input mono sp-wide" required placeholder="C:\\Agent-Ergebnisse"><span class="hintline">{{ tr('sp.pathHint') }}</span></div></div>
              <div v-if="st.draft.kind === 's3' || st.draft.kind === 'webdav'" class="ar-field"><label for="sp-url-new">{{ tr('sp.address') }}</label><div class="ar-column">
                <input id="sp-url-new" v-model.trim="st.draft.url" class="ar-input mono sp-wide" required type="url" :placeholder="st.draft.kind === 's3' ? 'https://s3.eu-central-1.amazonaws.com' : 'https://cloud.example.com/remote.php/dav/files/ada'">
                <span class="sp-pair"><input v-if="st.draft.kind === 's3'" v-model.trim="st.draft.bucket" class="ar-input mono" required :aria-label="tr('sp.bucket')" :placeholder="tr('sp.bucket')"><input v-model.trim="st.draft.folder" class="ar-input mono" :aria-label="tr('sp.folder')" :placeholder="tr('sp.folder')"><input v-if="st.draft.kind === 's3'" v-model.trim="st.draft.region" class="ar-input mono" :aria-label="tr('sp.region')" :placeholder="tr('sp.region')"></span>
                <span class="hintline">{{ tr('sp.addressHint.' + st.draft.kind) }}</span>
              </div></div>
              <div v-if="kindOf(st.draft.kind).auths.some(a => a !== 'none')" class="ar-field"><b>{{ tr('sp.signIn') }}</b><div class="ar-column">
                <select v-model="st.draft.auth" class="ar-input" :aria-label="tr('sp.signIn')"><option v-for="a in kindOf(st.draft.kind).auths" :key="a" :value="a">{{ tr('sp.auth.' + a) }}</option><option disabled>{{ tr('sp.auth.oauth') }} · {{ tr('where.soon') }}</option></select>
                <div v-if="st.draft.auth === 'basic'" class="sp-cred"><span class="sp-k">{{ tr('sp.user') }}</span><input v-model.trim="st.draft.user" class="ar-input" required :aria-label="tr('sp.user')"></div>
                <div v-for="slot in keySlots" :key="slot" class="sp-cred">
                  <span class="sp-k">{{ tr('sp.slot.' + slot) }}</span>
                  <select v-model="st.draft.keys[slot]" class="ar-input mono sp-keyname" required :aria-label="tr('sp.keyName', { slot: tr('sp.slot.' + slot) })"><option value="" disabled>{{ t('sec.pick') }}</option><option v-for="n in [...new Set([...st.secretNames, st.draft.keys[slot]].filter(Boolean))]" :key="n" :value="n">{{ n }}</option></select>
                </div>
                <span class="hintline">{{ t('sec.pickHint') }}</span>
              </div></div>
              <div class="ar-field"><b>{{ tr('sp.whatLabel') }}</b><div class="ar-column"><span class="rt-can">
                <button v-for="w in st.info.what" :key="w" type="button" class="chip" :aria-pressed="String(st.draft.what.includes(w))" @click="toggle(st.draft.what, w)">{{ st.draft.what.includes(w) ? '✓ ' : '' }}{{ tr('sp.what.' + w) }}</button>
              </span></div></div>
              <div class="ar-field"><b>{{ tr('sp.keep') }}</b><div class="ar-column"><select v-model.number="st.draft.keep" class="ar-input sp-narrow" :aria-label="tr('sp.keep')"><option v-for="k in KEEPS" :key="k" :value="k">{{ k ? tr('sp.keepDays', { n: k }) : tr('sp.keepAlways') }}</option></select></div></div>
              <div class="ar-actions"><button class="btn primary sm" type="submit">{{ tr('sp.save') }}</button><button class="btn sm" type="button" @click="st.open = ''; st.draft = null">{{ tr('rt.cancel') }}</button></div>
            </fieldset>
          </form>
        </div>
      </section>
      <div v-if="st.open !== '+'" class="ar-actions"><button class="btn sm" type="button" :disabled="st.busy" @click="add">+ {{ tr('sp.add') }}</button><span class="hintline">{{ tr('sp.addHint') }}</span></div>
    </template>
  </section>`,
};
