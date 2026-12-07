import BackLink from './BackLink.js';

/**
 * PageHead — the head of every page (design standard B): Zurück (optional, above), title h3.h,
 * one sentence p.p, a hint line (counter, path) and the actions on the right (.pd-acts, 8px apart,
 * flush with the right edge of the column). No eyebrow; the title is the navigation's name.
 *
 *   <PageHead :title="t('rl.title')" :text="t('rl.sub', { dir })" :hint="path">
 *     <template #actions><button class="btn" type="button">…</button></template>
 *   </PageHead>
 *   <PageHead :title="st.one.name" :back="t('home.nav.rules')" @back="st.one = null" />   // a detail page
 *
 *   back   the parent's name: shows BackLink above the head (it goes to the origin first, core/store.js openFrom)
 * Events: back. Slots: actions, default (below the sentence, e.g. tags), title (instead of the plain title), pic (left of the title: the picture of a puzzle).
 */
export default {
  components: { BackLink },
  props: {
    title: { type: String, default: '' },
    text: { type: String, default: '' },
    hint: { type: String, default: '' },
    back: { type: String, default: null },
  },
  emits: ['back'],
  template: `
  <div class="page-head">
    <BackLink v-if="back !== null" :name="back" @back="$emit('back')" />
    <div class="pd-top">
      <slot name="pic" />
      <div class="ag-head">
        <h3 class="h"><slot name="title">{{ title }}</slot></h3>
        <p v-if="text" class="p">{{ text }}</p>
        <span v-if="hint" class="hintline">{{ hint }}</span>
        <slot />
      </div>
      <span v-if="$slots.actions" class="pd-acts"><slot name="actions" /></span>
    </div>
  </div>`,
};
