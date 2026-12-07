import { computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { app, show } from '../core/store.js';
import { platform, platformOn } from '../core/platform.js';
import { glances, glance } from '../core/workroom-glance.js';

/**
 * The Werkraum in the header, next to „Live“ (design entwicklung/design/werkraum-sichtbar.html): shown while this
 * project has an open Werkraum — how many agents are in it, how many Danger-Zones are open. A click opens
 * trinity-internal › Projekte › this project › Werkraum.
 */
export default {
  setup() {
    let timer = null;
    const tick = () => { if (platformOn()) glance('local'); };
    onMounted(() => { tick(); timer = setInterval(tick, 30000); });
    onBeforeUnmount(() => clearInterval(timer));
    const g = computed(() => (platformOn() ? glances.local : null));
    function open() {
      Object.assign(platform, { tab: 'projects', project: 'local', projectBack: 'werkraum' });
      show('platform');
    }
    const title = computed(() => (g.value ? t('wr.chip.title', { n: g.value.agents, z: g.value.zones }) : ''));
    return { t, g, open, title, app };
  },
  template: `<button v-if="g && g.open" class="live-btn wr-chip" :class="{ busy: g.agents }" type="button" :title="title" :aria-label="title" @click="open"><i aria-hidden="true"></i>{{ t('wr.chip') }}<b v-if="g.agents">{{ g.agents }}</b><span v-if="g.zones" class="wr-chip-dz">⚠ {{ g.zones }}</span></button>`,
};
