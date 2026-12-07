import { ref } from 'vue';
import { t } from '../core/i18n.js';
import { asks, answer } from '../core/blockframe.js';

/**
 * A block asked to change a file (trinity.save, "writes" in block.json): the workbench says which block,
 * which file and how much changes; nothing is written before "Speichern". One ask at a time, the oldest first.
 * Nothing is committed: the change shows in git like any edit.
 */
export default {
  setup() {
    const look = ref(false);
    async function go(a, yes) { look.value = false; await answer(a, yes); }
    // hidden characters made visible in the lines shown
    const show = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, c => '⟦U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '⟧');
    return { t, asks, look, go, show };
  },
  template: `
  <div v-if="asks.length" class="bwa" role="alertdialog" :aria-label="t('ov.w.title')">
    <div class="bwa-row">
      <span class="bwa-say">{{ t(asks[0].info.isNew ? 'ov.w.new' : 'ov.w.change', { block: asks[0].block.title, path: asks[0].info.path }) }}
        <small class="mono">+{{ asks[0].info.added }} −{{ asks[0].info.removed }}</small>
        <small v-if="asks.length > 1">{{ t('ov.w.more', { n: asks.length - 1 }) }}</small></span>
      <button type="button" class="btn" @click="go(asks[0], false)">{{ t('ov.w.no.btn') }}</button>
      <button type="button" class="btn primary" @click="go(asks[0], true)">{{ t('ov.w.yes') }}</button>
    </div>
    <p v-for="w in asks[0].info.warn || []" :key="w" class="err abl-bwaerr" role="alert"><b>{{ t('ov.w.warn.' + w) }}</b> <span v-if="w !== 'ci'">{{ t('abl.bwa.read') }}</span></p>
    <small class="hintline mono">{{ t('ov.w.from', { id: asks[0].block.id }) }}</small>
    <div class="bwa-diff mono"><div v-for="(l, i) in asks[0].info.diff || []" :key="i" :class="'bwa-l' + (l.t === '+' ? ' add' : l.t === '-' ? ' rm' : '')"><i>{{ l.t }}</i>{{ show(l.s) }}</div>
      <div v-if="asks[0].info.more" class="bwa-l">{{ t('ov.w.cut', { n: asks[0].info.more }) }}</div></div>
    <small class="hintline">{{ t('ov.w.note') }}</small>
  </div>`,
};
