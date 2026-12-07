import { Icon } from './Icon.js';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { t } from '../core/i18n.js';
import { openSettings } from '../core/store.js';
import { cmds, togglePin } from '../core/commands.js';

/**
 * CommandsModal — „Alle Befehle“ (design chat-befehle.html, Szene 3): the whole list to browse, like the menu in
 * Claude: a search, tabs by where a command comes from, ★ pins it to the top of the menu. A click puts it into the
 * chat's input (core/commands.js; Strg+/ opens it everywhere).
 *   @pick(command) · @close · @own   „+ Eigener Befehl“
 */
const TABS = ['', 'prompts', 'trinity', 'skills', 'agents', 'pages', 'own'];

export default {
  components: { Icon },
  emits: ['pick', 'close', 'own'],
  setup(props, { emit }) {
    const q = ref(''), tab = ref('');
    const low = s => String(s || '').toLowerCase();
    const rows = computed(() => cmds.list.filter(c => (!tab.value || c.group === tab.value) && (!q.value || low(c.name + ' ' + c.desc).includes(low(q.value))))
      .sort((a, b) => (b.pinned - a.pinned)));
    const count = g => cmds.list.filter(c => !g || c.group === g).length;
    const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); emit('close'); } };
    onMounted(() => document.addEventListener('keydown', esc, true));
    onBeforeUnmount(() => document.removeEventListener('keydown', esc, true));
    const toSettings = () => { emit('close'); openSettings('ai'); };
    return { t, q, tab, rows, count, TABS, togglePin, toSettings };
  },
  template: `
  <div class="cmd-scrim" @click.self="$emit('close')">
    <div class="cmd-modal" role="dialog" aria-modal="true" :aria-label="t('cmd.all')">
      <div class="cmd-mh"><b>{{ t('cmd.all') }}</b><span class="hintline">{{ t('cmd.all.hint') }}</span><button type="button" class="icon-btn" :aria-label="t('aic.close')" @click="$emit('close')">×</button></div>
      <label class="search"><Icon name="search" /><input v-model="q" type="search" :placeholder="t('cmd.search')" :aria-label="t('cmd.search')" autocomplete="off" v-focus></label>
      <div class="vtabs cmd-tabs" role="tablist"><button v-for="g in TABS" :key="g" type="button" class="vt" role="tab" :aria-selected="String(tab === g)" @click="tab = g">{{ t('cmd.g.' + (g || 'all')) }} <small>{{ count(g) }}</small></button></div>
      <div class="cmd-mlist">
        <div v-for="c in rows" :key="c.id" class="cmd-mrow" :class="{ off: c.hidden }">
          <button type="button" class="cmd-mpick" @click="$emit('pick', c)"><span class="cmd-name">/{{ c.name }}</span><span v-if="c.args" class="cmd-arg">{{ c.args }}</span><span class="cmd-desc">{{ c.desc || t('cmd.b.' + c.name) }}</span></button>
          <span class="cmd-src">{{ t('cmd.g.' + c.group) }}{{ c.own || c.scope ? ' · ' + t('cmd.for.' + (c.own || c.scope)) : '' }}</span>
          <button type="button" class="cmd-pin" :class="{ on: c.pinned }" :aria-pressed="String(c.pinned)" :title="t('cmd.pin')" :aria-label="t('cmd.pin')" @click="togglePin(c)">★</button>
        </div>
        <p v-if="!rows.length" class="tf-empty">{{ t('cmd.none') }}</p>
      </div>
      <div class="cmd-mf"><button type="button" class="btn" @click="$emit('own')">+ {{ t('cmd.own.new') }}</button><button type="button" class="link" @click="toSettings">{{ t('cmd.toSettings') }} ›</button></div>
    </div>
  </div>`,
  directives: { focus: { mounted: el => el.focus() } },
};
