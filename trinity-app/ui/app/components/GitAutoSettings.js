import { reactive, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { git, loadGit, takeGit, gitUi } from '../core/git.js';

/**
 * Einstellungen › Teilen › „Von selbst committen“ (A · Git sichtbar, T-NAX6): which kinds of changes Trinity commits
 * at once. What is off is held and shows in the head as „● n“ until a person commits it (GitChip). The button
 * „Speichern und committen“ always commits: that is the person's own click. Gepusht wird nie von selbst.
 * The setting lives in config.json → git.auto (engine/lib/git-view.js) and is committed for the team.
 */
const KINDS = ['switches', 'remove', 'board', 'sources', 'assets'];

export default {
  setup() {
    const st = reactive({ busy: '', saved: '', error: '' });
    onMounted(loadGit);
    async function set(kind, on) {
      st.busy = kind; st.error = ''; st.saved = '';
      try {
        const r = await api.gitAuto(kind, on);
        takeGit(r);
        if (r.ok) st.saved = kind; else st.error = t('gv.err.auto');
      } catch (e) { st.error = e.message; }
      st.busy = '';
    }
    const isOn = k => (git.auto || {})[k] !== false;
    const onCount = () => KINDS.filter(isOn).length;
    const openHeld = () => { gitUi.open = 'pending'; };
    return { t, git, st, KINDS, set, isOn, onCount, openHeld };
  },
  template: `
  <div class="locks gv-auto" data-trinity="git.auto">
    <h4>{{ t('gv.auto.title') }}<span>{{ t('gv.auto.count', { n: onCount(), m: KINDS.length }) }}</span></h4>
    <p class="hintline gv-ah">{{ t('gv.auto.lead') }}<template v-if="git.pending.length"> · <button type="button" class="link" @click="openHeld">{{ git.pending.length === 1 ? t('gv.held.one') : t('gv.held.n', { n: git.pending.length }) }}</button></template></p>
    <div class="srow"><b>{{ t('gv.auto.button') }}<span class="ag-tag">{{ t('gv.auto.always') }}</span></b><small>{{ t('gv.auto.button.hint') }}</small></div>
    <div v-for="k in KINDS" :key="k" class="srow">
      <b>{{ t('gv.kind.' + k) }}</b>
      <small>{{ t('gv.kind.' + k + '.hint') }}<template v-if="st.saved === k"> · {{ t('ks.saved') }}</template></small>
      <span class="ep-ctl"><button class="sw" type="button" role="switch" :aria-checked="String(isOn(k))" :aria-label="t('gv.kind.' + k)" :disabled="st.busy === k" @click="set(k, !isOn(k))"></button></span>
    </div>
    <p v-if="st.error" class="err" role="alert">{{ st.error }}</p>
  </div>`,
};
