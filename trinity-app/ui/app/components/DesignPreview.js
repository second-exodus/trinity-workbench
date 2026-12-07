import { assetUrl, videoUrl, mediaMotion } from '../core/design-parts.js';
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { Design } from '../core/design.js';

/**
 * A small workbench painted with a design — the design's variables are set on this element
 * only, so it can show any design next to the real one. `big` scrolls (content runs under the
 * bar, which is what makes glass visible) and reports clicks on an element (`pick`).
 * Small previews are drawn at 680 px and scaled to the width they get.
 */

const W = 680;

export default {
  props: { spec: Object, mode: String, big: Boolean, sel: String, pickable: Boolean },
  emits: ['pick'],
  setup(props, { emit }) {
    const host = ref(null), wb = ref(null);
    const paint = () => { if (wb.value) Design.paint(wb.value, props.spec, props.mode); };
    let ro;
    function fit() { if (props.big || !host.value || !wb.value) return; const k = host.value.clientWidth / W; wb.value.style.transform = `scale(${k})`; host.value.style.height = Math.round(330 * k) + 'px'; }
    onMounted(() => { paint(); if (!props.big) { ro = new ResizeObserver(fit); ro.observe(host.value); fit(); } });
    onBeforeUnmount(() => ro && ro.disconnect());
    watch(() => [JSON.stringify(props.spec), props.mode, Design.state.ready], paint);
    function click(e) { if (!props.pickable) return; const x = e.target.closest('[data-el]'); if (!x) return; e.preventDefault(); emit('pick', x.dataset.el); }
    const on = id => props.big && props.sel === id;
    return { t, host, wb, click, on, assetUrl, videoUrl, mediaMotion };
  },
  template: `
  <div ref="host" class="dz-host" :class="{ big }">
    <div ref="wb" class="dz-wb" :class="{ big, pickable }" @click="click" aria-hidden="true">
      <video v-if="big && !mediaMotion.reduced && videoUrl(spec)" class="design-preview-video" :src="videoUrl(spec)" autoplay muted loop playsinline></video>
      <div class="dz-bar" data-el="bar" :class="{ sel: on('bar') }"><img v-if="assetUrl(spec, 'images', spec?.images?.logo)" class="design-logo" :src="assetUrl(spec, 'images', spec?.images?.logo)" alt="Trinity"><b v-else>trinity</b><span class="dz-proj">{{ t('dz.pv.project') }}</span><span class="dz-spc"></span>
        <span class="dz-icon" data-el="icon-btn" :class="{ sel: on('icon-btn') }">?</span><span class="dz-icon" data-el="icon-btn">⚙</span></div>
      <div class="dz-body">
        <div class="dz-aside" data-el="aside" :class="{ sel: on('aside') }"><span><i aria-hidden="true">▦</i><em>{{ t('dz.pv.overview') }}</em></span><small>Brain</small><span><i aria-hidden="true">≡</i><em>{{ t('dz.pv.rules') }}</em></span><span><i aria-hidden="true">✦</i><em>Skills</em></span><span class="on"><i aria-hidden="true">↪</i><em>Hooks</em></span><small>Memory</small><span><i aria-hidden="true">✓</i><em>{{ t('dz.pv.tasks') }}</em></span><span><i aria-hidden="true">◷</i><em>{{ t('dz.pv.history') }}</em></span></div>
        <div class="dz-main">
          <div class="dz-ph"><b class="dz-h">Hooks</b><span class="dz-seg" data-el="seg" :class="{ sel: on('seg') }"><span class="on">{{ t('dz.pv.all') }}</span><span>{{ t('dz.pv.on') }}</span><span>{{ t('dz.pv.off') }}</span></span></div>
          <div class="dz-locks" data-el="locks" :class="{ sel: on('locks') }"><h5>{{ t('dz.pv.sources') }}</h5>
            <div class="dz-row"><span class="dz-sw on" data-el="sw" :class="{ sel: on('sw') }"></span><span class="dz-t"><span>Claude Code<span class="dz-tag" data-el="tag" :class="{ sel: on('tag') }">Trinity</span></span><small>.claude/settings.json</small></span><span class="dz-link" data-el="link" :class="{ sel: on('link') }">{{ t('dz.pv.open') }} ›</span></div>
            <div class="dz-row"><span class="dz-sw" data-el="sw"></span><span class="dz-t"><span>Copilot<span class="dz-tag" data-el="tag">Trinity</span></span><small>.github/hooks/trinity.json</small></span><span class="dz-link" data-el="link">{{ t('dz.pv.open') }} ›</span></div>
          </div>
          <div class="dz-cards"><div class="dz-card" data-el="card" :class="{ sel: on('card') }"><b>Hooks</b><small>{{ t('dz.pv.count') }}</small><em>→</em></div><div class="dz-card" data-el="card"><b>{{ t('dz.pv.scripts') }}</b><small>{{ t('dz.pv.shared') }}</small><em>→</em></div></div>
          <div class="dz-line"><span class="dz-inp" data-el="inp" :class="{ sel: on('inp') }">lint-vor-commit</span><span class="dz-btn" data-el="btn" :class="{ sel: on('btn') }">{{ t('dz.pv.cancel') }}</span><span class="dz-pbtn" data-el="btn-primary" :class="{ sel: on('btn-primary') }">{{ t('dz.pv.save') }}</span></div>
          <template v-if="big">
            <div class="dz-err" data-el="err" :class="{ sel: on('err') }"><b>{{ t('dz.pv.unsaved') }}</b>{{ t('dz.pv.unsavedText') }}</div>
            <div class="dz-dialog" data-el="dialog" :class="{ sel: on('dialog') }"><b>{{ t('dz.pv.dialog') }}</b><span>{{ t('dz.pv.dialogText') }}</span><div class="dz-line end"><span class="dz-btn" data-el="btn">{{ t('dz.pv.cancel') }}</span><span class="dz-pbtn" data-el="btn-primary">{{ t('dz.pv.delete') }}</span></div></div>
            <div class="dz-locks" data-el="locks"><h5>{{ t('dz.pv.history') }}</h5><div v-for="i in 6" :key="i" class="dz-row"><span class="dz-time">{{ ['14:02', '13:40', '11:15', '10:58', '09:30', '09:02'][i - 1] }}</span><span>{{ t('dz.pv.h' + i) }}</span></div></div>
          </template>
        </div>
      </div>
    </div>
  </div>`,
};
