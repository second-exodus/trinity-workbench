import { Icon } from './Icon.js';
/**
 * MicButton — the one microphone of the app (design standard, Block-Chat: „Ein Mikrofon“): a round icon button in the
 * Trinity chat's look (.aic-icon), the same size, colour and „hört zu“ ring everywhere — Trinity chat, the builders'
 * chats (SpeechButtons.js), the Zeichenbrett, the consoles. kind 'mic' = dictation, 'voice' = voice mode.
 *
 *   <MicButton :on="dictating" :disabled="!micOk" :label="t('aic.mic')" @click="toggleDictate" />
 *   <MicButton kind="voice" :on="voiceOn" :label="t('aic.voice.on')" @click="toggleVoice" />
 *
 *   on        listening (aria-pressed, the ring)
 *   label     title and accessible name
 *   pressed   false: no aria-pressed (a button that sends, not a toggle)
 * Events: click.
 */
export default {
  components: { Icon },
  props: {
    kind: { type: String, default: 'mic' },
    on: Boolean,
    disabled: Boolean,
    label: { type: String, default: '' },
    pressed: { type: Boolean, default: true },
  },
  emits: ['click'],
  template: `
  <button class="aic-icon mic-btn" :class="{ on }" type="button" :disabled="disabled" :aria-pressed="pressed ? String(on) : null" :title="label" :aria-label="label" @click="$emit('click', $event)">
    <Icon name="mic-wave" v-if="kind === 'voice'" />
    <Icon name="mic" v-else />
  </button>`,
};
