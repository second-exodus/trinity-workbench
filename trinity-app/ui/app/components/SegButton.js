/**
 * SegButton — a plain button in the shape of „Lesen · Bearbeiten“: same height, font and rounding (it is a .seg with
 * one button), for „Löschen“ and „Archivieren“ next to that switch. A normal button, no radio roles.
 *
 *   <SegButton @click="askDelete">{{ t('ds.delete') }}</SegButton>
 */
export default {
  props: { disabled: Boolean },
  emits: ['click'],
  template: `<span class="seg"><button type="button" :disabled="disabled" @click="$emit('click')"><slot /></button></span>`,
};
