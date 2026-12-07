import { computed, onMounted, reactive } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app, show } from '../core/store.js';
import { platform } from '../core/platform.js';
import { updates, loadUpdates, runUpdate, takeDone } from '../core/updates.js';

/**
 * Einstellungen › Updates (draft „Updates und Mnemorya“ Fassung 6, docs/updates.md): which version runs, the newest with
 * its notes and „Aktualisieren“ (core/updates.js), the steps while it runs, „Aktualisiert auf …“ after the reload.
 * A copy from the source repo or with own changes shows the new version and why it is not taken here. Below, newer
 * versions of puzzles taken from trinity-internal (the same check as their hints, /api/platform/updates).
 */
export default {
  setup() {
    const st = reactive({ parts: [] });
    onMounted(async () => {
      takeDone();
      loadUpdates(false);
      if (platform.url) {
        const r = await api.platformUpdates().catch(() => null);
        st.parts = Object.entries((r && r.parts) || {}).filter(([, p]) => p.latest > p.have).map(([key, p]) => ({ key, kind: p.kind, name: p.name, latest: p.latest }));
      }
    });
    const STEPS = ['upd.step.fetch', 'upd.step.restart', 'upd.step.reload'];
    const lead = computed(() => (updates.latest && updates.newer ? updates.latest : null));
    const look = () => loadUpdates(true);
    function openParts() { const k = st.parts[0] && st.parts[0].kind; show('home'); if (k) app.homeTab = k; }
    return { t, updates, st, STEPS, lead, look, runUpdate, openParts };
  },
  template: `
  <div class="upd">
    <p class="p ea-lead">{{ t('upd.lead') }}</p>
    <div v-if="updates.done" class="locks upd-box upd-done">
      <p class="upd-ok"><span aria-hidden="true">✓</span> {{ t('upd.done', { version: updates.done.version }) }}</p>
      <ul v-if="updates.done.notes && updates.done.notes.length" class="upd-notes"><li v-for="(n, i) in updates.done.notes" :key="i">{{ n }}</li></ul>
    </div>
    <div v-else-if="lead" class="locks upd-box">
      <div class="upd-head"><span class="upd-new">{{ t('upd.new') }}</span><b>Trinity {{ lead.version }}</b><small>{{ t('upd.have', { version: updates.current }) }}</small></div>
      <ul v-if="lead.notes && lead.notes.length" class="upd-notes"><li v-for="(n, i) in lead.notes" :key="i">{{ n }}</li></ul>
      <ol v-if="updates.phase === 'running'" class="upd-steps" aria-live="polite">
        <li v-for="(s, i) in STEPS" :key="s" :class="{ done: updates.step > i + 1, now: updates.step === i + 1 }">{{ t(s) }}{{ updates.step === i + 1 ? ' …' : '' }}</li>
      </ol>
      <template v-else-if="updates.canUpdate">
        <div class="upd-acts"><button class="btn primary" type="button" @click="runUpdate">{{ t('upd.go') }}</button><a class="link" :href="lead.url" target="_blank" rel="noopener">{{ t('upd.all') }} ↗</a></div>
        <p class="upd-note">{{ t('upd.only') }}</p>
      </template>
      <template v-else>
        <p class="upd-note">{{ t('upd.why.' + (updates.why || 'source')) }}</p>
        <div class="upd-acts"><a class="link" :href="lead.url" target="_blank" rel="noopener">{{ t('upd.all') }} ↗</a></div>
      </template>
      <p v-if="updates.phase === 'error'" class="err" role="alert"><b>{{ t('upd.err.' + (updates.error === 'restart' ? 'restart' : updates.error === 'unreachable' ? 'reach' : 'git')) }}</b></p>
    </div>
    <div v-else class="locks upd-box">
      <div class="srow">
        <b>{{ updates.current ? t('upd.current', { version: updates.current }) : t('upd.current.none') }}</b>
        <small>{{ !updates.loaded ? t('upd.looking') : updates.ok ? t('upd.uptodate') : t('upd.err.reach') }}</small>
        <span class="ea-ctl"><button class="btn" type="button" :disabled="!updates.loaded" @click="look">{{ t('upd.look') }}</button></span>
      </div>
    </div>
    <div v-if="st.parts.length" class="locks upd-box upd-parts">
      <div class="srow">
        <b>{{ t('upd.parts') }}</b>
        <small>{{ t('upd.parts.n', { n: st.parts.length, names: st.parts.slice(0, 3).map(p => p.name + ' v' + p.latest).join(', ') }) }}</small>
        <span class="ea-ctl"><button class="link accent" type="button" @click="openParts">{{ t('upd.parts.go') }} ›</button></span>
      </div>
    </div>
  </div>`,
};
