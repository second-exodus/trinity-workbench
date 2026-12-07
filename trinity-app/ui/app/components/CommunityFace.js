/**
 * CommunityFace — the dot face of a person on trinity-community (the same as the community's own web/face.js):
 * a circle in the person's colour with two eyes and a mouth. color is a token name (accent, wire-1 … wire-5, lead).
 */
const COLORS = ['accent', 'wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5', 'lead'];
export default {
  props: { handle: { type: String, default: '' }, color: { type: String, default: 'wire-3' }, size: { type: Number, default: 24 } },
  setup(props) { return { tone: () => (COLORS.includes(props.color) ? props.color : 'wire-3') }; },
  template: `
  <svg class="cmw-face" :width="size" :height="size" viewBox="0 0 28 28" :style="{ '--face': 'var(--' + tone() + ')' }" aria-hidden="true">
    <circle class="cmw-face-bg" cx="14" cy="14" r="14"></circle>
    <circle class="cmw-face-dot" cx="9.5" cy="12" r="2.2"></circle>
    <circle class="cmw-face-dot" cx="18.5" cy="12" r="2.2"></circle>
    <circle class="cmw-face-dot" cx="14" cy="19" r="1.6"></circle>
  </svg>`,
};
