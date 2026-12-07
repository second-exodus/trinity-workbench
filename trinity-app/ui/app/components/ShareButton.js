import { Icon } from './Icon.js';
import { reactive, ref, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { platform, shareLink } from '../core/platform.js';
import PuzzleSend from './PuzzleSend.js';

/**
 * Teilen in trinity-internal — the same button as in trinity-community (its web/social.js Share, class .cm-share): a
 * round icon (paper plane), a menu under it: Link kopieren (then „Link kopiert“ at the button; where the clipboard is
 * not allowed, the link stands selected in a field), In einer Nachricht senden (a puzzle: the dialog of
 * components/PuzzleSend.js), Teilen … (only where the browser has the system's share sheet).
 *   <ShareButton kind="item" :id="item.id" :name="item.name" :item-kind="item.kind" />
 *   <ShareButton kind="project" :id="project.id" :name="project.name" />
 * The link opens the internal in the browser on that puzzle or project (core/platform.js shareLink / openLink).
 */
export default {
  components: { Icon, PuzzleSend },
  props: { kind: { type: String, default: 'item' }, id: { type: String, required: true }, name: { type: String, default: '' }, itemKind: { type: String, default: '' } },
  setup(props) {
    const st = reactive({ open: false, copied: false, field: '' });
    const send = ref(null), box = ref(null);
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    const link = () => shareLink(props.kind, props.id);
    const away = e => { if (box.value && !box.value.contains(e.target)) st.open = false; };
    function toggle() { st.open = !st.open; st.field = ''; if (st.open) setTimeout(() => document.addEventListener('mousedown', away), 0); else document.removeEventListener('mousedown', away); }
    function close() { st.open = false; document.removeEventListener('mousedown', away); }
    async function copy() {
      const l = link();
      try { await navigator.clipboard.writeText(l); st.copied = true; setTimeout(() => { st.copied = false; }, 2000); close(); }
      catch { st.field = l; }   // no clipboard here: the link to select by hand
    }
    function message() { close(); if (send.value) send.value.open(); }
    async function system() { close(); try { await navigator.share({ title: props.name, url: link() }); } catch { /* closed */ } }
    onBeforeUnmount(() => document.removeEventListener('mousedown', away));
    return { t, st, send, box, canShare, toggle, copy, message, system, platform };
  },
  template: `
  <span v-if="platform.url" ref="box" class="shb">
    <button type="button" class="aic-icon shb-ic" :aria-label="st.copied ? t('shb.copied') : t('shb.open')" :title="st.copied ? t('shb.copied') : t('shb.open')" :aria-expanded="String(st.open)" aria-haspopup="menu" @click="toggle"><Icon name="send" /></button>
    <span v-if="st.copied" class="shb-done" role="status">{{ t('shb.copied') }}</span>
    <span v-if="st.open" class="aic-menu shb-menu" role="menu">
      <button type="button" role="menuitem" class="aic-opt" @click="copy"><span>{{ t('shb.copy') }}</span></button>
      <button v-if="kind === 'item'" type="button" role="menuitem" class="aic-opt" @click="message"><span>{{ t('shb.message') }}</span></button>
      <button v-if="canShare" type="button" role="menuitem" class="aic-opt" @click="system"><span>{{ t('shb.system') }}</span></button>
      <input v-if="st.field" class="inp shb-field" :value="st.field" readonly :aria-label="t('shb.copy')" @focus="$event.target.select()">
    </span>
    <PuzzleSend v-if="kind === 'item'" ref="send" :id="id" :kind="itemKind" :name="name" :icon="false" />
  </span>`,
};
