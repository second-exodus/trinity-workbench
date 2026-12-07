import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { app, show, openSettings } from '../core/store.js';
import { verlauf, running } from '../core/history.js';
import LiveView from '../components/LiveView.js';
import PageHead from '../components/PageHead.js';

/**
 * Live, opened from the button in the bar (or straight away, Einstellungen › Live). Two tabs:
 * Aktuell — every session that runs right now, side by side; Alle Abläufe — every session on
 * this machine with a search. The canvas itself is components/LiveView.js.
 */
export default {
  components: { LiveView, PageHead },
  setup() {
    const now = computed(() => running().slice(0, 3));
    const more = computed(() => Math.max(0, running().length - 3));
    return { t, app, show, openSettings, verlauf, now, more };
  },
  template: `
  <section class="live-screen">
    <div class="live-head ue-livehead">
      <PageHead :title="t('lv.title')" :text="t('lv.sub')">
        <template #actions><button type="button" class="link" @click="openSettings('live')">{{ t('lv.settings') }}</button></template>
      </PageHead>
      <div class="vtabs ue-livetabs" role="tablist" :aria-label="t('lv.title')">
        <button class="vt" type="button" role="tab" :aria-selected="String(app.liveTab === 'now')" @click="app.liveTab = 'now'">{{ t('lv.tab.now') }} <small v-if="now.length">{{ now.length + more }}</small></button>
        <button class="vt" type="button" role="tab" :aria-selected="String(app.liveTab === 'all')" @click="app.liveTab = 'all'">{{ t('lv.tab.all') }}</button>
      </div>
    </div>

    <template v-if="app.liveTab === 'now'">
      <p v-if="!now.length" class="tf-empty framed">{{ t('lv.now.none') }} <button type="button" class="link" @click="app.liveTab = 'all'">{{ t('lv.tab.all') }}</button></p>
      <div v-else class="live-grid" :class="'n' + now.length">
        <div v-for="s in now" :key="s.id" class="live-cell"><LiveView :session="s.id" embedded /></div>
      </div>
      <p v-if="more" class="hintline">{{ t('lv.now.more', { n: more }) }}</p>
    </template>
    <LiveView v-else embedded />
  </section>`,
};
