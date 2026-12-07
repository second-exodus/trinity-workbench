import { t } from '../core/i18n.js';
import { FONTS, FONT_LABELS, NAV, FONT_FIELDS, LAYOUT_FIELDS, IMAGE_FIELDS } from '../core/design-parts.js';

export default {
  props: { spec: Object, section: String, busy: Boolean },
  emits: ['upload'],
  setup(props, { emit }) {
    const value = (key, fallback = '') => props.spec[props.section]?.[key] ?? fallback;
    function change(key, next) {
      const section = props.spec[props.section] ||= {};
      if (next === '') delete section[key];
      else section[key] = next;
    }
    const kind = props.section === 'font' ? 'fonts' : 'images';
    function file(event, field) {
      const selected = event.target.files[0];
      event.target.value = '';
      if (selected) emit('upload', { kind, field, file: selected });
    }
    const inputs = {};
    const openFile = key => inputs[key]?.click();
    const fontName = key => FONT_LABELS[key] || t('dp.' + key);
    return { t, FONTS, NAV, FONT_FIELDS, LAYOUT_FIELDS, IMAGE_FIELDS, value, change, file, inputs, openFile, fontName };
  },
  template: `
  <section class="locks design-part">
    <h4>{{ t('dp.' + section) }}</h4>
    <div class="ea-pad">
      <template v-if="section === 'font'">
        <div v-for="key in ['display', 'body']" :key="key" class="design-part-field">
          <label class="design-part-row">{{ t('dp.' + key) }}
            <select class="inp" :value="value(key)" @change="change(key, $event.target.value)">
              <option value="">{{ t('dp.default') }}</option>
              <option v-for="(_, family) in FONTS" :key="family" :value="family">{{ fontName(family) }}</option>
              <option v-if="value(key) && !FONTS[value(key)]" :value="value(key)">{{ value(key) }}</option>
            </select>
          </label>
          <button class="btn design-upload" type="button" :disabled="busy" @click="openFile(key)">
            <span aria-hidden="true">⇪</span> {{ t('dp.fontUpload') }}
          </button>
          <input :ref="el => inputs[key] = el" hidden type="file" accept=".woff2,.ttf" :disabled="busy" @change="file($event, key)">
        </div>
      </template>
      <label v-if="section === 'layout'" class="design-part-row">{{ t('dp.nav') }}
        <select class="inp" :value="value('nav', 'left')" @change="change('nav', $event.target.value)">
          <option v-for="nav in NAV" :key="nav" :value="nav">{{ t('dp.' + nav) }}</option>
        </select>
      </label>
      <label v-if="section === 'layout'" class="design-part-row">{{ t('dp.iconFamily') }}
        <select class="inp" :value="spec.icons || 'trinity'" @change="spec.icons = $event.target.value">
          <option value="trinity">{{ t('dp.iconTrinity') }}</option>
          <option value="classic">{{ t('dp.iconClassic') }}</option>
        </select>
      </label>
      <label v-for="[key, min, max, step, fallback] in (section === 'font' ? FONT_FIELDS : section === 'layout' ? LAYOUT_FIELDS : [])" :key="key" class="design-part-row">
        <span>{{ t('dp.' + key) }}</span>
        <span class="dzt-rng design-range"><input type="range" :min="min" :max="max" :step="step" :value="value(key, fallback)" @input="change(key, $event.target.valueAsNumber)"><output>{{ value(key, fallback) }}</output></span>
      </label>
      <div v-if="section === 'images'" v-for="key in IMAGE_FIELDS" :key="key" class="design-part-field">
        <button class="btn design-upload" type="button" :disabled="busy" @click="openFile(key)">
          <span aria-hidden="true">⇪</span> {{ t('dp.' + key) }}
        </button>
        <input :ref="el => inputs[key] = el" hidden type="file" :accept="'.png,.jpg,.jpeg,.webp' + (key === 'background' ? ',.mp4,.webm' : '')" :disabled="busy" @change="file($event, key)">
        <div v-if="value(key)" class="row"><small>{{ value(key) }}</small><button class="link" type="button" @click="change(key, '')">{{ t('ds.delete') }}</button></div>
      </div>
    </div>
  </section>`,
};
