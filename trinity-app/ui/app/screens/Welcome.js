import { t, fwd } from '../core/i18n.js';
import { show } from '../core/store.js';
import Wordmark from '../components/Wordmark.js';
import StartAsk from '../components/StartAsk.js';

// the question „Trinity starten, wenn du diesen Ordner öffnest?“ waits until starting with the folder is ready
// (editor and/or Wächter, entwicklung/design/autostart-dropin.html v2; task T-AS7D)
const ASK_START = false;

/**
 * Welcome: the wordmark stands still here — its animation already played in the splash
 * on start (components/Splash.js). One step on: "Los geht's" as plain text. Below it, once: start with the folder?
 */
export default {
  components: { Wordmark, StartAsk },
  setup() {
    return { t, fwd, ASK_START, go: () => show('concept') };
  },
  template: `
  <section class="screen">
    <div class="frame center welcome-frame" style="gap:calc(22px * var(--space))">
      <!-- behind the triangle, still and grey: C² of Second Exodus left, the butterfly of Mnemorya right (docs/willkommen.md) -->
      <div class="welcome-mark">
        <div class="wl-logos" aria-hidden="true"><div class="wl-cut">
          <svg class="wl-c2" viewBox="8.5 18.5 95 95"><path d="M87.72 51.21 A35 35 0 1 1 70.79 34.28"/><text x="99" y="36">2</text></svg>
          <span class="wl-bf"></span>
        </div></div>
        <Wordmark />
      </div>
      <button class="go-link" type="button" @click="go"><span>{{ t('welcome.start') }}</span><span class="arr" aria-hidden="true">{{ fwd() }}</span></button>
      <StartAsk v-if="ASK_START" />
    </div>
  </section>`,
};
