import { computed } from 'vue';
import { t, back } from '../core/i18n.js';
import { app, goFrom, isHere } from '../core/store.js';
import { leaveOk } from '../core/leave.js';

/**
 * BackLink — „‹ Ziel“ above the page head (design standard B). Ziel = the page this sub-page was opened
 * from (app.from, set by openFrom in core/store.js); without one, the parent's name (prop name) and the
 * event back, so the page closes its sub-page itself. The arrow comes from the template (follows RTL),
 * never from a language key. Unsaved changes ask first (core/leave.js).
 *
 *   <BackLink :name="t('home.nav.rules')" @back="st.one = null" />
 */
export default {
  props: { name: { type: String, default: '' } },
  emits: ['back'],
  setup(props, { emit }) {
    const origin = computed(() => (app.from && !isHere(app.from.to) ? app.from : null));
    const label = computed(() => (origin.value ? origin.value.name : props.name));
    async function go() {
      if (!(await leaveOk())) return;
      if (!goFrom()) emit('back');
    }
    return { t, back, label, go };
  },
  template: `<button class="link back-link" type="button" @click="go"><span aria-hidden="true">{{ back() === '←' ? '‹' : '›' }}</span> {{ label || t('ds.back') }}</button>`,
};
