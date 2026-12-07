import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';

/**
 * 1.50: „Wissen im internal teilen“ — this project's box above its own documentation in trinity-internal (PlatformPuzzles,
 * local). Off until someone of the team chooses Doku-Typen and shares them; then everyone who sees the project reads and
 * searches them, also their AI by MCP. The server keeps which types are shared, so every workbench of the team sees it
 * and can bring it up to date when the documents here changed. The same as trinity_share knowledge-share.
 */
export default {
  setup() {
    const st = reactive({ loading: true, s: null, pick: [], busy: false, msg: '', bad: false, open: false });
    async function load() {
      st.loading = true;
      st.s = await api.platformKnowledgeState().catch(() => null);
      st.pick = st.s && st.s.shared ? [...st.s.shared.types] : [];
      st.loading = false;
    }
    onMounted(load);
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const ERR = { 'not-in-team': 'kn.err.team', big: 'kn.err.big', 'not-connected': 'kn.err.connect', 'no-repo': 'kn.err.repo', unreachable: 'kn.err.reach' };
    // 1.59: how much the server takes (GET /about limits.knowledge, else the limits up to 1.58)
    const limit = l => (l && l.files ? ' ' + t('kn.limit', { files: l.files, kb: l.fileKb, mb: l.totalMb }) : '');
    // what stayed out, plainly: up to three files by name, more per Doku-Typ with how many (skipped, left of the engine)
    function leftOut(r) {
      const paths = r.skipped || [], left = r.left || [];
      const n = paths.length || left.reduce((x, l) => x + l.files, 0);
      if (!n) return '';
      const list = paths.length && paths.length <= 3 ? paths.join(', ') : left.map(l => l.name + ' (' + l.files + ')').join(', ');
      return t(n === 1 ? 'kn.skipped.one' : 'kn.skipped', { n, list }) + limit(r.limits);
    }
    async function run(body, done) {
      st.busy = true; say('');
      const r = await api.platformKnowledgeShare(body).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (!r.ok) return say(t(ERR[r.error] || 'kn.err') + (r.error === 'big' ? limit(r.limits) : ''), true);
      await load(); st.open = false;
      const out = leftOut(r);
      say(done + (out ? ' ' + out : ''));
    }
    const share = () => run({ types: st.pick }, t('kn.shared.done'));
    const refresh = () => run({}, t('kn.refreshed'));
    const stop = () => run({ remove: true }, t('kn.stopped'));
    // Automatisch aktualisieren: this person's switch (engine/lib/platform-knowledge.js auto), on by default
    async function setAuto(on) { const r = await api.platformKnowledgeShare({ auto: on }).catch(() => null); if (r && r.ok && st.s) st.s.auto = r.auto; }
    const toggle = id => { st.pick = st.pick.includes(id) ? st.pick.filter(x => x !== id) : [...st.pick, id]; };
    const names = computed(() => (st.s && st.s.shared ? st.s.shared.types.map(id => (st.s.types.find(x => x.id === id) || { name: id }).name).join(', ') : ''));
    const when = iso => { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return ''; } };
    // counted like the Doku page: documents, without each type's own DOCS.md
    const docsN = computed(() => (st.s && st.s.shared ? st.s.shared.list.filter(f => !/^[^/]+\/DOCS\.md$/.test(f.path)).length : 0));
    // what of the shared Doku-Typen does not fit on the server, also after reloading (state left)
    const missing = computed(() => (st.s && st.s.shared && st.s.left ? leftOut({ left: st.s.left, limits: st.s.limits }) : ''));
    return { t, st, share, refresh, stop, toggle, names, when, docsN, setAuto, missing };
  },
  template: `
  <div class="locks cn-box cn-wrap kns" data-trinity="internal.knowledge.share">
    <h4>{{ t('kn.share.h') }}<span>{{ st.s && st.s.shared ? t('kn.on') : t('kn.off') }}</span></h4>
    <div class="cn-in kns-in">
      <p class="kns-lead">{{ t('kn.share.lead') }}</p>
      <p v-if="st.loading" class="hintline">{{ t('rpx.loading') }}</p>
      <p v-else-if="!st.s || !st.s.connected" class="hintline">{{ t('kn.err.connect') }}</p>
      <template v-else>
        <p v-if="st.s.shared" class="kns-now"><b>{{ names }}</b> · {{ t(docsN === 1 ? 'kn.head.one' : 'kn.head', { n: docsN, date: when(st.s.shared.updated) }) }}<span v-if="st.s.changed" class="kns-changed"> · {{ t('kn.changed') }}</span></p>
        <p v-if="missing" class="hintline" data-trinity="internal.knowledge.missing">{{ missing }}</p>
        <div v-if="!st.s.shared || st.open" class="kns-types" role="group" :aria-label="t('kn.types')">
          <label v-for="ty in st.s.types" :key="ty.id" class="kns-type"><input type="checkbox" :checked="st.pick.includes(ty.id)" @change="toggle(ty.id)"><span>{{ ty.name }}</span><small>{{ t(ty.count === 1 ? 'kn.count.one' : 'kn.count', { n: ty.count }) }}</small></label>
          <p v-if="!st.s.types.length" class="hintline">{{ t('kn.noTypes') }}</p>
        </div>
        <label v-if="st.s.shared" class="kns-auto"><input type="checkbox" :checked="st.s.auto !== false" data-trinity="internal.knowledge.auto" @change="setAuto($event.target.checked)"><span><b>{{ t('kn.auto') }}</b><small>{{ t('kn.auto.d') }}</small></span></label>
        <div class="dzp-acts">
          <button v-if="!st.s.shared || st.open" class="btn primary" type="button" :disabled="st.busy || !st.pick.length" @click="share">{{ st.s.shared ? t('kn.save') : t('kn.share') }}</button>
          <template v-if="st.s.shared && !st.open">
            <button class="btn" :class="{ primary: st.s.changed }" type="button" :disabled="st.busy" @click="refresh">{{ t('kn.refresh') }}</button>
            <button class="btn" type="button" :disabled="st.busy" @click="st.open = true">{{ t('kn.choose') }}</button>
            <button class="btn" type="button" :disabled="st.busy" @click="stop">{{ t('kn.stop') }}</button>
          </template>
        </div>
      </template>
      <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
    </div>
  </div>`,
};
