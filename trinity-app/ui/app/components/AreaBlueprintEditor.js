import { reactive } from 'vue';
import { t } from '../core/i18n.js';

export default {
  props: { initial: Array, needs: Array, busy: Boolean },
  emits: ['save'],
  setup(props) {
    let sequence = 0;
    const condition = (c = {}) => ({ row: ++sequence, ...c, text: c.text || '', needs: [...(c.needs || [])] });
    const topic = (topic = {}) => ({ row: ++sequence, id: topic.id, name: topic.name || '', description: topic.description || '',
      conditions: (topic.conditions || [{}]).map(condition) });
    const topics = reactive((props.initial || []).map(topic));
    function toggle(c, need) {
      c.needs = c.needs.includes(need) ? c.needs.filter(n => n !== need) : [...c.needs, need];
    }
    return { t, topics, addTopic: () => topics.push(topic()), addCondition: tp => tp.conditions.push(condition()), toggle };
  },
  template: `
    <form class="ar-editor" @submit.prevent="$emit('save', { topics, draft: false })">
      <div class="ar-section"><h2 class="ar-h4">{{ t('ar.design.title') }}</h2>
        <button type="button" class="link" @click="addTopic">+ {{ t('ar.design.topic') }}</button>
      </div>
      <fieldset v-for="(tp, i) in topics" :key="tp.row" class="ar-panel">
        <legend>{{ t('ar.design.topic') }} {{ i + 1 }}</legend>
        <div class="ar-section">
          <input v-model="tp.name" class="inp" maxlength="120" :placeholder="t('ar.f.name')" :aria-label="t('ar.design.topic')" required>
          <button type="button" class="link" @click="topics.splice(i, 1)">{{ t('ar.design.removeTopic') }}</button>
        </div>
        <input v-model="tp.description" class="inp" maxlength="300" :placeholder="t('ar.f.desc')" :aria-label="t('ar.f.desc')">
        <div v-for="(c, j) in tp.conditions" :key="c.row" class="ar-design-condition">
          <div class="ar-section">
            <input v-model="c.text" class="inp" maxlength="300" :placeholder="t('ar.design.condition')" :aria-label="t('ar.design.condition')" required>
            <button type="button" class="link" :aria-label="t('ar.design.removeCondition')" @click="tp.conditions.splice(j, 1)">×</button>
          </div>
          <div class="ar-chips">
            <span class="hintline">{{ t('ar.design.needs') }}</span>
            <button v-for="need in needs" :key="need" type="button" class="ar-chip" :aria-pressed="c.needs.includes(need)" @click="toggle(c, need)">{{ need }}</button>
          </div>
        </div>
        <button type="button" class="link" @click="addCondition(tp)">+ {{ t('ar.design.condition') }}</button>
      </fieldset>
      <div class="ar-section ar-editor-actions">
        <button type="button" class="btn" :disabled="busy" @click="$emit('save', { topics, draft: true })">{{ t('ar.design.draft') }}</button>
        <button type="submit" class="btn primary" :disabled="busy || !topics.length || topics.some(tp => !tp.conditions.length)">{{ t('ar.design.save') }}</button>
      </div>
    </form>`,
};
