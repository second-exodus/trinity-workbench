import { platformIconUrl } from '../core/icons.js';
import PuzzleIcon from './PuzzleIcon.js';

/** The small picture of a card on the platform (contract 1.23: item.icon); the sign of its kind when it has none. */
export default {
  components: { PuzzleIcon },
  props: { item: { type: Object, required: true } },
  setup() { return { platformIconUrl }; },
  template: `<PuzzleIcon :url="platformIconUrl(item)" :kind="item.kind" />`,
};
