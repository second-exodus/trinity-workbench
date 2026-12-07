import { reactive, ref, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { foldable } from '../core/fold.js';
import LookSettings from './LookSettings.js';
import SettingsLanguages from './SettingsLanguages.js';
import PlatformCompanyDesign from './PlatformCompanyDesign.js';
import { areaHere } from '../core/areas.js';

/**
 * A page shown in every area (Aussehen, Sprachen) inside the settings of trinity-internal or trinity-community
 * (design einstellungen-je-bereich, E3 B): the same two pages as in the Workbench's list, hung in, not copied.
 * One stays in the part one is in. The blocks fold as in the Workbench, with the same remembered state (core/fold.js:
 * the area key is the page's id, 'look' or 'languages', in all three lists).
 * In trinity-internal, Aussehen starts with the company design (1.49, PlatformCompanyDesign); the own look follows.
 */
export default {
  components: { LookSettings, SettingsLanguages, PlatformCompanyDesign },
  props: { id: { type: String, required: true } },
  setup(props) {
    const root = ref(null), fold = reactive({ total: 0, closed: 0 });
    let folder = null;
    onMounted(() => { if (root.value) folder = foldable(root.value, () => props.id, fold); });
    onBeforeUnmount(() => { if (folder) folder.destroy(); });
    const foldAll = () => { if (folder) folder.all(fold.closed > 0 && fold.closed === fold.total); };
    return { t, root, fold, foldAll, areaHere };
  },
  template: `
  <div ref="root" class="sall-page">
    <button v-if="fold.total > 1" class="sfold-all" type="button" data-trinity="settings.foldall" :aria-pressed="String(fold.closed === fold.total)" @click="foldAll"><i aria-hidden="true"></i>{{ fold.closed === fold.total ? t('shk.unfoldAll') : t('shk.foldAll') }}</button>
    <h3 class="spane-h">{{ t('settings.nav.' + id) }}</h3>
    <PlatformCompanyDesign v-if="id === 'look' && areaHere() === 'internal'" />
    <LookSettings v-if="id === 'look'" full />
    <SettingsLanguages v-else />
  </div>`,
};
