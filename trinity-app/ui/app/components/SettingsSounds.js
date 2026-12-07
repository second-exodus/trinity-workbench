import { ref, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { sounds, MOMENTS, loadSounds, setSoundsOn, hear } from '../core/sounds.js';

/**
 * Einstellungen › Trinity › Töne (design trinity-design/screens/setup/stimme-und-toene.html, F3; docs/klaenge.md): the
 * switch for the sounds for moments (on by default, saved at once for this person, ~/.trinity/sounds.json) and the five
 * moments, each with ▶ to listen — also while switched off. With „Nicht stören“ set it says that it is quiet now.
 */
export default {
  setup() {
    const bad = ref(false);
    onMounted(() => loadSounds(true));
    async function toggle() {
      bad.value = false;
      const r = await setSoundsOn(!sounds.on);
      if (!r.ok) bad.value = true;
    }
    return { t, sounds, MOMENTS, toggle, hear, bad };
  },
  template: `
  <div class="ssn">
    <p v-if="bad" class="err" role="alert"><b>{{ t('snd.err.save') }}</b> <span>{{ t('ea.loadFail.do') }}</span></p>
    <div class="locks">
      <h4><b>{{ t('snd.box.on') }}</b></h4>
      <div class="q-row sfc-line">
        <span class="q-l">{{ t('snd.on') }}</span>
        <button class="sw" type="button" role="switch" data-trinity="settings.ai.sounds.on" :aria-checked="String(sounds.on)" :aria-label="t('snd.on')" @click="toggle"></button>
        <small class="hintline">{{ t('snd.on.hint') }}</small>
        <small v-if="sounds.on && sounds.dnd" class="hintline" role="status">{{ t('snd.dnd') }}</small>
      </div>
    </div>
    <div class="locks">
      <h4><b>{{ t('snd.box.moments') }}</b><span>{{ t('snd.box.moments.hint') }}</span></h4>
      <ul class="ssn-list">
        <li v-for="k in MOMENTS" :key="k" class="ssn-m">
          <button type="button" class="fk-hear" :aria-label="t('snd.hear', { name: t('snd.m.' + k) })" :title="t('snd.hear', { name: t('snd.m.' + k) })" @click="hear(k)">▶</button>
          <span class="ssn-tx"><b>{{ t('snd.m.' + k) }}</b><small>{{ t('snd.m.' + k + '.when') }}</small></span>
        </li>
      </ul>
    </div>
  </div>`,
};
