import { computed, onMounted, reactive } from 'vue';
import { t } from '../core/i18n.js';
import { onAgentRuns } from '../core/live.js';

/**
 * Memory › Secrets (task T-AL6J, design entwicklung/design/secrets.html v3, user 2026-11-23). What the project needs,
 * for the whole team: name, kind, what for, in which Tresor the value lies, is it here, who may use it, who uses it —
 * never a value. Below the Tresore: made once and set up in full like Runner and Speicher (kind = adapter, address,
 * sign-in, check), one is the default for new secrets. A value only goes IN. Engine: lib/secrets.js,
 * lib/secret-vaults.js, routes lib/secrets-http.js. The same store from this machine's side: Einstellungen › Secrets.
 */
const tr = (k, v) => t('sec.' + k, v);
async function req(route, body) {
  const r = await fetch('/api/secrets' + route, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok || !j.ok) throw new Error(j.message || tr('error'));
  return j;
}
const ALLOW = ['team', 'me', 'github', 'azure'];

export default {
  setup() {
    const st = reactive({ data: null, loading: true, error: '', notice: '', busy: false, open: '', draft: null, was: '', value: '', removing: false,
      vOpen: '', vDraft: null, vWas: '', checks: {}, vRemoving: false });
    async function load() {
      try { st.data = await req(''); st.error = ''; } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onAgentRuns(load);
    const secrets = computed(() => st.data?.secrets || []);
    const vaults = computed(() => st.data?.vaults || []);
    const vaultName = id => { const v = vaults.value.find(x => x.id === id); return v ? (v.name || (v.builtIn ? tr('vault.builtIn.' + v.id) : v.id)) : id; };
    const usersText = s => (s.users || []).map(u => { const [k, id] = u.split(':'); return tr('user.' + k, { id }); }).join(', ');
    const allowText = a => (a.startsWith('runner:') ? tr('allow.runner', { group: a.slice(7) }) : tr('allow.' + a));

    async function act(route, body, done) {
      st.busy = true; st.error = ''; st.notice = '';
      try { const r = await req(route, body); if (done) await done(r); await load(); }
      catch (e) { st.error = e.message; }
      finally { st.busy = false; }
    }
    // a secret
    function open(s) {
      if (st.open === s.name) { st.open = ''; st.draft = null; return; }
      st.open = s.name; st.was = s.name; st.value = ''; st.removing = false;
      st.draft = { ...s, allow: [...s.allow] };
    }
    function add() { st.open = '+'; st.was = ''; st.value = ''; st.removing = false; st.draft = { name: '', kind: 'api-key', for: '', vault: st.data?.default || 'rechner', ref: '', allow: ['team'], renew: '' }; }
    function toggle(list, x) { const i = list.indexOf(x); if (i < 0) list.push(x); else if (list.length > 1) list.splice(i, 1); }
    const runnerGroup = reactive({ v: '' });
    function addRunner() { const g = runnerGroup.v.trim().toLowerCase(); if (/^[a-z0-9-]+$/.test(g) && !st.draft.allow.includes('runner:' + g)) st.draft.allow.push('runner:' + g); runnerGroup.v = ''; }
    const save = () => act('/save', { secret: st.draft, was: st.was || null }, async r => {
      if (st.value) await req('/value', { name: r.name, value: st.value });
      st.value = ''; st.notice = tr('saved'); st.open = r.name; st.was = r.name;
    });
    const remove = name => act('/remove', { name }, () => { st.open = ''; st.draft = null; st.notice = tr('removed'); });
    const adopt = name => act('/adopt', { name }, () => { st.notice = tr('adopted', { name }); });
    // a Tresor
    const kindOf = id => (st.data?.vaultKinds || []).find(k => k.id === id) || { fields: [], auths: ['none'] };
    function vOpen(v) {
      if (st.vOpen === v.id) { st.vOpen = ''; st.vDraft = null; return; }
      st.vOpen = v.id; st.vWas = v.id; st.vRemoving = false; st.vDraft = JSON.parse(JSON.stringify(v));
    }
    function vAdd() { st.vOpen = '+'; st.vWas = ''; st.vRemoving = false; st.vDraft = { id: '', name: '', kind: 'openbao', url: '', mount: 'secret', path: '', namespace: '', tenant: '', clientId: '', auth: 'token', keys: {}, for: [] }; }
    const SLOTS = { token: ['token'], approle: ['roleId', 'secretId'], 'client-secret': ['clientSecret'] };
    const slots = computed(() => (st.vDraft ? SLOTS[st.vDraft.auth] || [] : []));
    function setKind(k) { st.vDraft.kind = k; const a = kindOf(k).auths; if (!a.includes(st.vDraft.auth)) st.vDraft.auth = a[0]; }
    const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    const vSave = () => { if (!st.vDraft.id) st.vDraft.id = slug(st.vDraft.name) || 'tresor'; return act('/vault', { vault: st.vDraft, was: st.vWas || null }, r => { st.notice = tr('saved'); st.vOpen = r.id; st.vWas = r.id; }); };
    const vRemove = id => act('/vault/remove', { id }, () => { st.vOpen = ''; st.vDraft = null; st.notice = tr('removed'); });
    const vDefault = id => act('/vault/default', { id }, () => { st.notice = tr('defaultSaved'); });
    async function vCheck(id) {
      st.busy = true;
      try { st.checks[id] = await req('/vault/check', { id }); } catch (e) { st.checks[id] = { ok: false, message: e.message }; }
      finally { st.busy = false; }
    }
    const checkText = id => { const c = st.checks[id]; return !c ? '' : c.ok ? tr(c.write ? 'checkWrite' : 'checkOk') : (c.message || tr('notReachable')); };
    const envNames = computed(() => (st.data?.envOnly || []).map(x => x.name));
    return { st, t, tr, secrets, vaults, vaultName, usersText, allowText, open, add, toggle, runnerGroup, addRunner, save, remove, adopt, ALLOW,
      kindOf, vOpen, vAdd, slots, setKind, vSave, vRemove, vDefault, vCheck, checkText, envNames };
  },
  template: `
  <section class="sec-view">
    <div class="page-head"><div class="pd-top"><div class="ag-head"><h3 class="h">{{ tr('title') }}</h3><p class="p">{{ tr('lead') }}</p><span v-if="st.data" class="hintline">{{ st.data.file }}</span></div>
      <span v-if="st.data" class="pd-acts"><label class="sec-default" data-anleitung="secrets.default"><span class="hintline">{{ tr('defaultVault') }}</span>
        <select class="ar-input" :value="st.data.default" :disabled="st.busy" @change="vDefault($event.target.value)"><option v-for="v in vaults" :key="v.id" :value="v.id">{{ vaultName(v.id) }}</option></select></label>
        <button class="btn primary sm" type="button" data-anleitung="secrets.add" :disabled="st.busy" @click="add">+ {{ tr('secret') }}</button></span></div></div>
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
    <p v-if="st.notice" class="hintline" role="status">{{ st.notice }}</p>
    <p v-if="st.loading" class="hintline" role="status">{{ t('ds.loading') }}</p>
    <template v-else-if="st.data">
      <section class="rt-box">
        <div class="sec-head"><span data-anleitung="secrets.col.secret">{{ tr('col.secret') }}</span><span data-anleitung="secrets.col.vault">{{ tr('col.vault') }}</span><span data-anleitung="secrets.col.here">{{ tr('col.here') }}</span><span data-anleitung="secrets.col.users">{{ tr('col.users') }}</span></div>
        <p v-if="!secrets.length && st.open !== '+'" class="hintline sec-empty">{{ tr('empty') }}</p>
        <template v-for="s in secrets" :key="s.name">
          <button type="button" class="rt-row rt-click sec-row" :aria-expanded="String(st.open === s.name)" @click="open(s)">
            <span class="rt-main"><b class="mono">{{ s.name }}</b><small><span class="ag-tag">{{ tr('kind.' + s.kind) }}</span> {{ s.for }}<span v-if="s.renewState" class="sec-warn"> · {{ tr('renew.' + s.renewState, { date: s.renew }) }}</span></small></span>
            <span><span class="chip rt-chip">{{ vaultName(s.vault) }}</span></span>
            <span class="ar-status" :class="s.here ? 'ar-status-done' : 'ar-status-waiting'"><i></i>{{ s.here ? tr('here.yes') : tr('here.no') }}</span>
            <span class="rt-right"><span class="hintline">{{ usersText(s) || tr('unused') }}</span></span>
          </button>
          <div v-if="st.open === s.name && st.draft" class="rt-detail"><form class="ar-column sec-form" @submit.prevent="save"><fieldset class="rt-fields" :disabled="st.busy">
            <div class="ar-field"><b>{{ tr('name') }}</b><div class="ar-column"><input v-model.trim="st.draft.name" class="ar-input mono" required pattern="[A-Za-z_][A-Za-z0-9_]*" :aria-label="tr('name')"></div></div>
            <div class="ar-field"><b>{{ tr('kindLabel') }}</b><div class="ar-column"><select v-model="st.draft.kind" class="ar-input sec-narrow" :aria-label="tr('kindLabel')"><option v-for="k in st.data.kinds" :key="k" :value="k">{{ tr('kind.' + k) }}</option></select></div></div>
            <div class="ar-field"><b>{{ tr('for') }}</b><div class="ar-column"><input v-model.trim="st.draft.for" class="ar-input" maxlength="160" :aria-label="tr('for')"></div></div>
            <div class="ar-field"><b>{{ tr('vaultLabel') }}</b><div class="ar-column"><select v-model="st.draft.vault" class="ar-input sec-narrow" :aria-label="tr('vaultLabel')"><option v-for="v in vaults" :key="v.id" :value="v.id">{{ vaultName(v.id) }}</option></select>
              <input v-model.trim="st.draft.ref" class="ar-input mono sec-narrow" :placeholder="tr('refPh')" :aria-label="tr('ref')"></div></div>
            <div class="ar-field"><b>{{ tr('value') }}</b><div class="ar-column"><input v-model="st.value" class="ar-input sec-narrow" type="password" autocomplete="new-password" :placeholder="s.here ? tr('valueNew') : tr('valuePh')" :aria-label="tr('value')">
              <span class="hintline">{{ tr('valueHint') }}</span></div></div>
            <div class="ar-field"><b>{{ tr('allow') }}</b><div class="ar-column"><span class="rt-can">
              <button v-for="a in [...ALLOW, ...st.draft.allow.filter(x => x.startsWith('runner:'))]" :key="a" type="button" class="chip" :aria-pressed="String(st.draft.allow.includes(a))" @click="toggle(st.draft.allow, a)">{{ st.draft.allow.includes(a) ? '✓ ' : '' }}{{ allowText(a) }}</button>
              <input v-model.trim="runnerGroup.v" class="ar-input sec-group" :placeholder="tr('runnerPh')" :aria-label="tr('runnerPh')" @keydown.enter.prevent="addRunner"></span>
              <span class="hintline">{{ tr('deliver') }}</span></div></div>
            <div class="ar-field"><b>{{ tr('renewLabel') }}</b><div class="ar-column"><input v-model="st.draft.renew" class="ar-input sec-date" type="date" :aria-label="tr('renewLabel')"></div></div>
            <div class="ar-actions"><button class="btn primary sm" type="submit">{{ tr('save') }}</button>
              <button v-if="!st.removing" class="btn sm" type="button" @click="st.removing = true">{{ tr('remove') }}</button>
              <span v-else class="rt-confirm" role="group"><span>{{ tr('removeQ') }}</span><button class="btn sm" type="button" @click="st.removing = false">{{ tr('cancel') }}</button><button class="btn sm" type="button" @click="remove(s.name)">{{ tr('remove') }}</button></span></div>
          </fieldset></form></div>
        </template>
        <div v-if="st.open === '+' && st.draft" class="rt-detail"><form class="ar-column sec-form" @submit.prevent="save"><fieldset class="rt-fields" :disabled="st.busy">
          <div class="ar-field"><b>{{ tr('name') }}</b><div class="ar-column"><input v-model.trim="st.draft.name" class="ar-input mono" required pattern="[A-Za-z_][A-Za-z0-9_]*" placeholder="MAIL_TOKEN" :aria-label="tr('name')"></div></div>
          <div class="ar-field"><b>{{ tr('kindLabel') }}</b><div class="ar-column"><select v-model="st.draft.kind" class="ar-input sec-narrow" :aria-label="tr('kindLabel')"><option v-for="k in st.data.kinds" :key="k" :value="k">{{ tr('kind.' + k) }}</option></select></div></div>
          <div class="ar-field"><b>{{ tr('for') }}</b><div class="ar-column"><input v-model.trim="st.draft.for" class="ar-input" maxlength="160" :aria-label="tr('for')"></div></div>
          <div class="ar-field"><b>{{ tr('vaultLabel') }}</b><div class="ar-column"><select v-model="st.draft.vault" class="ar-input sec-narrow" :aria-label="tr('vaultLabel')"><option v-for="v in vaults" :key="v.id" :value="v.id">{{ vaultName(v.id) }}</option></select></div></div>
          <div class="ar-field"><b>{{ tr('value') }}</b><div class="ar-column"><input v-model="st.value" class="ar-input sec-narrow" type="password" autocomplete="new-password" :placeholder="tr('valuePh')" :aria-label="tr('value')"><span class="hintline">{{ tr('valueHint') }}</span></div></div>
          <div class="ar-actions"><button class="btn primary sm" type="submit">{{ tr('save') }}</button><button class="btn sm" type="button" @click="st.open = ''; st.draft = null">{{ tr('cancel') }}</button></div>
        </fieldset></form></div>
      </section>
      <p v-if="envNames.length" class="hintline sec-envonly">{{ tr('envOnly') }} <button v-for="n in envNames" :key="n" type="button" class="chip" :disabled="st.busy" @click="adopt(n)">+ {{ n }}</button></p>

      <div class="ar-heading"><h4 data-anleitung="secrets.vaults">{{ tr('vaults') }}</h4><span class="hintline">{{ tr('vaultsHint') }}</span></div>
      <section class="rt-box">
        <template v-for="v in vaults" :key="v.id">
          <button type="button" class="rt-row rt-click sec-vrow" :aria-expanded="String(st.vOpen === v.id)" :disabled="v.builtIn" @click="vOpen(v)">
            <span class="ar-status" :class="v.builtIn || v.keysHere ? 'ar-status-done' : 'ar-status-waiting'"><i></i>{{ v.builtIn || v.keysHere ? tr('ready') : tr('accessMissing') }}</span>
            <span class="rt-main"><b>{{ vaultName(v.id) }}</b><small>{{ tr('vkind.' + v.kind) }}</small></span>
            <span class="hintline">{{ v.builtIn ? tr('vwhere.' + v.kind) : [v.url, v.mount && v.path ? v.mount + '/' + v.path : v.mount].filter(Boolean).join(' · ') }}</span>
            <span class="rt-right"><span class="hintline">{{ tr('count', { n: v.count }) }}<template v-if="st.data.default === v.id"> · {{ tr('isDefault') }}</template></span></span>
          </button>
          <div v-if="st.vOpen === v.id && st.vDraft" class="rt-detail"><form class="ar-column sec-form" @submit.prevent="vSave"><fieldset class="rt-fields" :disabled="st.busy">
            <div class="ar-field"><b>{{ tr('name') }}</b><div class="ar-column"><input v-model.trim="st.vDraft.name" class="ar-input sec-narrow" maxlength="80" :aria-label="tr('name')"></div></div>
            <div class="ar-field"><b>{{ tr('kindLabel') }}</b><div class="ar-column"><select class="ar-input sec-narrow" :value="st.vDraft.kind" :aria-label="tr('kindLabel')" @change="setKind($event.target.value)">
              <option v-for="k in st.data.vaultKinds.filter(k => !k.builtIn)" :key="k.id" :value="k.id">{{ tr('vkind.' + k.id) }}</option>
              <option v-for="k in st.data.soon" :key="k" disabled>{{ tr('vkind.' + k) }} · {{ tr('soon') }}</option></select></div></div>
            <div class="ar-field"><b>{{ tr('address') }}</b><div class="ar-column"><input v-model.trim="st.vDraft.url" class="ar-input mono" type="url" required :placeholder="st.vDraft.kind === 'azure-kv' ? 'https://firma-kv.vault.azure.net' : 'https://vault.firma.de'" :aria-label="tr('address')">
              <span v-if="st.vDraft.kind === 'openbao'" class="sec-pair"><input v-model.trim="st.vDraft.mount" class="ar-input mono" :placeholder="tr('mount')" :aria-label="tr('mount')"><input v-model.trim="st.vDraft.path" class="ar-input mono" :placeholder="tr('path')" :aria-label="tr('path')"><input v-model.trim="st.vDraft.namespace" class="ar-input mono" :placeholder="tr('namespace')" :aria-label="tr('namespace')"></span>
              <span v-if="st.vDraft.kind === 'azure-kv'" class="sec-pair"><input v-model.trim="st.vDraft.tenant" class="ar-input mono" required :placeholder="tr('tenant')" :aria-label="tr('tenant')"><input v-model.trim="st.vDraft.clientId" class="ar-input mono" required :placeholder="tr('clientId')" :aria-label="tr('clientId')"></span>
              <span class="hintline">{{ tr('addressHint.' + st.vDraft.kind) }}</span></div></div>
            <div class="ar-field"><b>{{ tr('signIn') }}</b><div class="ar-column">
              <select v-model="st.vDraft.auth" class="ar-input sec-narrow" :aria-label="tr('signIn')"><option v-for="a in kindOf(st.vDraft.kind).auths" :key="a" :value="a">{{ tr('auth.' + a) }}</option></select>
              <span v-for="slot in slots" :key="slot" class="sec-pair"><span class="sec-k">{{ tr('slot.' + slot) }}</span>
                <select v-model="st.vDraft.keys[slot]" class="ar-input mono sec-narrow" required :aria-label="tr('slot.' + slot)"><option value="" disabled>{{ tr('pickEnv') }}</option><option v-for="n in [...new Set([...envNames, ...secrets.filter(s => s.vault === 'rechner').map(s => s.name), st.vDraft.keys[slot]].filter(Boolean))]" :key="n" :value="n">{{ n }}</option></select></span>
              <span class="hintline">{{ tr('accessHint') }}</span></div></div>
            <div class="ar-actions"><button class="btn primary sm" type="submit">{{ tr('save') }}</button><button class="btn sm" type="button" @click="vCheck(v.id)">{{ tr('check') }}</button><span class="hintline" role="status">{{ checkText(v.id) }}</span>
              <button v-if="!st.vRemoving" class="btn sm" type="button" @click="st.vRemoving = true">{{ tr('remove') }}</button>
              <span v-else class="rt-confirm" role="group"><span>{{ tr('vRemoveQ') }}</span><button class="btn sm" type="button" @click="st.vRemoving = false">{{ tr('cancel') }}</button><button class="btn sm" type="button" @click="vRemove(v.id)">{{ tr('remove') }}</button></span></div>
          </fieldset></form></div>
        </template>
        <div v-if="st.vOpen === '+' && st.vDraft" class="rt-detail"><form class="ar-column sec-form" @submit.prevent="vSave"><fieldset class="rt-fields" :disabled="st.busy">
          <div class="ar-field"><b>{{ tr('name') }}</b><div class="ar-column"><input v-model.trim="st.vDraft.name" class="ar-input sec-narrow" required maxlength="80" :placeholder="tr('vNamePh')" :aria-label="tr('name')"></div></div>
          <div class="ar-field"><b>{{ tr('kindLabel') }}</b><div class="ar-column"><select class="ar-input sec-narrow" :value="st.vDraft.kind" :aria-label="tr('kindLabel')" @change="setKind($event.target.value)">
            <option v-for="k in st.data.vaultKinds.filter(k => !k.builtIn)" :key="k.id" :value="k.id">{{ tr('vkind.' + k.id) }}</option>
            <option v-for="k in st.data.soon" :key="k" disabled>{{ tr('vkind.' + k) }} · {{ tr('soon') }}</option></select></div></div>
          <div class="ar-field"><b>{{ tr('address') }}</b><div class="ar-column"><input v-model.trim="st.vDraft.url" class="ar-input mono" type="url" required :placeholder="st.vDraft.kind === 'azure-kv' ? 'https://firma-kv.vault.azure.net' : 'https://vault.firma.de'" :aria-label="tr('address')">
            <span v-if="st.vDraft.kind === 'openbao'" class="sec-pair"><input v-model.trim="st.vDraft.mount" class="ar-input mono" :placeholder="tr('mount')" :aria-label="tr('mount')"><input v-model.trim="st.vDraft.path" class="ar-input mono" :placeholder="tr('path')" :aria-label="tr('path')"></span>
            <span v-if="st.vDraft.kind === 'azure-kv'" class="sec-pair"><input v-model.trim="st.vDraft.tenant" class="ar-input mono" required :placeholder="tr('tenant')" :aria-label="tr('tenant')"><input v-model.trim="st.vDraft.clientId" class="ar-input mono" required :placeholder="tr('clientId')" :aria-label="tr('clientId')"></span></div></div>
          <div class="ar-field"><b>{{ tr('signIn') }}</b><div class="ar-column">
            <select v-model="st.vDraft.auth" class="ar-input sec-narrow" :aria-label="tr('signIn')"><option v-for="a in kindOf(st.vDraft.kind).auths" :key="a" :value="a">{{ tr('auth.' + a) }}</option></select>
            <span v-for="slot in slots" :key="slot" class="sec-pair"><span class="sec-k">{{ tr('slot.' + slot) }}</span>
              <select v-model="st.vDraft.keys[slot]" class="ar-input mono sec-narrow" required :aria-label="tr('slot.' + slot)"><option value="" disabled>{{ tr('pickEnv') }}</option><option v-for="n in envNames" :key="n" :value="n">{{ n }}</option></select></span>
            <span class="hintline">{{ tr('accessHint') }}</span></div></div>
          <div class="ar-actions"><button class="btn primary sm" type="submit">{{ tr('save') }}</button><button class="btn sm" type="button" @click="st.vOpen = ''; st.vDraft = null">{{ tr('cancel') }}</button></div>
        </fieldset></form></div>
      </section>
      <div v-if="st.vOpen !== '+'" class="ar-actions"><button class="btn sm" type="button" data-anleitung="secrets.vault.add" :disabled="st.busy" @click="vAdd">+ {{ tr('vault') }}</button><span class="hintline">{{ tr('vaultsAdd') }}</span></div>
    </template>
  </section>`,
};
