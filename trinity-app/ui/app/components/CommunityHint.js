import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { community, loadMarks, openUpdate } from '../core/community.js';

/**
 * CommunityHint — the quiet line on a Brain card (S4b, E4; the same place and words as PlatformUpdateHint for
 * trinity-internal): taken from the community „aus trinity-community · name v2 · von @jonas · Aktualisieren auf v3 →“
 * (opens the update dialog) or „· aktuell“; shared from here „in trinity-community · name-v1 · @mara · geteilt“.
 * Nothing for everything else. Reads core/community.js marks (asked at the start and once an hour).
 */
export default {
  props: { kind: { type: String, required: true }, name: { type: String, required: true } },
  setup(props) {
    loadMarks();
    const key = computed(() => props.kind + '/' + props.name);
    const taken = computed(() => community.marks.taken[key.value] || null);
    const shared = computed(() => (taken.value ? null : community.marks.shared[key.value] || null));
    const go = () => openUpdate(taken.value.latestId);
    return { t, taken, shared, go };
  },
  template: `
  <span v-if="taken" class="pud" @click.stop>
    <span class="pud-from">{{ t('cmw.hint.from') }}</span>
    <span class="pud-v">{{ taken.name }} v{{ taken.v }} · {{ t('cmw.by', { by: taken.by }) }}</span>
    <span v-if="taken.latestId" class="pud-go" role="link" tabindex="0" @click.stop="go" @keydown.enter.stop.prevent="go" @keydown.space.stop.prevent="go">{{ t('dsp.update.to', { v: taken.latestV }) }} →</span>
    <span v-else class="pud-ok">· {{ t('plat.update.current') }}</span>
  </span>
  <span v-else-if="shared" class="pud" @click.stop>
    <span class="pud-from">{{ t('cmw.hint.in') }}</span>
    <span class="pud-v">{{ shared.tag }} · @{{ shared.by }}</span>
    <span class="pud-ok">· {{ t('cmw.hint.shared') }}</span>
  </span>`,
};
