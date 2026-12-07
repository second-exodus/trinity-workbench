import { computed } from 'vue';
import { aiOf, aiLine, aiSvg } from '../core/ai-models.js';

/**
 * The provider logo of an agent's model (core/ai-models.js), as a tile: big on cards, small in chips.
 * Dashed when the agent runs like the main session or no connection knows its model.
 * size: "tile" (44px), "pile" (44×30), "chip" (24px round), "mark" (logo alone, 16px).
 */
export default {
  props: { model: { type: String, default: '' }, src: { type: String, default: '' }, size: { type: String, default: 'tile' } },
  setup(props) {
    const a = computed(() => aiOf(props.model, props.src));
    const svg = computed(() => aiSvg(a.value));
    const line = computed(() => aiLine(a.value));
    return { a, svg, line };
  },
  template: `<span class="aim" :class="['aim-' + size, { dash: !svg, inh: a.inherit }]" :title="line" role="img" :aria-label="line"><span v-if="svg" class="aim-svg" v-html="svg"></span><span v-else class="aim-none"></span></span>`,
};
