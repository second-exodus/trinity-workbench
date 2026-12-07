import { ref, reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, loadTools } from '../core/tools.js';
import ConfirmRow from './ConfirmRow.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Secrets (T-AL6J, design entwicklung/design/secrets.html): first the project's secrets (Memory ›
 * Secrets) from this machine's side — is the value here, enter or change it (it goes into its Tresor, never back).
 * Then what stands only in this .env (not a secret of the project): the .env as a list — every variable with its value hidden, "Anzeigen"
 * shows one, change it, add a new one, remove one. Only this page on this machine, with the key of this server
 * run (engine/lib/tools-http.js). Below: the switch that lets Trinity read the values too (MCP trinity_keys) —
 * only the person turns it on, like the developer mode.
 * Design standard: one sentence, „Lädt …“ until the list is there, removing asks in the row first (the value is
 * nowhere else), errors as p.err, the switch as .sw with its badge.
 */
export default {
  components: { ConfirmRow, StateLine },
  setup() {
    const list = ref([]), shown = reactive({}), edit = reactive({ name: '', value: '', open: '' });
    const fresh = reactive({ name: '', value: '' });
    const msg = ref(''), bad = ref(false), aiKeys = ref(false), loading = ref(true), fail = ref(''), sure = ref('');
    // the project's secrets (lib/secrets.js): only names and whether the value is here; a value only goes in
    const proj = ref([]), vaults = ref([]), pv = reactive({ open: '', value: '' });
    async function loadProject() {
      try { const r = await fetch('/api/secrets'); const j = await r.json(); if (j.ok) { proj.value = j.secrets || []; vaults.value = j.vaults || []; } } catch { /* the .env list still works */ }
    }
    const vaultName = id => { const v = vaults.value.find(x => x.id === id); return v ? (v.name || (v.builtIn ? t('sec.vault.builtIn.' + v.id) : v.id)) : id; };
    async function setProject(name) {
      const r = await fetch('/api/secrets/value', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, value: pv.value }) }).then(x => x.json()).catch(() => ({ ok: false }));
      if (r.ok) { pv.open = ''; pv.value = ''; say(t('ky.saved', { name })); await loadProject(); await load(); } else say(r.message || t('ky.err.other'), true);
    }
    async function adopt(name) {
      const r = await fetch('/api/secrets/adopt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).then(x => x.json()).catch(() => ({ ok: false }));
      if (r.ok) { say(t('sec.adopted', { name })); await loadProject(); } else say(r.message || t('ky.err.other'), true);
    }
    const inProject = name => proj.value.some(p => p.name === name);
    const say = (s, b = false) => { msg.value = s; bad.value = b; };
    async function load() {
      loading.value = true; fail.value = '';
      if (!tools.key) await loadTools().catch(() => {});
      const r = await api.toolGet('keys', {}, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { list.value = r.fields || []; aiKeys.value = !!r.aiKeys; } else fail.value = t('ky.err.' + (r.error || 'other'));
      loading.value = false;
    }
    onMounted(() => { load(); loadProject(); });
    async function show(name) {
      if (shown[name] !== undefined) { delete shown[name]; return; }
      const r = await api.toolGet('keys/value', { name }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) shown[name] = r.value; else say(t('ky.err.other'), true);
    }
    async function copy(name) {
      let v = shown[name];
      if (v === undefined) { const r = await api.toolGet('keys/value', { name }, tools.key).catch(() => ({ ok: false })); v = r.ok ? r.value : ''; }
      try { await navigator.clipboard.writeText(v); say(t('ky.copied', { name })); } catch { say(t('ky.err.other'), true); }
    }
    async function save(name, value) {
      const r = await api.toolPost('keys', { name, value }, tools.key).catch(() => ({ ok: false, error: 'net' }));
      if (r.ok) { list.value = r.fields || []; if (shown[name] !== undefined) shown[name] = value; say(t('ky.saved', { name })); return true; }
      say(t('ky.err.' + (r.error || 'other')), true); return false;
    }
    async function saveEdit() { if (await save(edit.open, edit.value)) { edit.open = ''; edit.value = ''; } }
    async function add() { if (await save(fresh.name.trim(), fresh.value)) { fresh.name = fresh.value = ''; } }
    async function remove(name) {
      sure.value = '';
      const r = await api.toolPost('keys', { remove: name }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { list.value = r.fields || []; delete shown[name]; say(t('ky.removed', { name })); } else say(t('ky.err.other'), true);
    }
    async function setAi(on) {
      const r = await api.toolPost('flag', { flag: 'aiKeys', on }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { aiKeys.value = on; say(t(on ? 'ky.ai.on' : 'ky.ai.off')); } else say(t('ky.err.other'), true);
    }
    const startEdit = f => { edit.open = f.name; edit.value = shown[f.name] ?? ''; };
    return { t, list, shown, edit, fresh, msg, bad, aiKeys, loading, fail, sure, load, show, copy, saveEdit, add, remove, setAi, startEdit, proj, pv, vaultName, setProject, adopt, inProject };
  },
  template: `
  <p class="p ea-lead">{{ t('sec.settings.intro') }}</p>
  <StateLine v-if="loading" loading framed />
  <div v-else-if="fail" class="ea-err">
    <p class="err" role="alert"><b>{{ fail }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <button class="btn" type="button" @click="load">{{ t('ea.retry') }}</button>
  </div>
  <template v-else>
    <div v-if="proj.length" class="locks sky">
      <h4>{{ t('sec.settings.project') }}<span>{{ t('sec.settings.projectHint') }}</span></h4>
      <div v-for="p in proj" :key="p.name" class="tf-row sky-row">
        <span class="tf-t"><b class="mono">{{ p.name }}</b><small class="sky-state">{{ vaultName(p.vault) }} · <span class="ar-status" :class="p.here ? 'ar-status-done' : 'ar-status-failed'"><i></i>{{ p.here ? (p.vault === 'rechner' ? t('sec.settings.set') : t('sec.settings.fromVault')) : t('sec.settings.missing') }}</span></small></span>
        <span class="sky-acts"><button class="link" type="button" @click="pv.open = pv.open === p.name ? '' : p.name; pv.value = ''">{{ p.here ? t('sec.settings.change') : t('sec.settings.enter') }}</button></span>
        <form v-if="pv.open === p.name" class="sky-edit" @submit.prevent="setProject(p.name)">
          <input v-model="pv.value" class="inp mono" type="password" autocomplete="new-password" required :aria-label="p.name" spellcheck="false">
          <button class="btn primary" type="submit">{{ t('ky.save') }}</button>
          <button class="link" type="button" @click="pv.open = ''">{{ t('ssk.cancel') }}</button>
        </form>
      </div>
    </div>
    <div class="locks sky">
      <h4>{{ proj.length ? t('sec.settings.envOnly') : t('ky.list') }}<span>.env · {{ t('settings.who.me') }}</span></h4>
      <div v-for="f in list.filter(x => !inProject(x.name))" :key="f.name" class="tf-row sky-row">
        <span class="tf-t"><b class="mono">{{ f.name }}</b>
          <small v-if="!f.set" class="sky-miss">{{ t('ky.unset') }}{{ f.hint ? ' – ' + f.hint : '' }}</small>
          <small v-else-if="shown[f.name] !== undefined"><code>{{ shown[f.name] || '""' }}</code></small>
          <small v-else><code>••••••••••••</code></small>
        </span>
        <span class="sky-acts">
          <button v-if="f.set" class="link" type="button" @click="show(f.name)">{{ shown[f.name] !== undefined ? t('ky.hide') : t('ky.show') }}</button>
          <button v-if="f.set" class="link" type="button" @click="copy(f.name)">{{ t('aic.copy') }}</button>
          <button class="link" type="button" @click="startEdit(f)">{{ f.set ? t('ky.change') : t('ky.enter') }}</button>
          <button v-if="f.set" class="link" type="button" :aria-expanded="String(sure === f.name)" @click="sure = f.name">{{ t('ky.remove') }}</button>
          <button v-if="f.set" class="link" type="button" @click="adopt(f.name)">{{ t('sec.settings.adopt') }}</button>
        </span>
        <ConfirmRow v-if="sure === f.name" class="sky-sure" :question="t('ea.ky.remove.ask', { name: f.name })" @yes="remove(f.name)" @no="sure = ''" />
        <form v-if="edit.open === f.name" class="sky-edit" @submit.prevent="saveEdit">
          <input v-model="edit.value" class="inp mono" type="password" :aria-label="f.name" spellcheck="false" autocomplete="new-password">
          <button class="btn primary" type="submit">{{ t('ky.save') }}</button>
          <button class="link" type="button" @click="edit.open = ''">{{ t('ssk.cancel') }}</button>
        </form>
      </div>
      <form class="tf-row sky-new" @submit.prevent="add">
        <input v-model="fresh.name" class="inp mono" :placeholder="t('ky.new.name')" :aria-label="t('ky.new.name')" spellcheck="false" autocomplete="off">
        <input v-model="fresh.value" class="inp mono" type="password" :placeholder="t('ky.new.value')" :aria-label="t('ky.new.value')" spellcheck="false" autocomplete="new-password">
        <button class="btn" type="submit" :disabled="!fresh.name.trim()">+ {{ t('ky.add') }}</button>
      </form>
      <div v-if="msg" class="ea-msg"><p v-if="bad" class="err" role="alert"><b>{{ msg }}</b></p><p v-else class="note" role="status">{{ msg }}</p></div>
    </div>
    <div class="locks">
      <h4>{{ t('ea.ky.ai.box') }}</h4>
      <div class="srow">
        <b>{{ t('ky.ai.label') }}<span class="who">{{ t('settings.who.me') }}</span></b>
        <small>{{ t('ky.ai.text') }}</small>
        <button class="sw" type="button" role="switch" :aria-checked="String(aiKeys)" :aria-label="t('ky.ai.label')" @click="setAi(!aiKeys)"></button>
      </div>
    </div>
  </template>`,
};
