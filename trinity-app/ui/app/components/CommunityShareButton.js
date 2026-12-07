import { computed, onMounted, watch } from 'vue';
import { t } from '../core/i18n.js';
import { community, states, loadState, openShare } from '../core/community.js';

/**
 * CommunityShareButton — „In die Community teilen“ at the top right of an own puzzle's head (S4b, E5; design
 * trinity-community-s4b.html section 3). Only for the kinds that are a folder of their own, only for own puzzles
 * (not taken from trinity-internal or the community), only with a community connected. Prepared but not yet announced:
 * „Gepusht – anmelden“; shared: „Neue Version teilen“. Not signed in: the dialog „Erst diese Workbench anmelden“
 * (CommunityDialogs.js).
 *
 *   <template #actions><CommunityShareButton kind="skills" :name="skill.id" /></template>
 */
export default {
  props: { kind: { type: String, required: true }, name: { type: String, required: true } },
  setup(props) {
    const key = computed(() => props.kind + '/' + props.name);
    const s = computed(() => states[key.value] || null);
    const load = () => loadState(props.kind, props.name);
    onMounted(load);
    watch(key, load);
    // after the dialog closes the state may have changed (prepared, announced)
    watch(() => community.share, (now, was) => { if (!now && was && was.kind === props.kind && was.name === props.name) load(); });
    watch(() => community.signedIn, load);
    const label = computed(() => (!s.value ? '' : s.value.pending ? t('cmw.share.pushed') : s.value.shared ? t('cmw.share.again') : t('cmw.share.btn')));
    return { s, label, open: () => openShare(props.kind, props.name) };
  },
  template: `
  <button v-if="s && s.own && s.connected" type="button" class="btn" :class="{ primary: s.pending }" @click="open">{{ label }}</button>`,
};

/** CommunityOrigin — the row „trinity-community“ under Herkunft: not shared yet, prepared, or where it is shared. */
export const CommunityOrigin = {
  props: { kind: { type: String, required: true }, name: { type: String, required: true } },
  setup(props) {
    const s = computed(() => states[props.kind + '/' + props.name] || null);
    const when = iso => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
    const host = u => String(u || '').replace(/^https?:\/\//, '');
    return { t, s, when, host };
  },
  template: `
  <template v-if="s && s.connected">
    <span>trinity-community</span>
    <span v-if="s.shared"><a class="link accent" :href="s.shared.url" target="_blank" rel="noopener">{{ host(s.shared.url) }}</a> <small class="hintline">· {{ s.shared.tag }} · {{ t('cmw.origin.sharedAt', { when: when(s.shared.at) }) }}</small><template v-if="s.pending"> <small class="hintline">· {{ t('cmw.origin.pending', { tag: s.pending.tag }) }}</small></template></span>
    <span v-else-if="s.pending">{{ t('cmw.origin.prepared', { tag: s.pending.tag }) }} <small class="hintline">· {{ t('cmw.origin.waits') }}</small></span>
    <span v-else>{{ t('cmw.origin.none') }}</span>
  </template>`,
};
