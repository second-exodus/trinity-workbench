import { computed } from 'vue';
import { initials, tone } from '../core/people.js';
import { photoUrl } from '../core/platform.js';

/**
 * Avatar — the one face of a person or a project (design standard C): round = person, square = project,
 * the colour from the id (core/people.js tone), the letters from the name (initials), or a picture.
 * Sizes 20 (chip) · 28 (lists, chat, feed) · 40 (people) · 64 (card). The social sizes (logo 88,
 * profile 116, call tiles) keep their own parts.
 *
 *   <Avatar :name="p.name" :id="p.id" />                       // a person, 28
 *   <Avatar :name="pr.name" :id="pr.id" project :size="40" />  // a project
 *   <Avatar :name="p.name" :id="p.id" :src="p.photo" :size="64" />
 * A person with a profile picture on the platform (1.33) shows it without :src (core/platform.js photoUrl).
 */
const SIZES = [20, 28, 40, 64];

export default {
  props: {
    name: { type: String, default: '' },
    id: { type: [String, Number], default: '' },
    size: { type: Number, default: 28 },
    project: Boolean,
    src: { type: String, default: '' },
    title: { type: String, default: null },
  },
  setup(props) {
    const s = computed(() => (SIZES.includes(props.size) ? props.size : 28));
    const cls = computed(() => ['avatar', 'av-' + s.value, 'pfx-k' + tone(props.id || props.name), { sq: props.project }]);
    const letters = computed(() => initials(props.name));
    const pic = computed(() => props.src || (props.project ? '' : photoUrl(props.id)));
    return { cls, letters, pic };
  },
  template: `<span :class="cls" :title="title === null ? name : title" aria-hidden="true"><img v-if="pic" :src="pic" alt=""><span v-else>{{ letters }}</span></span>`,
};
