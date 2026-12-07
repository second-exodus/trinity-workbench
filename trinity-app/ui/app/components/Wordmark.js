import { ref, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { motionOn } from '../core/look.js';
import { mountWordmark } from '../core/wordmark.js';

/**
 * The Trinity triangle around "WILLKOMMEN BEI / Trinity.", the word sitting in its base.
 * play: shine sweeps, the period takes the accent, the word shrinks while the three
 * sides draw one after another; emits 'done' when it stands still.
 * Without play (or with motion off) it is static.
 * The picture and its timing are core/wordmark.js — the platform server's own pages (sign in …) use the same.
 */
export default {
  props: { play: Boolean },
  emits: ['done'],
  setup(props, { emit }) {
    const host = ref(null);
    let mark = null;
    onMounted(() => { mark = mountWordmark(host.value, { play: props.play, motion: motionOn(), small: t('welcome.small'), aria: t('welcome.aria'), onDone: () => emit('done') }); });
    onBeforeUnmount(() => { if (mark) mark.destroy(); });
    return { host };
  },
  template: `<div ref="host" class="wm-host"></div>`,
};
