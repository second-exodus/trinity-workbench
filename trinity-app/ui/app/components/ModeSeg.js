import { t } from '../core/i18n.js';

/**
 * ModeSeg — „Lesen · Bearbeiten“ at the top right of every puzzle's detail page (design standard H):
 * one switch in the same place on a rule set, a convention, a hook, an MCP server, a skill, an agent,
 * a workflow and a PFC. The page decides what a pick does (switch in place, or ask first when
 * something is unsaved — core/leave.js); this only shows the two choices.
 *
 *   <ModeSeg :mode="st.mode" @pick="setMode" />
 *   <ModeSeg :mode="st.mode" :edit-off="!st.one" @pick="setMode" />
 *
 *   mode      'read' | 'edit'
 *   editOff   „Bearbeiten“ cannot be picked (nothing loaded yet)
 * Events: pick ('read' | 'edit').
 */
export default {
  props: { mode: { type: String, default: 'read' }, editOff: Boolean },
  emits: ['pick'],
  setup() { return { t }; },
  template: `
  <span class="seg" role="radiogroup" :aria-label="t('ds.br.mode')">
    <button type="button" role="radio" :aria-checked="String(mode === 'read')" @click="mode !== 'read' && $emit('pick', 'read')">{{ t('dc.read') }}</button>
    <button type="button" role="radio" :aria-checked="String(mode === 'edit')" :disabled="editOff" @click="mode !== 'edit' && $emit('pick', 'edit')">{{ t('md.edit') }}</button>
  </span>`,
};
