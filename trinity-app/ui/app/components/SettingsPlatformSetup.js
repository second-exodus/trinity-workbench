import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import StateLine from './StateLine.js';

/**
 * Einstellungen › Connectoren › Plattform einrichten — only for an admin of the platform.
 * What the company sets up: the platform's name, the company, the organisations whose repos
 * may report (one address prefix per line; the organisation of this project is offered).
 * It applies on the server at once. Below: who is on the platform, and how the server runs
 * (read only — that lives in its config file, because the server needs it to start).
 * D: the Gewerke (top level of the topic tree) with who belongs — each person sets it in the own profile, the admin
 * can change it here.
 * 1.61 Anmeldung: the ways people may sign in with (company account, invitation code, 1.63 e-mail; what the server can do is
 * setup.available, the company account only when its config names a provider) and the company addresses the
 * workbench shows at the company account. At least one way stays; sign-ins that exist stay valid.
 * Zugang und Freigabe (A7): the groups a project can be shown to (a name and who is in it) and own names for the
 * roles Operator, Redpill, Bluepill, Architect. Below that the backups: when and where the server backs up, the newest
 * ones, "Jetzt sichern".
 */
const ROLES = ['operator', 'redpill', 'bluepill', 'architect'];
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
export default {
  components: { StateLine },
  setup() {
    const st = reactive({ ways: [], domains: '', markers: true, words: '', download: '', loading: true, error: '', name: '', company: '', repos: '', people: [], setup: null, suggest: '', busy: false, saved: false, saveError: '', groups: [], roleNames: {}, newGroup: '', ws: { cpus: 2, memoryMb: 4096, hours: 8, perPerson: 2 } });
    const lines = () => st.repos.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    function fill(s) { Object.assign(st, { markers: s.testingMarkers !== false, words: (s.scanWords || []).join('\n'), download: s.workbenchDownload || '', name: s.name, company: s.company, repos: s.allowedRepos.join('\n'), setup: s.setup, groups: (s.groups || []).map(g => ({ ...g, members: [...g.members] })), roleNames: { ...(s.roleNames || {}) }, ws: { cpus: 2, memoryMb: 4096, hours: 8, perPerson: 2, ...(s.workspaces || {}) } });  st.ways = [...((s.setup && s.setup.ways) || [])]; st.domains = ((s.signIn && s.signIn.domains) || []).map(d => '@' + d).join(', '); }
    async function load() {
      try {
        const r = await api.platformSettings();
        if (!r.ok) { st.error = r.error; return; }
        fill(r.settings);
        Object.assign(st, { people: r.people, suggest: r.suggest, error: '' });
      } catch { st.error = 'unreachable'; } finally { st.loading = false; }
    }
    // the backups (the server makes one every night)
    const bk = reactive({ loading: true, error: '', list: [], dir: '', at: '', keep: 0, off: false, busy: false });
    async function loadBackups() {
      try { const r = await api.platformBackups(); if (r.ok) Object.assign(bk, { list: r.backups, dir: r.dir, at: r.at, keep: r.keep, off: r.off, error: '' }); else bk.error = r.error; }
      catch { bk.error = 'unreachable'; }
      bk.loading = false;
    }
    async function backupNow() {
      bk.busy = true; bk.error = '';
      try { const r = await api.platformBackupNow(); if (!r.ok) bk.error = r.error || 'server'; await loadBackups(); }
      catch { bk.error = 'unreachable'; }
      bk.busy = false;
    }
    const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    const stamp = iso => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    // D: the Gewerke (top level of the topic tree) with who belongs; each person sets it in the own profile, the
    // admin can change it here — saved with the rest, only what changed
    const gw = reactive({ list: [], was: {} });
    async function loadTrades() {
      try { const r = await api.platformTrades(); gw.list = (r.trades || []).map(x => ({ ...x, members: [...(x.members || [])] })); gw.was = Object.fromEntries(gw.list.map(x => [x.id, [...x.members].sort().join(',')])); } catch { gw.list = []; }
    }
    function toggleTrade(g, id) { g.members = g.members.includes(id) ? g.members.filter(x => x !== id) : [...g.members, id]; st.saved = false; }
    async function saveTrades() {
      for (const g of gw.list) {
        if ([...g.members].sort().join(',') === gw.was[g.id]) continue;
        const r = await api.platformSetTrade(g.id, g.members);
        if (!r.ok) return r.error || 'server';
      }
      await loadTrades();
      return '';
    }
    onMounted(() => { load(); loadBackups(); loadTrades(); });
    // 1.61: the sign-in ways; the last one cannot be taken away
    const avail = w => !!(st.setup && (st.setup.available || []).includes(w));
    function toggleWay(w) { st.ways = st.ways.includes(w) ? st.ways.filter(x => x !== w) : ['oidc', 'invite', 'mail'].filter(x => x === w || st.ways.includes(x)); st.saved = false; }
    const domainList = () => st.domains.split(/[\s,;]+/).map(x => x.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
    const canSuggest = computed(() => st.suggest && !lines().some(l => l.toLowerCase().replace(/\/+$/, '') === st.suggest.toLowerCase()));
    function addSuggest() { st.repos = [...lines(), st.suggest].join('\n'); st.saved = false; }
    async function save() {
      st.busy = true; st.saveError = ''; st.saved = false;
      try {
        const r = await api.platformSaveSettings({ name: st.name, company: st.company, allowedRepos: lines(), groups: st.groups, roleNames: st.roleNames, workspaces: st.ws, workbenchDownload: st.download, testingMarkers: st.markers, ...(st.setup && st.setup.available && st.ways.length ? { signIn: { ways: st.ways, domains: domainList() } } : {}), scanWords: st.words.split(/\r?\n/).map(w => w.trim()).filter(Boolean) });
        if (r.ok) { fill(r.settings); const e = await saveTrades(); if (e) st.saveError = e; else st.saved = true; } else st.saveError = r.error;
      } catch { st.saveError = 'unreachable'; } finally { st.busy = false; }
    }
    function addGroup() {
      const name = st.newGroup.trim(), id = slug(name);
      if (!id || st.groups.some(g => g.id === id)) return;
      st.groups.push({ id, name, members: [] }); st.newGroup = ''; st.saved = false;
    }
    function toggleMember(g, id) { g.members = g.members.includes(id) ? g.members.filter(x => x !== id) : [...g.members, id]; st.saved = false; }
    function dropGroup(g) { st.groups = st.groups.filter(x => x !== g); st.saved = false; }
    return { avail, toggleWay, gw, toggleTrade, t, st, save, addSuggest, canSuggest, lines, addGroup, toggleMember, dropGroup, ROLES, bk, backupNow, kb, stamp };
  },
  template: `
  <div class="ep-stack">
    <div class="locks cn-box">
      <h4>{{ t('cn.setup') }}<span>{{ t('ep.mx.cn.forall') }}</span></h4>
      <StateLine v-if="st.loading" loading />
      <div v-else-if="st.error" class="cn-in"><p class="err" role="alert">{{ t('cn.setup.err.' + st.error) }}</p></div>
      <form v-else class="cn-in cn-setup-form" @submit.prevent="save" @input="st.saved = false">
        <label class="cn-field">{{ t('cn.setup.name') }}<input v-model="st.name" class="inp" type="text"></label>
        <label class="cn-field">{{ t('cn.setup.company') }}<input v-model="st.company" class="inp" type="text"></label>
        <label class="cn-field">{{ t('pfa.words') }}<textarea v-model="st.words" class="inp" rows="3" spellcheck="false" :placeholder="t('pfa.words.ph')"></textarea></label>
        <!-- T-8XPK: „Testing“ at the tabs of new features (core/testing.js) -->
        <label class="cn-field cn-wide tt-admin"><span><input v-model="st.markers" type="checkbox" @change="st.saved = false"> {{ t('tt.admin') }}</span><small class="hintline">{{ t('tt.admin.hint') }}</small></label>
        <label class="cn-field">{{ t('pfa.download') }}<input v-model="st.download" class="inp" type="text" inputmode="url" spellcheck="false" :placeholder="t('pfa.download.ph')"></label>
        <label class="cn-field cn-wide">{{ t('cn.setup.repos') }}
          <textarea v-model="st.repos" class="inp mono" rows="3" spellcheck="false" :placeholder="t('cn.setup.repos.placeholder')"></textarea>
        </label>
        <small class="hintline cn-wide">{{ t('cn.setup.repos.desc') }}</small>
        <p v-if="!lines().length" class="err cn-wide">{{ t('cn.setup.repos.none') }}</p>
        <div class="cn-row cn-wide">
          <button v-if="canSuggest" type="button" class="link accent" @click="addSuggest">{{ t('cn.setup.repos.add', { org: st.suggest }) }}</button>
          <span v-else></span>
          <span class="cn-save">
            <small v-if="st.saved" class="note" role="status">{{ t('cn.setup.saved') }}</small>
            <button type="submit" class="btn primary" :disabled="st.busy || !st.name.trim()">{{ t('cn.setup.save') }}</button>
          </span>
        </div>
        <p v-if="st.saveError" class="err cn-wide" role="alert">{{ t('cn.setup.err.' + st.saveError) }}</p>
      </form>
    </div>
    <template v-if="!st.loading && !st.error">
      <!-- 1.61: how one signs in here; older servers do not say what they can (no setup.available) -->
      <div v-if="st.setup && st.setup.available && st.setup.auth !== 'open'" class="locks cn-box">
        <h4>{{ t('pfa.signin') }}<span>{{ t('ep.mx.cn.forall') }}</span></h4>
        <div class="cn-in cn-signin">
          <small class="hintline">{{ t('pfa.signin.desc') }}</small>
          <label v-for="w in ['oidc', 'invite', 'mail']" :key="w" class="cn-field cn-wide">
            <span><input type="checkbox" :checked="st.ways.includes(w)" :disabled="!avail(w) || (st.ways.length === 1 && st.ways.includes(w))" @change="toggleWay(w)"> <b>{{ t('pfa.signin.' + w) }}</b></span>
            <small class="hintline">{{ t(avail(w) ? 'pfa.signin.' + w + '.desc' : 'pfa.signin.' + w + '.off') }}</small>
          </label>
          <label v-if="st.ways.includes('oidc')" class="cn-field cn-wide">{{ t('pfa.signin.domains') }}<input v-model="st.domains" class="inp" type="text" spellcheck="false" :placeholder="t('pfa.signin.domains.ph')" @input="st.saved = false"><small class="hintline">{{ t('pfa.signin.domains.desc') }}</small></label>
          <div class="cn-row"><span></span><span class="cn-save"><small v-if="st.saved" class="note" role="status">{{ t('cn.setup.saved') }}</small><button type="button" class="btn primary" :disabled="st.busy || !st.name.trim() || !st.ways.length" @click="save">{{ t('cn.setup.save') }}</button></span></div>
        </div>
      </div>
      <div class="locks cn-box">
        <h4>{{ t(st.people.length === 1 ? 'cn.setup.people.one' : 'cn.setup.people', { n: st.people.length }) }}</h4>
        <div class="cn-in"><ul class="cn-people"><li v-for="p in st.people" :key="p.id">{{ p.name }}<small v-if="p.role === 'admin'" class="ag-tag">{{ t('cn.role.admin') }}</small></li></ul></div>
      </div>
      <div class="locks cn-box">
        <h4>{{ t('cn.groups') }}<span>{{ t('ep.mx.cn.groups.sum') }}</span></h4>
        <div class="cn-in">
          <small class="hintline">{{ t('cn.groups.desc') }}</small>
          <div v-for="g in st.groups" :key="g.id" class="cn-group">
            <div class="cn-row"><input v-model="g.name" class="inp" type="text" :aria-label="t('cn.groups.name')" @input="st.saved = false"><button type="button" class="link" @click="dropGroup(g)">{{ t('cn.groups.drop') }}</button></div>
            <div class="pac-groups"><button v-for="p in st.people" :key="p.id" type="button" class="chip" :aria-pressed="String(g.members.includes(p.id))" @click="toggleMember(g, p.id)">{{ p.name }}</button></div>
          </div>
          <div class="cn-row"><input v-model="st.newGroup" class="inp" type="text" :placeholder="t('cn.groups.new')" @keydown.enter.prevent="addGroup"><button type="button" class="btn" :disabled="!st.newGroup.trim()" @click="addGroup">{{ t('cn.groups.add') }}</button></div>
          <template v-if="gw.list.length">
            <b class="cn-subh">{{ t('plat.gewerk.setup') }}</b>
            <small class="hintline">{{ t('plat.gewerk.setup.desc') }}</small>
            <div v-for="g in gw.list" :key="g.id" class="cn-group">
              <div class="cn-row"><span>{{ g.name }} <small class="hintline">{{ t(g.members.length === 1 ? 'plat.gewerk.people.one' : 'plat.gewerk.people', { n: g.members.length }) }}</small></span></div>
              <div class="pac-groups"><button v-for="p in st.people" :key="p.id" type="button" class="chip" :aria-pressed="String(g.members.includes(p.id))" @click="toggleTrade(g, p.id)">{{ p.name }}</button></div>
            </div>
          </template>
          <b class="cn-subh">{{ t('cn.roles') }}</b>
          <div class="cn-roles"><label v-for="r in ROLES" :key="r" class="cn-field">{{ t('pac.role.' + r) }}<input v-model="st.roleNames[r]" class="inp" type="text" maxlength="40" :placeholder="t('pac.role.' + r)" @input="st.saved = false"></label></div>
          <b class="cn-subh">{{ t('cn.ws') }}</b>
          <small class="hintline">{{ t('cn.ws.desc') }}</small>
          <div class="cn-roles">
            <label class="cn-field">{{ t('cn.ws.cpus') }}<input v-model.number="st.ws.cpus" class="inp" type="number" min="0.25" max="64" step="0.25" @input="st.saved = false"></label>
            <label class="cn-field">{{ t('cn.ws.mem') }}<input v-model.number="st.ws.memoryMb" class="inp" type="number" min="256" max="262144" step="256" @input="st.saved = false"></label>
            <label class="cn-field">{{ t('cn.ws.hours') }}<input v-model.number="st.ws.hours" class="inp" type="number" min="0.25" max="168" step="0.25" @input="st.saved = false"></label>
            <label class="cn-field">{{ t('cn.ws.per') }}<input v-model.number="st.ws.perPerson" class="inp" type="number" min="0" max="20" step="1" @input="st.saved = false"></label>
          </div>
          <div class="cn-row"><span></span><span class="cn-save"><small v-if="st.saved" class="note" role="status">{{ t('cn.setup.saved') }}</small><button type="button" class="btn primary" :disabled="st.busy || !st.name.trim()" @click="save">{{ t('cn.setup.save') }}</button></span></div>
          <p v-if="st.saveError" class="err" role="alert">{{ t('cn.setup.err.' + st.saveError) }}</p>
        </div>
      </div>
      <div class="locks cn-box">
        <h4>{{ t('cn.backup') }}<span v-if="!bk.loading">{{ bk.off ? t('cn.backup.off') : t('cn.backup.when', { at: bk.at, keep: bk.keep }) }}</span></h4>
        <StateLine v-if="bk.loading" loading />
        <div v-else class="cn-in">
          <small class="hintline mono">{{ bk.dir }}</small>
          <ul class="cn-backups"><li v-for="b in bk.list" :key="b.name"><span class="mono">{{ b.name }}</span><small>{{ stamp(b.at) }} · {{ kb(b.bytes || 0) }}</small></li></ul>
          <p v-if="!bk.list.length" class="tf-empty">{{ t('cn.backup.none') }}</p>
          <small class="hintline">{{ t('cn.backup.restore') }}</small>
          <p v-if="bk.error" class="err" role="alert">{{ t('cn.backup.err', { error: bk.error }) }}</p>
          <div class="cn-row"><span></span><button type="button" class="btn" :disabled="bk.busy" @click="backupNow">{{ bk.busy ? t('cn.backup.busy') : t('cn.backup.now') }}</button></div>
        </div>
      </div>
      <div v-if="st.setup" class="locks cn-box">
        <h4>{{ t('cn.setup.tech') }}</h4>
        <div class="cn-in">
          <dl class="cn-tech">
            <dt>{{ t('cn.setup.tech.db') }}</dt><dd>{{ t('cn.setup.db.' + st.setup.db) }}</dd>
            <dt>{{ t('cn.setup.tech.auth') }}</dt><dd>{{ (st.setup.ways && st.setup.ways.length ? st.setup.ways : [st.setup.auth]).map(w => t('cn.setup.auth.' + w)).join(' · ') }}</dd>
            <dt>{{ t('cn.setup.tech.version') }}</dt><dd class="mono">{{ st.setup.server }} · {{ t('cn.setup.contract', { v: st.setup.contract }) }}</dd>
          </dl>
          <small class="hintline">{{ t('cn.setup.tech.desc') }}</small>
        </div>
      </div>
    </template>
  </div>`,
};
