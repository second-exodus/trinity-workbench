import { ref, shallowRef, nextTick, onMounted, onBeforeUnmount, watch } from 'vue';
import { t } from '../core/i18n.js';
import { designWorkbench } from '../core/design-workbench.js';
import { designTarget } from '../data/design-targets.js';
import { app } from '../core/store.js';
import DesignTune from './DesignTune.js';
import ConfirmRow from './ConfirmRow.js';

const px = value => value + 'px';
const box = (left, top, width, height) => ({ left: px(left), top: px(top), width: px(width), height: px(height) });

export default {
  components: { DesignTune, ConfirmRow },
  setup() {
    const target = shallowRef(null), selected = shallowRef(null);
    const outline = ref(null), position = ref(null), toolbar = ref(null), panel = ref(null), toolbarTop = ref(null);
    const label = ref(null), menu = ref(false);
    const mobile = window.matchMedia('(max-width: 600px)');
    const root = document.documentElement;
    const inside = event => event.target.closest?.('.dz-live');

    function placeLabel() {
      const badge = label.value;
      if (!badge || !outline.value) return;
      const { left, top, height } = outline.value;
      const y = parseFloat(top), below = y + parseFloat(height) + 4;
      const labelHeight = badge.offsetHeight;
      badge.style.left = px(Math.max(4, Math.min(parseFloat(left), root.clientWidth - badge.offsetWidth - 4)));
      badge.style.top = px(y >= labelHeight + 4 ? y - labelHeight - 4 : below);
      badge.style.visibility = y >= labelHeight + 4 || below + labelHeight <= window.innerHeight ? 'visible' : 'hidden';
    }

    function placeToolbar() {
      const header = document.querySelector('.shell > .bar');
      toolbarTop.value = px(Math.max(10, (header?.getBoundingClientRect().bottom || 0) + 8));
    }

    function reserveToolbar() {
      if (toolbar.value) root.style.setProperty('--dz-live-space', px(toolbar.value.offsetHeight + 18));
      else root.style.removeProperty('--dz-live-space');
    }

    function place() {
      if (!designWorkbench.value) return;
      const anchor = selected.value || target.value;
      if (!anchor?.element.isConnected) {
        selected.value = target.value = outline.value = null;
        return;
      }
      const rect = anchor.element.getBoundingClientRect();
      const width = document.documentElement.clientWidth, height = window.innerHeight, gap = 10;
      const left = Math.max(0, rect.left), right = Math.min(width, rect.right);
      const top = Math.max(0, rect.top), bottom = Math.min(height, rect.bottom);
      outline.value = right > left && bottom > top ? box(left, top, right - left, bottom - top) : null;
      if (!selected.value) return;
      if (mobile.matches) {
        position.value = {};
        return;
      }
      const start = Math.max(gap, (toolbar.value?.getBoundingClientRect().bottom || 0) + gap);
      const panelWidth = Math.min(340, width - 2 * gap);
      const panelHeight = Math.min(panel.value?.scrollHeight || height, height - start - gap);
      const clampX = Math.max(gap, Math.min(left, width - panelWidth - gap));
      const clampY = Math.max(start, Math.min(top, height - panelHeight - gap));
      let x = clampX, y = clampY, available = height - start - gap;
      if (right + panelWidth + 2 * gap <= width) x = right + gap;
      else if (left >= panelWidth + 2 * gap) x = left - panelWidth - gap;
      else if (height - bottom - gap >= top - start && bottom < height - 2 * gap) {
        y = Math.max(start, bottom + gap);
        available = height - y - gap;
      } else if (top > start + gap) {
        available = top - start - gap;
        y = Math.max(start, top - gap - Math.min(panelHeight, available));
      }
      position.value = { left: px(x), top: px(y), width: px(panelWidth), maxHeight: px(available) };
    }

    function stopPicking() {
      const session = designWorkbench.value;
      if (session) session.picking = false;
      selected.value = target.value = outline.value = null;
    }
    function toggle() {
      if (designWorkbench.value.picking) stopPicking();
      else designWorkbench.value.picking = true;
    }
    function hover(event) {
      if (!designWorkbench.value?.picking || selected.value || event.pointerType === 'touch') return;
      target.value = inside(event) ? null : designTarget(event.target);
      place();
    }
    function intercept(event) {
      const session = designWorkbench.value;
      if (event.type === 'click' && !inside(event)) menu.value = false;
      if (!session?.picking || inside(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type !== 'click' || session.saving) return;
      selected.value = target.value = designTarget(event.target);
      place();
      nextTick(() => {
        place();
        const focus = mobile.matches ? panel.value?.querySelector('button') : panel.value;
        focus?.focus({ preventScroll: true });
      });
    }
    function key(event) {
      const session = designWorkbench.value;
      if (!session || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (menu.value) menu.value = false;
      else if (session.asking) session.asking = false;
      else if (session.picking) stopPicking();
      else session.discard();
    }
    const events = { pointermove: hover, pointerdown: intercept, pointerup: intercept, click: intercept,
      auxclick: intercept, contextmenu: intercept, keydown: key,
      resize: () => { placeToolbar(); place(); }, scroll: place };
    const toolbarSize = new ResizeObserver(reserveToolbar);
    watch(toolbar, (current, previous) => {
      if (previous) toolbarSize.unobserve(previous);
      if (current) toolbarSize.observe(current);
      reserveToolbar();
    }, { flush: 'post' });
    watch(outline, placeLabel, { flush: 'post' });
    onMounted(() => {
      for (const [name, fn] of Object.entries(events)) window.addEventListener(name, fn, true);
    });
    onBeforeUnmount(() => {
      for (const [name, fn] of Object.entries(events)) window.removeEventListener(name, fn, true);
      toolbarSize.disconnect();
      root.style.removeProperty('--dz-live-space');
    });
    watch(designWorkbench, () => {
      selected.value = target.value = outline.value = null;
      menu.value = false;
      nextTick(() => { placeToolbar(); toolbar.value?.querySelector('button')?.focus({ preventScroll: true }); });
    });
    watch(() => [app.screen, app.homeTab], stopPicking);
    watch(() => designWorkbench.value?.holder.design, () => nextTick(place));
    function discard() {
      menu.value = false;
      stopPicking();
      designWorkbench.value.discard();
    }
    function closePanel() {
      stopPicking();
      nextTick(() => toolbar.value?.querySelector('button')?.focus({ preventScroll: true }));
    }
    return { t, session: designWorkbench, target, selected, outline, position, panel, toolbar, toolbarTop, label, menu, toggle, stopPicking, place, discard, closePanel };
  },
  template: `
    <Teleport to="body">
      <div v-if="session" class="dz-live">
        <div v-if="outline && (selected || target)" class="dz-live-outline" :style="outline" aria-hidden="true"></div>
        <span v-if="outline && (selected || target)" ref="label" class="dz-live-label" aria-hidden="true">{{ t('dz.el.' + (selected || target).id) }}</span>
        <div ref="toolbar" class="dz-live-bar" :style="{ top: toolbarTop }" role="group" :aria-label="t('dz.live.start')">
          <ConfirmRow v-if="session.asking" :question="t('bb.unsaved.leave')" :yes="t('bb.unsaved.drop')"
            @yes="session.discard(true)" @no="session.asking = false" />
          <template v-else>
          <b class="dz-live-name" :title="session.name">{{ session.name }}</b>
          <button class="btn dz-live-pick" type="button" :aria-pressed="session.picking" :disabled="session.saving" @click="menu = false; toggle()">{{ t('dz.live.pick') }}</button>
          <button class="btn dz-live-undo" type="button" :aria-label="t('dz.live.undo')" :title="t('dz.live.undo')" :disabled="!session.history.length || session.saving" @click="session.undo(); place()">
            <span class="dz-live-undo-text">{{ t('dz.live.undo') }}</span><span class="dz-live-undo-icon" aria-hidden="true">↶</span>
          </button>
          <select v-model="session.scope" class="inp dz-live-desktop" :aria-label="t('thb.for')" :disabled="session.saving">
            <option value="me">{{ t('settings.who.me') }}</option>
            <option value="team">{{ t('settings.who.project') }}</option>
          </select>
          <button class="btn primary" type="button" :disabled="session.saving" @click="menu = false; stopPicking(); session.finish()">{{ t('dz.live.done') }}</button>
          <button class="link dz-live-desktop" type="button" :disabled="session.saving" @click="discard">{{ t('bb.unsaved.drop') }}</button>
          <button class="icon-btn dz-live-more" type="button" :aria-label="t('dz.grp.actions')" :aria-expanded="String(menu)" :disabled="session.saving" @click="menu = !menu">⋯</button>
          <div v-if="menu" class="dz-live-menu" role="group" :aria-label="t('dz.grp.actions')">
            <select v-model="session.scope" class="inp" :aria-label="t('thb.for')" @change="menu = false">
              <option value="me">{{ t('settings.who.me') }}</option>
              <option value="team">{{ t('settings.who.project') }}</option>
            </select>
            <button class="link" type="button" @click="discard">{{ t('bb.unsaved.drop') }}</button>
          </div>
          <span v-if="session.error" class="err" role="alert">{{ session.error }}</span>
          </template>
        </div>
        <section v-if="selected && position" ref="panel" class="dz-live-panel" :style="position" tabindex="-1"
          :aria-label="t('dz.el.' + selected.id)">
          <button class="icon-btn dz-live-close" type="button" :aria-label="t('ds.cancel')" @click="closePanel">×</button>
          <DesignTune :key="selected.id" embedded :element="selected.id" :holder="session.holder" :write="session.put" />
        </section>
      </div>
    </Teleport>`,
};
