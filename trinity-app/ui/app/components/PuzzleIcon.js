import { Icon } from './Icon.js';
import { computed, onMounted } from 'vue';
import { iconUrl, loadIcons } from '../core/icons.js';

/**
 * The small picture of a puzzle in a list, on a card or in a chip; a quiet sign of its kind when it has none, so the rows
 * stay flush. url: a picture from elsewhere (a card of the platform, the builder's draft). The default slot goes on
 * top of the picture (the provider's logo of an agent).
 */
export default {
  components: { Icon },
  props: { kind: { type: String, default: '' }, id: { type: String, default: '' }, url: { type: String, default: '' }, only: Boolean },
  setup(props) {
    onMounted(() => { if (!props.url) loadIcons(); });
    const src = computed(() => props.url || (props.kind && props.id ? iconUrl(props.kind, props.id) : ''));
    const agent = computed(() => props.kind === 'agents');
    return { src, agent };
  },
  template: `
  <span v-if="!only || src" class="pi-ic" :class="{ none: !src }" aria-hidden="true">
    <img v-if="src" :src="src" alt="" loading="lazy" decoding="async">
    <Icon name="profile" v-else-if="agent" />
    <Icon name="prompts" v-else-if="kind === 'prompts'" />
    <Icon name="puzzle" v-else />
    <slot />
  </span>`,
};
