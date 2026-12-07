import { t } from '../core/i18n.js';
import MicButton from './MicButton.js';

/**
 * Microphone (dictation) and voice mode for a builder's chat, the same two buttons as in the big chat (MicButton.js).
 * `sp` is what core/speech.js useSpeech() returns; while she answers the microphone waits.
 */
export default {
  components: { MicButton },
  props: { sp: { type: Object, required: true }, disabled: Boolean },
  setup() { return { t }; },
  template: `
  <span class="spb">
    <span v-if="sp.voiceOn.value" class="spb-state" role="status">{{ t('aic.voice.' + (sp.state.value || 'listen')) }}</span>
    <span v-if="sp.err.value" class="spb-err" role="alert">{{ sp.err.value }}</span>
    <MicButton :on="sp.dictating.value && !sp.voiceOn.value" :disabled="!sp.micOk.value || sp.voiceOn.value || disabled"
      :label="sp.micOk.value ? (sp.dictating.value ? t('aic.mic.stop') : t('aic.mic')) : t('aic.mic.none')" @click="sp.toggleDictate" />
    <MicButton kind="voice" :on="sp.voiceOn.value" :disabled="!sp.micOk.value"
      :label="sp.micOk.value ? (sp.voiceOn.value ? t('aic.voice.off') : t('aic.voice.on')) : t('aic.mic.none')" @click="sp.toggleVoice" />
  </span>`,
};
