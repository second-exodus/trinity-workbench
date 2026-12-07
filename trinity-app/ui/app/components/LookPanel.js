import { ref, onMounted } from 'vue';
import { t, fwd } from '../core/i18n.js';
import { app } from '../core/store.js';
import { openHere } from '../core/areas.js';
import LookSettings from './LookSettings.js';
import { Icon } from './Icon.js';

/** Brush: the quick panel — language, mode, design (tiles, version, colour), text size. Everything else is in Einstellungen. */
export default {
  components: { LookSettings, Icon },
  setup() {
    const closeBtn = ref(null);
    onMounted(() => closeBtn.value?.focus());
    const close = () => { app.lookOpen = false; };
    return { t, fwd, closeBtn, close, all: () => openHere('look') };
  },
  template: `
  <div class="panel look-panel" role="dialog" aria-modal="true" aria-labelledby="look-title">
    <header><b id="look-title">{{ t('look.title') }}</b><button ref="closeBtn" class="icon-btn" type="button" :aria-label="t('look.close')" @click="close"><Icon name="close" /></button></header>
    <div class="body"><LookSettings /></div>
    <footer><button class="link accent" type="button" @click="all">{{ t('look.all') }} {{ fwd() }}</button><button class="btn primary" type="button" @click="close">{{ t('look.done') }}</button></footer>
  </div>`,
};
