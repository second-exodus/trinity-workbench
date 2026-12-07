import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { projectName } from '../core/store.js';
import { community, openTake, loadMarks, openCommunity, openPuzzle, pathOf } from '../core/community.js';
import DialogShell from './DialogShell.js';
import { CmKv, CmChk } from './CommunityBits.js';

/**
 * CommunityTake — taking a version from trinity-community into this project, and the update of a taken one
 * (S4b, design sections 4 and 5). The community delivers no files: the engine fetches exactly this tag from the
 * author's repo, without hooks and credentials, and compares its commit with the announced one.
 *
 *   take    left where it goes (project, area, folder; free, or an own folder there: „Nicht übernehmen“ | „Ersetzen“),
 *           the files of the version; right where it comes from (repo, folder, tag, commit, licence). The same version
 *           already here says so; an older one opens the update instead.
 *   update  E3: the whole folder is replaced; before that which files change and a warning for what was changed here.
 *   refused a moved tag (no „Trotzdem“), a repo that is gone, nothing changed in the project.
 * Engine: engine/lib/community.js (takeCheck, take, updateCheck); the AI: trinity_community.
 */
const short = c => String(c || '').slice(0, 7);

export default {
  components: { DialogShell, CmKv, CmChk },
  props: { mode: { type: String, default: 'take' } },   // take | update
  setup(props) {
    const st = reactive({ loading: true, mode: props.mode, id: props.mode === 'update' ? community.update : community.take, c: null, error: '', choice: 'replace', busy: false, done: null });
    const batch = typeof st.id === 'object' && st.id ? st.id : null;
    const choices = reactive([]);
    const marked = computed(() => choices.some(row => row.selected && !row.done));
    const check = (action, id) => api.community(action, { id }).catch(() => ({ ok: false, error: 'unreachable' }));
    async function load() {
      if (batch) {
        for (const id of batch.ids) {
          const c = await check('take-check', id);
          choices.push({ id, c, selected: c.ok && c.mode === 'new', done: false, error: '' });
        }
        st.loading = false;
        return;
      }
      st.loading = true; st.error = ''; st.c = null;
      const r = await check(st.mode === 'update' ? 'update-check' : 'take-check', st.id);
      st.loading = false;
      // an older version of the same puzzle is here: this is an update (E3)
      if (r.ok && st.mode === 'take' && r.mode === 'update') { st.mode = 'update'; return load(); }
      st.c = r;
      if (!r.ok) st.error = r.error;
    }
    onMounted(load);
    const close = () => { if (!st.busy) { community.take = ''; community.update = ''; } };
    const it = computed(() => (st.c && st.c.item) || null);
    const takeVersion = (id, replace) => api.community('take', { id, replace }).catch(() => ({ ok: false, error: 'unreachable' }));
    async function take() {
      if (batch) {
        st.busy = true;
        for (const row of choices.filter(row => row.selected && !row.done)) {
          const r = await takeVersion(row.id, false);
          row.error = r.ok ? '' : r.error;
          row.done = r.ok;
        }
        st.busy = false;
        loadMarks(true);
        return;
      }
      st.busy = true; st.error = '';
      const r = await takeVersion(st.id, st.mode === 'update' || (st.c && st.c.mode === 'exists'));
      st.busy = false;
      if (!r.ok) { st.error = r.error; return; }
      st.done = r;
      loadMarks(true);
    }
    const from = computed(() => (it.value ? [
      [t('cmw.k.repo'), it.value.repo, true], [t('cmw.k.folder'), it.value.path, true], [t('cmw.k.tag'), it.value.tag, true],
      [t('cmw.k.commit'), short(it.value.commit), true, t('cmw.t.tagok')], [t('cmw.k.license'), it.value.license],
    ] : []));
    const fromUpdate = computed(() => (it.value && st.c && st.c.have ? [
      [t('cmw.k.repo'), it.value.repo, true], [t('cmw.k.folder'), it.value.path, true],
      [t('cmw.k.here'), st.c.have.tag + ' · ' + st.c.have.short, true], [t('cmw.k.new'), st.c.latest.tag + ' · ' + st.c.latest.short, true], [t('cmw.k.license'), it.value.license],
    ] : []));
    const v = tag => (String(tag || '').match(/-v(\d+)$/) || [])[1] || '';
    const title = computed(() => {
      if (batch) return t('cmw.batch.title');
      const n = it.value ? it.value.name : '';
      if (st.done) return t('cmw.t.doneTitle', { name: n });
      if (st.error === 'moved' || st.error === 'gone') return t('cmw.t.refused', { name: n });
      if (st.mode === 'update' && st.c && st.c.have) return t('cmw.u.title', { name: n, from: v(st.c.have.tag), to: v(st.c.latest.tag) });
      return t('cmw.t.title', { name: n, project: projectName() });
    });
    const scripts = computed(() => (st.c && st.c.scripts) || 0);
    const changedHere = computed(() => ((st.c && st.c.changedHere) || []).map(x => x.path));
    const repoShort = r => String(r || '').replace(/^https?:\/\//, '');
    const versions = () => { const u = (st.c && st.c.url) || ''; close(); openCommunity(pathOf(u)); };
    const inBrain = () => { const d = st.done; close(); openPuzzle(d.kind, d.name); };
    // S9: the comparison of the taken version with the new one, in the community (its tab „Versionen“, opened at the row)
    const changes = () => {
      const c = st.c, q = new URLSearchParams({ v: c.latest.tag, tab: 'versionen', bis: c.latest.tag, von: c.have.tag });
      close(); openCommunity(pathOf(c.url) + '?' + q.toString());
    };
    return { t, st, it, batch, choices, marked, openTake, close, take, load, from, fromUpdate, title, scripts, changedHere, repoShort, versions, inBrain, changes, short, projectName, v };
  },
  template: `
  <DialogShell :title="title" :size="st.done || st.error === 'moved' || st.error === 'gone' || st.c && st.c.mode === 'same' ? 'md' : 'lg'" :dismiss="!st.busy" @close="close">
    <p v-if="st.loading" class="hintline" role="status">{{ t('cmw.loading') }}</p>

    <div v-else-if="batch" class="cmw-box">
      <b v-if="batch.collection">{{ batch.collection }}</b>
      <div v-for="row in choices" :key="row.id" class="cmw-batch-row">
        <label><input v-model="row.selected" type="checkbox" :disabled="st.busy || row.done || row.c.mode !== 'new'">
          {{ row.c.item?.name || row.id }}
        </label>
        <small v-if="row.c.target">{{ row.c.target }}</small>
        <small v-if="row.done" role="status">✓</small>
        <small v-else-if="row.error || row.c.error" class="err" role="alert">{{ row.error || row.c.error }}</small>
        <button v-if="row.c.mode === 'exists' || row.c.mode === 'update'" type="button" class="btn" :disabled="st.busy" @click="openTake(row.id)">{{ t('cmw.batch.review') }}</button>
        <small v-else-if="row.c.mode === 'same'">{{ t('cmw.t.same', { tag: row.c.item.tag, target: row.c.target }) }}</small>
      </div>
    </div>

    <!-- Ergebnis -->
    <template v-else-if="st.done">
      <div class="cmw-box"><b>{{ t('cmw.result') }}</b>
        <CmChk ok :text="t('cmw.t.folder')" :sub="st.done.target + ' · ' + t('cmw.t.files', { n: st.done.files })" />
        <CmChk :ok="!!st.done.commit" :text="st.done.commit ? t('cmw.t.committed') : t('cmw.t.notcommitted')" :sub="st.done.commit ? t('cmw.t.committed.d', { commit: short(st.done.commit) }) : t('cmw.t.notcommitted.d')" />
        <CmChk ok :text="t('cmw.t.noted')" :sub="t('cmw.t.noted.d')" />
      </div>
      <p class="cmw-what">{{ t('cmw.t.next', { area: t('cmw.area.' + st.done.kind) }) }}</p>
    </template>

    <!-- abgelehnt: Tag verschoben, Repo weg -->
    <template v-else-if="(st.error === 'moved' || st.error === 'gone') && it">
      <p v-if="st.error === 'moved'" class="err" role="alert"><b>{{ t('cmw.t.moved', { tag: it.tag }) }}</b> <span>{{ t('cmw.t.moved.d', { commit: short(it.commit) }) }}</span></p>
      <p v-else class="err" role="alert"><b>{{ t('cmw.t.gone') }}</b> <span>{{ t('cmw.t.gone.d', { repo: repoShort(it.repo) }) }}</span></p>
      <CmKv :rows="from.slice(0, 3)" />
      <p class="cmw-what">{{ st.error === 'moved' ? t('cmw.t.moved.next', { by: it.by }) : t('cmw.t.gone.next', { by: it.by }) }}</p>
    </template>

    <p v-else-if="!st.c || !st.c.ok" class="err" role="alert"><b>{{ t('cmw.err.' + (['unreachable', 'not-connected', 'not-found', 'kind', 'missing', 'address', 'not-taken'].includes(st.error) ? st.error : 'other')) }}</b></p>

    <p v-else-if="st.c.mode === 'same'" class="cmw-what">{{ t('cmw.t.same', { tag: it.tag, target: st.c.target }) }}</p>

    <!-- Aktualisieren (E3) -->
    <template v-else-if="st.mode === 'update'">
      <div class="cmw-two">
        <div class="cmw-col">
          <div class="cmw-box"><b>{{ t('cmw.u.changes') }}<button v-if="st.c.url && st.c.have" type="button" class="link cmw-see" @click="changes">{{ t('cmw.u.see') }}</button></b>
            <div class="cmw-diff">
              <div v-for="f in st.c.files" :key="f.path"><span class="cmw-fs" :class="{ chg: f.state === 'changed', new: f.state === 'new' }">{{ t('cmw.u.s.' + f.state) }}</span><span class="mono">{{ f.path }}</span><small>{{ f.here ? t('cmw.u.here.' + f.here) : '' }}</small></div>
            </div>
          </div>
          <p v-if="changedHere.length" class="err" role="status"><b>{{ t(changedHere.length === 1 ? 'cmw.u.warn.one' : 'cmw.u.warn.n', { files: changedHere.join(', ') }) }}</b> <span>{{ t('cmw.u.warn.d', { files: changedHere.join(', ') }) }}</span></p>
        </div>
        <div class="cmw-col">
          <div class="cmw-box"><b>{{ t('cmw.from') }}</b><CmKv :rows="fromUpdate" /><CmChk ok :text="t('cmw.u.tagok')" /></div>
          <p class="cmw-what">{{ t('cmw.u.what', { by: it.by }) }}</p>
          <p v-if="st.error" class="err" role="alert"><b>{{ t('cmw.err.' + (['unreachable', 'exists', 'address', 'missing'].includes(st.error) ? st.error : 'other')) }}</b></p>
        </div>
      </div>
    </template>

    <!-- Übernehmen -->
    <template v-else>
      <div class="cmw-two">
        <div class="cmw-col">
          <div class="cmw-box"><b>{{ t('cmw.t.where') }}</b>
            <CmKv :rows="[[t('cmw.k.project'), projectName()], [t('cmw.k.area'), t('cmw.area.' + it.kind)], [t('cmw.k.folder'), st.c.target, true]]" />
            <CmChk v-if="st.c.mode === 'exists'" :ok="false" :text="t('cmw.t.exists')" :sub="st.c.exists && st.c.exists.own ? t('cmw.t.exists.own') : t('cmw.t.exists.taken')" />
            <CmChk v-else ok :text="t('cmw.t.free')" />
          </div>
          <div v-if="st.c.mode === 'exists'" class="field">
            <label>{{ t('cmw.t.what') }}</label>
            <span class="seg cmw-seg" role="radiogroup" :aria-label="t('cmw.t.what')"><button type="button" role="radio" :aria-checked="String(st.choice === 'no')" @click="st.choice = 'no'">{{ t('cmw.t.no') }}</button><button type="button" role="radio" :aria-checked="String(st.choice === 'replace')" @click="st.choice = 'replace'">{{ t('cmw.t.replace') }}</button></span>
            <small>{{ t('cmw.t.replace.d') }}</small>
          </div>
          <div v-if="st.c.files" class="cmw-box"><b>{{ t('cmw.t.filesH') }}</b>
            <div class="cmw-files mono"><span v-for="f in st.c.files" :key="f">{{ f }}</span></div>
            <small class="hintline">{{ scripts ? t(scripts === 1 ? 'cmw.t.scripts.one' : 'cmw.t.scripts.n', { n: scripts }) : t('cmw.t.scripts.none') }}</small>
          </div>
        </div>
        <div class="cmw-col">
          <div class="cmw-box"><b>{{ t('cmw.from') }}</b><CmKv :rows="from" /></div>
          <p class="cmw-what">{{ t('cmw.t.what.d', { by: it.by }) }}</p>
          <p v-if="st.error" class="err" role="alert"><b>{{ t('cmw.err.' + (['unreachable', 'exists', 'address', 'missing'].includes(st.error) ? st.error : 'other')) }}</b></p>
        </div>
      </div>
    </template>

    <template #foot>
      <template v-if="batch">
        <button type="button" class="btn" :disabled="st.busy" @click="close">{{ t('cmw.close') }}</button>
        <button type="button" class="btn primary" :disabled="st.busy || !marked" @click="take">{{ t('cmw.batch.take') }}</button>
      </template>
      <template v-else-if="st.done">
        <button type="button" class="btn" @click="inBrain">{{ t('cmw.t.inBrain') }}</button>
        <button type="button" class="btn primary" @click="close">{{ t('cmw.done') }}</button>
      </template>
      <template v-else-if="st.error === 'moved' && it">
        <button type="button" class="btn" @click="versions">{{ t('cmw.t.versions') }}</button>
        <button type="button" class="btn primary" @click="close">{{ t('cmw.close') }}</button>
      </template>
      <template v-else-if="st.error === 'gone' && it">
        <button type="button" class="btn" @click="load">{{ t('cmw.again') }}</button>
        <button type="button" class="btn primary" @click="close">{{ t('cmw.close') }}</button>
      </template>
      <template v-else-if="st.c && st.c.ok && st.c.mode !== 'same'">
        <span class="mono cmw-msg">{{ st.c.message }}</span>
        <button type="button" class="btn" @click="close">{{ t('cmw.cancel') }}</button>
        <button v-if="st.mode === 'update'" type="button" class="btn primary" :disabled="st.busy" @click="take">{{ t('cmw.u.go', { v: v(st.c.latest.tag) }) }}</button>
        <button v-else type="button" class="btn primary" :disabled="st.busy || (st.c.mode === 'exists' && st.choice !== 'replace')" @click="take">{{ st.c.mode === 'exists' ? t('cmw.t.go.replace') : t('cmw.t.go') }}</button>
      </template>
      <button v-else type="button" class="btn primary" @click="close">{{ t('cmw.close') }}</button>
    </template>
  </DialogShell>`,
};
