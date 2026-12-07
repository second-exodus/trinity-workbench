import { onMounted } from 'vue';
import { hasIcon, loadIcons } from '../core/icons.js';
import PuzzleIcon from './PuzzleIcon.js';
import AiMark from './AiMark.js';

/** At the front of an agent's row: its own picture with the provider small on the corner, or the provider's logo as before. */
export default {
  components: { PuzzleIcon, AiMark },
  props: { name: { type: String, required: true }, model: { type: String, default: '' }, size: { type: String, default: 'tile' } },
  setup() { onMounted(() => loadIcons()); return { hasIcon }; },
  template: `
  <PuzzleIcon v-if="hasIcon('agents', name)" kind="agents" :id="name"><span class="pi-badge"><AiMark :model="model" size="chip" /></span></PuzzleIcon>
  <AiMark v-else :model="model" :size="size" />`,
};
