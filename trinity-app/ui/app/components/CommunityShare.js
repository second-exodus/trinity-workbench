import { reactive, computed, onMounted, ref } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { community, loadMarks, openCommunity, pathOf } from '../core/community.js';
import CommunityGallery from './CommunityGallery.js';
import DialogShell from './DialogShell.js';
import { CmKv, CmChk, CmSteps, CmCmd } from './CommunityBits.js';

/**
 * CommunityShare — an own puzzle into trinity-community (S4b, design section 3): three steps, Angaben, Pushen,
 * Anmelden. Angaben shows on the left what the person fills in (description, up to five tags with suggestions, the
 * SPDX licence as a must) and on the right what Trinity found and checked (repo, folder, namespace, next version;
 * committed, public repo, namespace linked: E2, before anything is written). „Vorbereiten“ writes trinity-share.json,
 * commits only that file and sets the tag locally. Pushing is the person's step: the exact command with „Kopieren“.
 * „Gepusht – anmelden“ tells the community; a tag that is not pushed yet is said, nothing is lost.
 * Engine: engine/lib/community.js (check, prepare, announce); the AI: trinity_community.
 */
const TAG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LICENSE = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,63}( (OR|AND|WITH) [A-Za-z0-9][A-Za-z0-9.+-]{0,63})*$/;
const short = c => String(c || '').slice(0, 7);

export default {
  components: { CommunityGallery, DialogShell, CmKv, CmChk, CmSteps, CmCmd },
  setup() {
    const who = community.share;
    const gallery = ref(null);
    const st = reactive({ loading: true, c: null, step: 1, description: '', tags: [], tagIn: '', license: '', busy: false, error: '', prep: null, notPushed: false, done: null });
    async function load() {
      st.loading = true; st.error = '';
      const r = await api.community('check', { kind: who.kind, name: who.name }).catch(() => ({ ok: false, error: 'unreachable' }));
      st.loading = false;
      if (!r.ok) { st.error = r.error; return; }
      const first = !st.c;
      st.c = r;
      if (first) {
        Object.assign(st, { description: r.description || '', tags: [...(r.tags || [])], license: r.license || '' });
        // prepared earlier and closed before announcing: straight to „Jetzt pushen“
        if (r.pending) { st.prep = { tag: r.pending.tag, commit: r.pending.commit, push: r.pending.push, repo: r.repo, path: r.path }; st.step = 2; }
      }
    }
    onMounted(load);
    const close = () => { if (!gallery.value?.busy) community.share = null; };
    const fail = computed(() => {
      const k = st.c && st.c.checks;
      if (!k) return '';
      if (!k.git || !k.remote) return 'remote';
      if (!k.committed) return 'commit';
      if (k.linked === false) return 'ns';
      return '';
    });
    const licenseOk = computed(() => LICENSE.test(st.license.trim()));
    function addTag(raw) {
      const x = String(raw || '').trim().toLowerCase().replace(/^#/, '');
      if (TAG.test(x) && !st.tags.includes(x) && st.tags.length < 5) st.tags.push(x);
    }
    function typed(e) {
      if (['Enter', ',', ' '].includes(e.key)) { e.preventDefault(); addTag(st.tagIn); st.tagIn = ''; }
      else if (e.key === 'Backspace' && !st.tagIn && st.tags.length) st.tags.pop();
    }
    const suggestions = computed(() => ((st.c && st.c.suggestions) || []).filter(x => !st.tags.includes(x)));
    async function prepare() {
      if (st.tagIn) { addTag(st.tagIn); st.tagIn = ''; }
      st.busy = true; st.error = '';
      const r = await api.community('prepare', { kind: who.kind, name: who.name, description: st.description, tags: st.tags, license: st.license.trim() }).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (!r.ok) { st.error = r.error; if (['uncommitted', 'not-linked'].includes(r.error)) load(); return; }
      st.prep = r; st.step = 2; st.notPushed = false;
    }
    async function announce() {
      if (st.done) { st.step = 4; return; }
      st.busy = true; st.error = '';
      const r = await api.community('announce', { kind: who.kind, name: who.name, tag: st.prep.tag }).catch(() => ({ ok: false, error: 'unreachable' }));
      st.busy = false;
      if (!r.ok && r.error === 'not-pushed') { st.notPushed = true; st.step = 3; return; }
      if (!r.ok) { st.error = r.error; return; }
      st.notPushed = false;
      st.done = r; st.step = 4;
      loadMarks(true);
    }
    const finish = () => { st.step = 5; };
    const look = () => { const u = st.done.url; close(); openCommunity(pathOf(u)); };
    const kindName = computed(() => t('cmw.kind.' + who.kind));
    return { t, community, who, st, gallery, close, fail, licenseOk, addTag, typed, suggestions, prepare, announce, finish, look, kindName, short };
  },
  template: `
  <DialogShell :title="st.step === 4 ? t('cmw.media.title') : st.step === 5 ? t('cmw.share.doneTitle', { name: who.name }) : t('cmw.share.title', { name: who.name })" :size="st.step === 4 ? 'wide' : st.step === 1 ? 'lg' : 'md'" :dismiss="!gallery?.busy" @close="close">
    <p v-if="st.loading && !st.c" class="hintline" role="status">{{ t('cmw.loading') }}</p>
    <p v-else-if="!st.c" class="err" role="alert"><b>{{ t('cmw.err.' + (['unreachable', 'signed-out', 'not-connected', 'missing'].includes(st.error) ? st.error : 'other')) }}</b></p>

    <!-- 1 Angaben -->
    <template v-else-if="st.step === 1">
      <CmSteps :n="1" />
      <div class="cmw-two">
        <div class="cmw-col">
          <CmKv :rows="[[t('cmw.f.kind'), kindName], [t('cmw.f.name'), who.name, false, t('cmw.f.name.from')]]" />
          <div class="field"><label for="cmw-d">{{ t('cmw.f.desc') }}</label><input id="cmw-d" v-model="st.description" class="inp" maxlength="300"><small>{{ t('cmw.f.desc.hint') }}</small></div>
          <div class="field">
            <label for="cmw-t">{{ t('cmw.f.tags') }} <small class="hintline">· {{ t('cmw.f.tags.n', { n: st.tags.length }) }}</small></label>
            <div class="cmw-tagin"><button v-for="x in st.tags" :key="x" type="button" class="cmw-tag" aria-pressed="true" :title="t('cmw.f.tags.remove')" @click="st.tags = st.tags.filter(y => y !== x)">#{{ x }} ✕</button><input id="cmw-t" v-model="st.tagIn" class="cmw-taginp" :placeholder="st.tags.length < 5 ? t('cmw.f.tags.ph') : ''" :disabled="st.tags.length >= 5" @keydown="typed" @blur="addTag(st.tagIn); st.tagIn = ''"></div>
            <div v-if="suggestions.length && st.tags.length < 5" class="cmw-sug"><small>{{ t('cmw.f.tags.sug') }}</small><button v-for="x in suggestions" :key="x" type="button" class="cmw-tag" @click="addTag(x)">#{{ x }}</button></div>
          </div>
          <div class="field"><label for="cmw-l">{{ t('cmw.f.license') }} <small class="hintline">· {{ t('cmw.f.must') }}</small></label><input id="cmw-l" v-model="st.license" class="inp mono" spellcheck="false" placeholder="MIT"><small>{{ t('cmw.f.license.hint') }}</small></div>
        </div>
        <div class="cmw-col">
          <div class="cmw-box"><b>{{ t('cmw.from') }}</b>
            <CmKv :rows="[[t('cmw.k.repo'), st.c.repo || '–', true], [t('cmw.k.folder'), st.c.path || '–', true], [t('cmw.k.ns'), st.c.namespace || '–', true], [t('cmw.k.version'), st.c.nextTag, true, t('cmw.k.tag')]]" />
          </div>
          <div class="cmw-box"><b>{{ t('cmw.checked') }}</b>
            <CmChk :ok="st.c.checks.committed" :text="st.c.checks.committed ? t('cmw.c.committed') : t('cmw.c.uncommitted')" :sub="st.c.checks.committed ? t('cmw.c.committed.d') : st.c.checks.dirty.map(f => (f.how === 'new' ? t('cmw.c.new') : t('cmw.c.changed')) + ': ' + f.file).join(' · ')" />
            <CmChk :ok="st.c.checks.remote" :text="st.c.checks.remote ? t('cmw.c.remote') : t('cmw.c.noremote')" :sub="st.c.checks.remote ? 'origin → ' + st.c.repo : t('cmw.c.noremote.d')" />
            <CmChk v-if="st.c.checks.remote" :ok="st.c.checks.linked === true" :text="st.c.checks.linked ? t('cmw.c.linked', { ns: st.c.namespace, handle: community.person ? community.person.handle : '' }) : st.c.checks.linked === false ? t('cmw.c.notlinked', { ns: st.c.namespace, handle: community.person ? community.person.handle : '' }) : t('cmw.c.nsunknown', { ns: st.c.namespace })" :sub="st.c.checks.linked ? t('cmw.c.linked.d') : t('cmw.c.notlinked.d')" />
            <CmChk v-else :ok="false" :text="t('cmw.c.nsnone')" :sub="t('cmw.c.nsnone.d')" />
          </div>
          <p v-if="fail === 'commit'" class="err" role="alert"><b>{{ t('cmw.e.commit') }}</b> <span>{{ t('cmw.e.commit.d') }}</span></p>
          <p v-else-if="fail === 'remote'" class="err" role="alert"><b>{{ t('cmw.e.remote') }}</b> <span>{{ t('cmw.e.remote.d') }} <code>git remote add origin https://…</code> {{ t('cmw.e.again') }}</span></p>
          <p v-else-if="fail === 'ns'" class="err" role="alert"><b>{{ t('cmw.e.ns', { ns: st.c.namespace }) }}</b> <span>{{ t('cmw.e.ns.d') }} <a class="link accent" :href="community.url + '/einstellungen'" target="_blank" rel="noopener">{{ t('cmw.e.ns.open') }} ↗</a></span></p>
          <p v-else class="cmw-what">{{ t('cmw.what.prepare.a') }} <code>trinity-share.json</code> {{ t('cmw.what.prepare.b') }} <code>{{ st.c.nextTag }}</code>. {{ t('cmw.what.prepare.c') }}</p>
          <p v-if="st.error" class="err" role="alert"><b>{{ t('cmw.err.' + (['unreachable', 'signed-out', 'license', 'uncommitted', 'not-linked'].includes(st.error) ? st.error : 'other')) }}</b></p>
        </div>
      </div>
    </template>

    <!-- 2 Pushen, 3 Anmelden (der Tag ist noch nicht im Repo) -->
    <template v-else-if="st.step === 2 || st.step === 3">
      <CmSteps :n="st.step" />
      <p v-if="st.done" class="cmw-what">{{ t('cmw.r.announced.d') }}</p>
      <div v-else class="cmw-box"><b>{{ t('cmw.prepared') }}</b>
        <CmChk ok :text="t('cmw.p.file')" :sub="t('cmw.p.file.d', { commit: short(st.prep.commit) })" />
        <CmChk ok :text="t('cmw.p.tag', { tag: st.prep.tag })" :sub="t('cmw.p.tag.d', { commit: short(st.prep.commit) })" />
        <CmChk :ok="false" :text="st.notPushed ? t('cmw.p.notseen') : t('cmw.p.notpushed')" :sub="st.notPushed ? t('cmw.p.notseen.d', { repo: st.prep.repo || (st.c && st.c.repo) }) : t('cmw.p.yours')" />
      </div>
      <p v-if="st.notPushed" class="err" role="alert"><b>{{ t('cmw.e.tag', { tag: st.prep.tag }) }}</b> <span>{{ t('cmw.e.tag.d') }}</span></p>
      <p v-if="st.error" class="err" role="alert"><b>{{ t('cmw.err.' + (['unreachable', 'signed-out', 'not-linked', 'repo-unreachable', 'host-down', 'commit', 'license', 'kind', 'share-file'].includes(st.error) ? st.error : 'other')) }}</b></p>
      <div v-if="!st.done" class="field"><label>{{ t('cmw.push.now') }}</label><CmCmd :text="st.notPushed ? 'git push origin ' + st.prep.tag : st.prep.push" /><small>{{ t('cmw.push.hint') }}</small></div>
    </template>

    <!-- Ergebnis -->
    <template v-else-if="st.step === 5">
      <CmSteps :n="5" />
      <div class="cmw-box"><b>{{ t('cmw.result') }}</b><CmChk ok :text="t('cmw.r.announced')" :sub="t('cmw.r.announced.d')" /></div>
      <div class="field"><label>{{ t('cmw.r.address') }}</label><CmCmd :text="st.done.url" /></div>
      <CmKv :rows="[[t('cmw.k.repo'), st.done.item.repo, true], [t('cmw.k.folder'), st.done.item.path, true], [t('cmw.k.tag'), st.done.item.tag, true], [t('cmw.k.commit'), short(st.done.item.commit), true], [t('cmw.k.license'), st.done.item.license, true]]" />
      <p class="cmw-what">{{ t('cmw.r.next', { name: who.name, tag: who.name + '-v' + ((parseInt(String(st.done.item.tag).split('-v').pop(), 10) || 0) + 1) }) }}</p>
    </template>

    <div v-if="st.done && st.step < 5" v-show="st.step === 4">
      <CmSteps :n="4" />
      <CommunityGallery ref="gallery" :id="st.done.item.id" @finish="finish" />
    </div>

    <template #foot>
      <template v-if="st.step === 1">
        <span v-if="st.c" class="mono cmw-msg">{{ st.c.message }}</span>
        <button type="button" class="btn" @click="close">{{ t('cmw.cancel') }}</button>
        <button v-if="fail" type="button" class="btn" :disabled="st.loading" @click="load">{{ t('cmw.recheck') }}</button>
        <button type="button" class="btn primary" :disabled="!st.c || !!fail || !licenseOk || st.busy" :title="!licenseOk ? t('cmw.f.license.hint') : null" @click="prepare">{{ t('cmw.prepare') }}</button>
      </template>
      <template v-else-if="st.step === 2 || st.step === 3">
        <button type="button" class="btn" @click="close">{{ t('cmw.later') }}</button>
        <button type="button" class="btn primary" :disabled="st.busy" @click="announce">{{ t(st.done ? 'cmw.media.next' : 'cmw.share.pushed') }}</button>
      </template>
      <template v-else-if="st.step === 4">
        <button type="button" class="btn" :disabled="gallery?.busy" @click="st.step = 3">{{ t('cmw.media.back') }}</button>
        <span v-if="!gallery?.canContinue" class="cmw-media-foot-reason" role="status">{{ gallery?.blockReason || t('cmw.media.loading') }}</span>
        <span v-else class="cmw-media-foot-reason"></span>
        <button type="button" class="btn primary" :disabled="!gallery?.canContinue" @click="gallery.next()">{{ t('cmw.media.next') }}</button>
      </template>
      <template v-else-if="st.step === 5">
        <button type="button" class="btn" @click="look">{{ t('cmw.r.look') }}</button>
        <button type="button" class="btn primary" @click="close">{{ t('cmw.done') }}</button>
      </template>
      <button v-else-if="st.step !== 4" type="button" class="btn" @click="close">{{ t('cmw.close') }}</button>
    </template>
  </DialogShell>`,
};
