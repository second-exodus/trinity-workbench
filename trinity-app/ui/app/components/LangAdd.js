import { ref, reactive, computed, nextTick } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { Icon } from './Icon.js';

/**
 * Sprache hinzufügen: the app does not translate itself — it says what a new language is
 * (one <code>.json in locales/ plus one line in languages.json) and hands the user's AI an
 * exact instruction. The locales folder comes from the server, never from here.
 */

const CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;

export default {
  components: { Icon },
  setup() {
    const open = ref(false), modal = ref(false), note = ref(''), manual = ref(false);
    const f = reactive({ code: '', name: '', dir: 'ltr' });
    const folder = ref('locales');
    fetch('/api/locales').then(r => r.json()).then(d => { if (d.dir) folder.value = d.dir; }).catch(() => {});

    const code = computed(() => f.code.trim());
    const taken = computed(() => I18n.state.languages.some(l => l.code.toLowerCase() === code.value.toLowerCase()));
    const problem = computed(() => {
      if (!code.value) return '';
      if (!CODE.test(code.value)) return t('lang.add.code.bad');
      if (taken.value) return t('lang.add.code.taken');
      return '';
    });
    const ready = computed(() => code.value && f.name.trim() && !problem.value);

    // The source file: English, exactly as the app loaded it.
    const source = computed(() => JSON.stringify(I18n.state.dicts.en || {}, null, 2));
    const prompt = computed(() => t('lang.add.prompt', {
      folder: folder.value, code: code.value, name: f.name.trim(), dir: f.dir, dirName: t('lang.add.' + f.dir),
    }));

    function reset() { open.value = false; f.code = ''; f.name = ''; f.dir = 'ltr'; }
    async function show() {
      if (!ready.value) return;
      modal.value = true; note.value = ''; manual.value = false;
      await nextTick();
      document.getElementById('lang-box')?.focus();
    }
    function close() { modal.value = false; }
    async function copy() {
      try { await navigator.clipboard.writeText(prompt.value); note.value = t('lang.add.copied'); }
      catch {
        manual.value = true; note.value = t('tpl.copyFail');
        await nextTick();
        document.getElementById('lang-prompt')?.select();
      }
    }

    return { t, f, open, modal, note, manual, folder, problem, ready, source, prompt, reset, show, close, copy };
  },
  template: `
  <div class="lang-add">
    <button v-if="!open" class="btn" type="button" @click="open = true">+ {{ t('lang.add') }}</button>
    <div v-else class="lang-form">
      <b class="lang-h">{{ t('lang.add.title') }}</b>
      <p class="note">{{ t('lang.add.how', { folder }) }}</p>
      <div class="lang-fields">
        <div class="grp"><label for="lang-code" class="lbl">{{ t('lang.add.code') }}</label>
          <input id="lang-code" v-model="f.code" class="tpl-input" type="text" autocomplete="off" spellcheck="false" :placeholder="t('lang.add.code.ph')" :aria-invalid="String(!!problem)">
          <small class="note">{{ problem || t('lang.add.code.hint') }}</small>
        </div>
        <div class="grp"><label for="lang-name" class="lbl">{{ t('lang.add.name') }}</label>
          <input id="lang-name" v-model="f.name" class="tpl-input" type="text" autocomplete="off" :placeholder="t('lang.add.name.ph')">
          <small class="note">{{ t('lang.add.name.hint') }}</small>
        </div>
        <div class="grp"><b>{{ t('lang.add.dir') }}</b>
          <div class="seg" role="radiogroup" :aria-label="t('lang.add.dir')">
            <button type="button" role="radio" :aria-checked="String(f.dir === 'ltr')" @click="f.dir = 'ltr'">{{ t('lang.add.ltr') }}</button>
            <button type="button" role="radio" :aria-checked="String(f.dir === 'rtl')" @click="f.dir = 'rtl'">{{ t('lang.add.rtl') }}</button>
          </div>
        </div>
      </div>
      <div class="row lang-actions">
        <button class="btn" type="button" @click="reset">{{ t('tpl.cancel') }}</button>
        <button class="btn primary" type="button" :disabled="!ready" @click="show">{{ t('lang.add.next') }}</button>
      </div>
    </div>

    <div v-if="modal" class="ask lang-modal" @click.self="close">
      <div id="lang-box" class="ask-box lang-box" role="dialog" aria-modal="true" aria-labelledby="lang-mtitle" tabindex="-1" @keydown.esc="close">
        <button class="icon-btn ask-x" type="button" :aria-label="t('md.filter.close')" :title="t('md.filter.close')" @click="close"><Icon name="close" /></button>
        <b id="lang-mtitle">{{ t('lang.add.file', { folder }) }}</b>
        <textarea class="tpl-json lang-json" readonly rows="14" dir="ltr" :aria-label="folder + '/en.json'" :value="source"></textarea>
        <p>{{ t('lang.add.give', { name: f.name.trim(), code: f.code.trim() }) }}</p>
        <textarea v-if="manual" id="lang-prompt" class="tpl-json" readonly rows="8" :value="prompt"></textarea>
        <div class="row lang-copy">
          <button class="btn primary" type="button" @click="copy">{{ t('lang.add.copy') }}</button>
          <span class="note" aria-live="polite">{{ note }}</span>
        </div>
      </div>
    </div>
  </div>`,
};
