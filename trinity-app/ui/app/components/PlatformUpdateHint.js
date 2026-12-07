import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import { show } from '../core/store.js';

/**
 * G (design entwicklung/design/trinity-internal-rest-v1.html, „Updates im Brain“): on a Brain card, for what this
 * project took from trinity-internal (taken.json), one quiet line: „aus trinity-internal · a11y-check v2 · von Kasse“
 * and „Update auf v3 →“ when the platform has a newer version (a click opens the Übernehmen screen), else „aktuell“.
 * Cards of own items show nothing. The Brain pages stay as they are; only the card gets the line.
 * The engine is engine/lib/platform-take-files.js (updates).
 */
const cache = reactive({ parts: null });
let loading = null, at = 0;
export function loadUpdates(force = false) {
  if (loading || (!force && cache.parts && Date.now() - at < 60000)) return loading;
  loading = api.platformUpdates().then(r => { cache.parts = (r && r.parts) || {}; at = Date.now(); })
    .catch(() => { cache.parts = cache.parts || {}; }).finally(() => { loading = null; });
  return loading;
}
// a card matches a taken part by kind and name, or by the folder or file it was taken into
const baseOf = target => String(target || '').split('/').pop().replace(/\.(md|json)$/i, '');

export default {
  props: { kind: { type: String, required: true }, name: { type: String, required: true } },
  setup(props) {
    loadUpdates();
    const hit = computed(() => {
      const parts = cache.parts || {};
      if (parts[props.kind + '/' + props.name]) return parts[props.kind + '/' + props.name];
      const found = Object.entries(parts).find(([k, v]) => k.split('/')[0] === props.kind && baseOf(v.target) === props.name);
      return found ? found[1] : null;
    });
    function open() {
      Object.assign(platform, { tab: 'discover', item: hit.value.item, take: hit.value.item, person: '', project: '' });
      show('platform');
    }
    return { t, hit, open };
  },
  template: `
  <span v-if="hit" class="pud" @click.stop>
    <span class="pud-from">{{ t('plat.update.from') }}</span>
    <span class="pud-v">{{ hit.name }} v{{ hit.have }}<template v-if="hit.project"> · {{ t('plat.update.by', { project: hit.project }) }}</template></span>
    <span v-if="hit.latest > hit.have" class="pud-go" role="link" tabindex="0" @click.stop="open" @keydown.enter.stop.prevent="open" @keydown.space.stop.prevent="open">{{ t('dsp.update.to', { v: hit.latest }) }} →</span>
    <span v-else class="pud-ok">· {{ t('plat.update.current') }}</span>
  </span>`,
};
