import { computed } from 'vue';
import { activeIcons } from '../core/design-parts.js';
import classic from '../icons/classic.js';
import trinity from '../icons/trinity.js';

function shapeOf(name) {
  const family = activeIcons.value === 'classic' ? classic : trinity;
  return Object.hasOwn(family, name) ? family[name] : '';
}

// Markdown decorations are created directly in the DOM.
export function iconMarkup(name) {
  const shape = shapeOf(name);
  const classicActive = activeIcons.value === 'classic';
  return shape ? `<svg data-icon="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${classicActive ? 1.8 : 1.6}" stroke-linecap="${classicActive || shape.includes('class="tri"') ? 'round' : 'butt'}" stroke-linejoin="${classicActive ? 'round' : 'miter'}" stroke-miterlimit="2" aria-hidden="true">${shape}</svg>` : '';
}

export const Icon = {
  props: { name: { type: String, required: true } },
  setup(props) {
    const shape = computed(() => shapeOf(props.name));
    return { shape, activeIcons };
  },
  template: `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="activeIcons === 'classic' ? 1.8 : 1.6" :stroke-linecap="activeIcons === 'classic' || shape.includes('class=&quot;tri&quot;') ? 'round' : 'butt'" :stroke-linejoin="activeIcons === 'classic' ? 'round' : 'miter'" stroke-miterlimit="2" aria-hidden="true" v-html="shape"></svg>`,
};
