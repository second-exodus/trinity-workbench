import { computed } from 'vue';

export const BOARD_WIDTH = 200;
export const BOARD_HEIGHT = 54;

export default {
  props: { board: Object },
  setup(props) {
    const nodes = computed(() => props.board?.nodes || []);
    const notes = computed(() => props.board?.notes || []);
    const ink = computed(() => props.board?.ink || []);
    const edges = computed(() => {
      const byId = new Map(nodes.value.map(n => [n.id, n]));
      return (props.board?.edges || []).map(e => ({ ...e, a: byId.get(e.from), b: byId.get(e.to) })).filter(e => e.a && e.b);
    });
    const viewBox = computed(() => {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      const include = (x, y, width, height) => {
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x + width); bottom = Math.max(bottom, y + height);
      };
      for (const n of nodes.value) include(n.x, n.y, BOARD_WIDTH, BOARD_HEIGHT);
      for (const n of notes.value) include(n.x, n.y, 230, 92);
      for (const s of ink.value) {
        const d = typeof s === 'string' ? s : String(s?.d || '');
        const coords = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
        for (let i = 0; i + 1 < coords.length; i += 2) include(coords[i], coords[i + 1], 0, 0);
      }
      if (!Number.isFinite(left)) return '';
      return [left - 20, top - 20, right - left + 40, bottom - top + 40].join(' ');
    });
    return { nodes, notes, ink, edges, viewBox, width: BOARD_WIDTH, height: BOARD_HEIGHT };
  },
  template: `
    <span class="ar-mini" :class="{ empty: !viewBox }" aria-hidden="true">
      <svg v-if="viewBox" :viewBox="viewBox">
        <path v-for="(s, i) in ink" :key="i" class="abr-hand" :d="typeof s === 'string' ? s : s.d" :style="typeof s === 'string' ? null : { ...(s.c ? { stroke: 'var(--' + s.c + ')' } : {}), ...(s.w === 4 ? { strokeWidth: 4 } : {}) }"/>
        <path v-for="e in edges" :key="e.from + ':' + e.to + ':' + e.rel" class="abr-l"
          :d="'M ' + (e.a.x + width / 2) + ' ' + (e.a.y + height / 2) + ' L ' + (e.b.x + width / 2) + ' ' + (e.b.y + height / 2)"/>
        <g v-for="n in nodes" :key="n.id" class="abr-n" :class="n.ref ? (n.on ? 'is-on' : 'is-off') : 'k-flow'">
          <rect :x="n.x" :y="n.y" :width="width" :height="height" rx="10"/>
          <text class="abr-nn" :x="n.x + 12" :y="n.y + 32">{{ (n.label || '').slice(0, 23) }}</text>
        </g>
        <g v-for="n in notes" :key="n.id" class="abr-note">
          <rect :x="n.x" :y="n.y" width="230" height="92" rx="4"/>
          <text class="abr-nn" :x="n.x + 12" :y="n.y + 28">{{ (n.text || '').slice(0, 25) }}</text>
        </g>
      </svg>
    </span>`,
};
