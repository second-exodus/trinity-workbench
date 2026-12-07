import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { hideHint } from '../core/tasks.js';

/**
 * BoardOthers — the line over the board: how many changes of others Git has not brought here yet, and the hints when
 * two people moved the same card (the later one counts; both see it 24 hours or until „Ausblenden“).
 * Design: entwicklung/design/board-schicht-v1.html; data: engine/lib/platform-board-abo.js layerOf.
 *
 *   others   { layer: [...], hints: [{ n, key, title, flow, step, by, over: { by, flow, step }, mine }] }
 *   flows    the flows of the board, for the names of the steps
 *   cards    the cards as shown, for the id of a card
 *   me       the own name: a hint that replaced the own change says „deine“
 */
export default {
  props: {
    others: { type: Object, default: null },
    flows: { type: Array, default: () => [] },
    cards: { type: Array, default: () => [] },
    me: { type: String, default: '' },
  },
  setup(props) {
    const n = computed(() => ((props.others && props.others.layer) || []).length);
    const hints = computed(() => (props.others && props.others.hints) || []);
    const stepName = (f, folder) => (((props.flows.find(x => x.id === f) || {}).steps || []).find(s => s.folder === folder) || {}).name || folder || '';
    const idOf = h => (props.cards.find(x => x.key === h.key) || {}).id || h.title || h.key;
    function text(h) {
      const over = h.over || {}, who = (over.by || {}).name || '', step = stepName(over.flow || h.flow, over.step);
      if (h.mine) return t('ol.hint.mine', { id: idOf(h), name: who, step });
      const mineBefore = props.me && who === props.me;
      return t(mineBefore ? 'ol.hint.you' : 'ol.hint.other', { id: idOf(h), name: (h.by || {}).name || '', step: stepName(h.flow, h.step), was: who });
    }
    return { t, n, hints, text, hideHint };
  },
  template: `
  <div v-if="n || hints.length" class="ol-bar" role="status">
    <p v-if="n" class="ol-sum">{{ n === 1 ? t('ol.sum1') : t('ol.sum', { n }) }}</p>
    <p v-for="h in hints" :key="h.n" class="ol-hint">{{ text(h) }} <button class="link" type="button" @click="hideHint(h.n)">{{ t('ol.hide') }}</button></p>
  </div>`,
};
