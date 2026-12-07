import { computed } from 'vue';
import { t } from '../core/i18n.js';

/**
 * PlatformError — the one error box of trinity-internal (design standard D): p.err with the --bad stripe and
 * role=alert, „Was ging nicht.“ in bold, then „Was du tun kannst.“ It replaces the green lines (share-msg bad), the
 * .mig boxes and the grey paragraphs that said an error before. A hint (preview, example data, old version) stays .mig.
 *
 *   <PlatformError :what="t('dsp.load.discover')" :code="st.error" />            // a page that did not load
 *   <PlatformError :what="t('dsp.fail.accept')" :text="t('pst.err.' + code)" />   // an action that failed
 *
 *   what  the first sentence (bold): what did not work
 *   code  an error code of the platform: its sentence (pf.disc.error.<code>) comes before todo
 *   text  instead of code: a sentence that is already there
 *   todo  what one can do; default „Später noch einmal versuchen.“; pass '-' for nothing
 * Slot: a link or button that belongs into the sentence (e.g. „Connectoren“).
 */
export default {
  props: { what: { type: String, default: '' }, code: { type: String, default: '' }, text: { type: String, default: '' }, todo: { type: String, default: '' } },
  setup(props) {
    // some older sentences (pw.err.*) end without a full stop; in the box they are a sentence
    const dot = s => (s && !/[.!?:…。！？]$/.test(s.trim()) ? s.trim() + '.' : s);
    const cause = computed(() => dot(props.text) || (props.code ? t('pf.disc.error.' + (['unreachable', 'sign-in', 'server'].includes(props.code) ? props.code : 'server')) : ''));
    // signing in is no „later“: its sentence already says what to do
    const next = computed(() => (props.todo === '-' || props.code === 'sign-in' ? '' : props.todo || t('dsp.err.later')));
    return { cause, next };
  },
  template: `<p class="err" role="alert"><b>{{ what || cause }}</b> <span v-if="(what && cause) || next || $slots.default">{{ what ? cause : '' }}{{ what && cause && next ? ' ' : '' }}{{ next }}<slot /></span></p>`,
};
