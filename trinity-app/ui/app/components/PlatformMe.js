import { reactive, computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, loadFaces, myFace, loadConnection, inBrowser, browserBase, WORKBENCH_DOWNLOAD } from '../core/platform.js';
import { leaveOk } from '../core/leave.js';
import Avatar from './Avatar.js';

/**
 * "Angemeldet als" in the head of trinity-internal (contract 1.34, design entwicklung/design/internal-zugang-profil.html,
 * part 2): one's face and name; the menu says who and how one is signed in, opens Mein Profil and the settings, and
 * signs out. Signing out asks once, in the menu; the server ends the key (core: engine/lib/platform.js signOut), then
 * the part shows its connection, where one signs in again.
 */
export default {
  components: { Avatar },
  setup() {
    const st = reactive({ open: false, ask: false, busy: false, kept: false });
    const root = ref(null);
    onMounted(loadFaces);
    const me = computed(() => {
      const f = myFace();
      const name = (f && (f.displayName || f.name)) || (platform.me && platform.me.name) || '';
      return { id: (f && f.id) || (platform.me && platform.me.id) || '', name, handle: (f && f.handle) || '' };
    });
    // 1.61: a platform may allow several ways; a company account's person has an id o-… and a mail address
    const viaAccount = computed(() => !!(platform.me && String(platform.me.id || '').startsWith('o-')));
    // 1.63: a person of the way e-mail has an id m-…
    const viaMail = computed(() => !!(platform.me && String(platform.me.id || '').startsWith('m-')));
    const how = computed(() => t(viaMail.value ? 'pme.how.mail' : viaAccount.value || (platform.auth === 'oidc' && !platform.me) ? 'pme.how.oidc' : 'pme.how.invite'));
    const mail = computed(() => (platform.me && platform.me.email) || '');
    function toggle() { st.open = !st.open; st.ask = false; }
    function outside(e) { if (st.open && root.value && !root.value.contains(e.target)) { st.open = false; st.ask = false; } }
    function key(e) { if (e.key === 'Escape' && st.open) { st.open = false; st.ask = false; } }
    onMounted(() => { document.addEventListener('mousedown', outside); document.addEventListener('keydown', key); });
    onBeforeUnmount(() => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key); });
    async function go(where) { if (!(await leaveOk())) return; st.open = false; platform.settings = where; }
    async function signOut() {
      st.busy = true;
      if (inBrowser()) {
        try { await fetch(browserBase() + '/api/v1/me/sessions/current', { method: 'DELETE' }); } catch { /* the page below asks again */ }
        location.href = browserBase() + '/anmelden';
        return;
      }
      try {
        const r = await api.platformLeave(false);
        st.kept = r && r.server === 'kept';
        await loadConnection();
        st.open = false; st.ask = false;
        platform.settings = 'connection';
      } catch { /* stays open, the person can try again */ }
      st.busy = false;
    }
    // in the browser: the Workbench for one's own computer (in a workbench one has it already)
    const download = inBrowser() ? WORKBENCH_DOWNLOAD : '';
    return { t, platform, st, root, me, how, mail, toggle, go, signOut, download };
  },
  template: `
  <span v-if="platform.me" ref="root" class="pme">
    <button type="button" class="pme-btn" aria-haspopup="menu" :aria-expanded="String(st.open)" :title="t('pme.title', { name: me.name })" @click="toggle">
      <Avatar :name="me.name" :id="me.id" :size="28" /><span class="pme-name">{{ me.name }}</span>
    </button>
    <div v-if="st.open" class="pme-pop" role="menu">
      <div class="pme-who">
        <Avatar :name="me.name" :id="me.id" :size="40" />
        <span><b>{{ me.name }}</b><small v-if="me.handle" class="mono">@{{ me.handle }}</small><small v-if="mail">{{ mail }}</small><small>{{ how }}</small></span>
      </div>
      <button type="button" role="menuitem" @click="go('profile')">{{ t('mpf.h') }}</button>
      <button type="button" role="menuitem" @click="go('news')">{{ t('settings.title') }}</button>
      <a v-if="download" role="menuitem" class="pme-get" :href="download" rel="noopener">{{ t('pme.get') }}</a>
      <template v-if="!st.ask">
        <button type="button" role="menuitem" class="pme-out" @click="st.ask = true">{{ t('pme.out') }}</button>
      </template>
      <div v-else class="pme-ask" role="group" :aria-label="t('pme.out')">
        <p>{{ t('pme.out.ask') }}</p>
        <div><button type="button" class="link" :disabled="st.busy" @click="st.ask = false">{{ t('pst.cancel') }}</button><button type="button" class="btn sm primary bad" :disabled="st.busy" @click="signOut">{{ t('pme.out.yes') }}</button></div>
      </div>
    </div>
  </span>`,
};
