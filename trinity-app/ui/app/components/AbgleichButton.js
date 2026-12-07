import { onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { app, show } from '../core/store.js';
import { onLive } from '../core/live.js';
import { leaveOk } from '../core/leave.js';
import { abgleich, refreshAbgleich } from '../core/abgleich.js';

/** The Abgleich in the header (T-JW39): two arrows; the small triangle is yellow while something is open. */
export default {
  setup() {
    onMounted(refreshAbgleich);
    onLive(refreshAbgleich);
    async function open() { if (await leaveOk()) { app.homeTab = 'abgleich'; show('home'); } }
    const title = () => t('home.nav.abgleich') + ': ' + (abgleich.n ? t(abgleich.n === 1 ? 'abg.open.one' : 'abg.open', { n: abgleich.n }) : t('abg.same'));
    return { app, abgleich, open, title };
  },
  template: `
  <button class="icon-btn abg-top" data-trinity="sync.open" type="button" :class="{ open: abgleich.n, on: app.screen === 'home' && app.homeTab === 'abgleich' }" :title="title()" :aria-label="title()" @click="open">
    <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 9h12l-4-4M21 15H9l4 4"/><path class="tri" d="M19.5 2.5l2.5 4.33h-5z" fill="var(--accent)" stroke="none"/></svg></button>`,
};
