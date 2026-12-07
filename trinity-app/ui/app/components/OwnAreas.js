import { t } from '../core/i18n.js';

/**
 * Own areas of an AI (T-JW39; engine/lib/ai-areas.js): a name and a path that are compared besides the puzzle types.
 *   <OwnAreas :areas="st.areas" />   the list [{ name, where }] is changed in place
 */
export default {
  props: { areas: { type: Array, required: true } },
  setup: () => ({ t }),
  template: `
  <div class="q-row aie-own"><span class="q-l">{{ t('aie.area') }}</span><small class="hintline">{{ t('aie.area.d') }}</small>
    <div v-for="(a, i) in areas" :key="i" class="aie-ownrow">
      <input v-model="a.name" class="inp" maxlength="60" :aria-label="t('aie.name')" :placeholder="t('aie.area.name')">
      <input v-model="a.where" class="inp mono" spellcheck="false" :aria-label="t('aie.area.where')" placeholder=".claude/commands">
      <button class="icon-btn" type="button" :aria-label="t('aie.area.drop')" :title="t('aie.area.drop')" @click="areas.splice(i, 1)">✕</button></div>
    <button class="btn aie-ownadd" type="button" @click="areas.push({ name: '', where: '' })">{{ t('aie.area.add') }}</button></div>`,
};
