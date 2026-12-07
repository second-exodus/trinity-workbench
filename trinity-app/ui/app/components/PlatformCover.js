import { thumbUrl } from '../core/platform.js';
import PuzzleIcon from './PuzzleIcon.js';

/**
 * The picture on top of an item's card (A1): the first picture or video of its newest version (item.cover). A video
 * shows its first frame with a play mark (its small preview when the version has one, 1.19); it does not play on the card — its page plays it. For this project's own
 * items before they are shared, `local` gives the address of the file here instead.
 * An item without a picture keeps the same area with the quiet sign of its kind, so every card has the same shape.
 */
export default {
  components: { PuzzleIcon },
  props: { item: { type: Object, required: true }, local: { type: String, default: '' } },
  setup(props) {
    const cover = () => props.item.cover || (props.item.media && props.item.media[0]) || null;
    const url = () => (props.local ? props.local : thumbUrl(props.item.id, props.item.cover.version, props.item.cover));
    // the preview is a picture, also of a video
    const still = () => cover().type === 'image' || (!props.local && !!cover().thumb);
    return { cover, url, still };
  },
  template: `
  <span class="pf-cover" :class="{ empty: !cover() }" aria-hidden="true">
    <template v-if="cover()">
      <img v-if="still()" :src="url()" alt="" loading="lazy" decoding="async">
      <video v-else :src="url() + '#t=0.1'" muted preload="metadata" playsinline tabindex="-1"></video>
      <i v-if="cover().type === 'video'">▶</i>
    </template>
    <PuzzleIcon v-else :kind="item.kind" />
  </span>`,
};
