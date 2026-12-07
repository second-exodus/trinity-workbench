import { Icon } from './Icon.js';
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, openSettings } from '../core/store.js';
import { git, gitUi, loadGit, takeGit, watchGit } from '../core/git.js';
import DialogShell from './DialogShell.js';

/**
 * A · Git sichtbar (T-NAX6, design entwicklung/design/git-sichtbar.html): the branch next to the project in the head,
 * neutral (never a warning off main), with „↑ n“ (committed, not pushed) and „● n“ (changes Trinity holds instead of
 * committing them). A click opens the menu; from there the dialog of the held changes (choose, message, commit) and
 * the push dialog (every commit that goes out, with its origin; the whole branch, as git does it). Trinity never
 * pushes on its own: this dialog is the only way, and it shows first what goes out.
 */
export default {
  components: { Icon, DialogShell },
  setup() {
    const menu = ref(false), el = ref(null);
    const st = ref({ pick: {}, msg: '', busy: false, error: '', done: '' });
    const held = computed(() => git.pending.length);
    const ahead = computed(() => git.ahead.length);
    const src = s => t('gv.src.' + (s || 'you'));
    function openPending() {
      menu.value = false;
      const pick = {}; for (const e of git.pending) pick[e.id] = true;
      st.value = { pick, msg: 'trinity: ' + git.pending.map(e => e.what).join(', '), busy: false, error: '', done: '' };
      gitUi.open = 'pending';
    }
    function openPush() { menu.value = false; st.value = { pick: {}, msg: '', busy: false, error: '', done: '' }; gitUi.open = 'push'; }
    const chosen = computed(() => git.pending.filter(e => st.value.pick[e.id]));
    async function commitHeld() {
      st.value.busy = true; st.value.error = '';
      try {
        const r = await api.gitCommit(chosen.value.map(e => e.id), st.value.msg);
        takeGit(r);
        if (r.ok) gitUi.open = ''; else st.value.error = t('gv.err.commit');
      } catch (e) { st.value.error = e.message; }
      st.value.busy = false;
    }
    async function push() {
      st.value.busy = true; st.value.error = '';
      try {
        const r = await api.gitPush();
        takeGit(r);
        if (r.ok) gitUi.open = ''; else st.value.error = t('gv.err.push', { detail: r.detail || '' });
      } catch (e) { st.value.error = e.message; }
      st.value.busy = false;
    }
    const close = () => { gitUi.open = ''; };
    const away = e => { if (menu.value && el.value && !el.value.contains(e.target)) menu.value = false; };
    onMounted(() => { watchGit(); document.addEventListener('pointerdown', away); });
    onBeforeUnmount(() => document.removeEventListener('pointerdown', away));
    const settings = () => { menu.value = false; openSettings('sharing'); };
    const history = () => { menu.value = false; app.homeTab = 'history'; app.screen = 'home'; };
    return { t, git, gitUi, menu, el, st, held, ahead, src, chosen, openPending, openPush, commitHeld, push, close, settings, history, loadGit };
  },
  template: `
  <span v-if="git.ready && git.repo && git.branch" ref="el" class="gv-wrap">
    <button type="button" class="gv-chip" data-trinity="git.chip" :aria-expanded="String(menu)" aria-haspopup="menu" :title="t('gv.chip.title', { branch: git.branch })" @click="menu = !menu; if (menu) loadGit()">
      <Icon name="branch" class="gv-ic" />
      <span class="gv-br" :title="git.branch">{{ git.branch }}</span>
      <span v-if="ahead" class="gv-n" :title="ahead === 1 ? t('gv.ahead.one') : t('gv.ahead.n', { n: ahead })">↑&#8239;{{ ahead }}</span>
      <span v-if="held" class="gv-n held" :title="held === 1 ? t('gv.held.one') : t('gv.held.n', { n: held })">● {{ held }}</span>
    </button>
    <div v-if="menu" class="gv-menu" role="menu">
      <div class="gv-mh"><b>{{ t('gv.menu.branch', { branch: git.branch }) }}</b><small>{{ git.upstream ? t('gv.menu.upstream', { up: git.upstream }) : t('gv.menu.noUpstream') }}</small></div>
      <button v-if="held" type="button" role="menuitem" class="gv-mi" @click="openPending"><span>{{ held === 1 ? t('gv.held.one') : t('gv.held.n', { n: held }) }}</span><small>{{ t('gv.held.do') }}</small></button>
      <button type="button" role="menuitem" class="gv-mi" :disabled="!ahead" @click="openPush"><span>{{ ahead ? (ahead === 1 ? t('gv.ahead.one') : t('gv.ahead.n', { n: ahead })) : t('gv.ahead.none') }}</span><small>{{ t('gv.push.do') }}</small></button>
      <button type="button" role="menuitem" class="gv-mi" @click="history"><span>{{ t('gv.menu.history') }}</span><small>{{ t('gv.menu.history.hint') }}</small></button>
      <button type="button" role="menuitem" class="gv-mi" @click="settings"><span>{{ t('gv.menu.auto') }}</span><small>{{ t('gv.menu.auto.hint') }}</small></button>
    </div>
    <DialogShell v-if="gitUi.open === 'pending'" :title="git.pending.length === 1 ? t('gv.held.one') : t('gv.held.n', { n: git.pending.length })" size="md" @close="close">
      <p class="p">{{ t('gv.held.lead') }}</p>
      <div class="gv-groups">
        <div v-for="e in git.pending" :key="e.id" class="gv-grp">
          <label class="gv-gh"><input type="checkbox" v-model="st.pick[e.id]"><span class="gv-src">{{ src(e.src) }}</span><b>{{ e.what }}</b></label>
          <div v-for="f in e.files" :key="f" class="sk-f mod"><span>{{ f }}</span></div>
        </div>
      </div>
      <label class="gv-lbl" for="gv-held-msg">{{ t('gv.msg') }}</label>
      <input id="gv-held-msg" v-model="st.msg" class="inp mono" spellcheck="false">
      <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
      <template #foot><button class="btn" type="button" @click="close">{{ t('gv.later') }}</button><button class="btn primary" type="button" :disabled="st.busy || !chosen.length || !st.msg.trim()" @click="commitHeld">{{ t('gv.commit.n', { n: chosen.length }) }}</button></template>
    </DialogShell>
    <DialogShell v-if="gitUi.open === 'push'" :title="t('gv.push.title')" size="lg" @close="close">
      <p class="p">{{ t('gv.push.lead', { branch: git.branch, up: git.upstream || 'origin/' + git.branch, n: git.ahead.length }) }}</p>
      <div class="gv-cms">
        <div v-for="c in git.ahead" :key="c.hash" class="gv-cm"><span class="gv-src">{{ src(c.src) }}</span><div><b class="mono">{{ c.message }}</b><small>{{ c.files.length === 1 ? t('gv.file.one') : t('gv.file.n', { n: c.files.length }) }}<template v-if="c.files.length"> · {{ c.files[0] }}{{ c.files.length > 1 ? ' …' : '' }}</template></small></div></div>
      </div>
      <p class="hintline">{{ t('gv.push.never') }}</p>
      <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
      <template #foot><button class="btn" type="button" @click="close">{{ t('ssk.cancel') }}</button><button class="btn primary" type="button" :disabled="st.busy || !git.ahead.length" @click="push">{{ git.ahead.length === 1 ? t('gv.push.one') : t('gv.push.n', { n: git.ahead.length }) }}</button></template>
    </DialogShell>
  </span>`,
};
