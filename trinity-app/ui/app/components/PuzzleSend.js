import { Icon } from './Icon.js';
import { reactive, computed } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, thumbUrl } from '../core/platform.js';
import DialogShell from './DialogShell.js';
import PlatformIcon from './PlatformIcon.js';

/**
 * Puzzles schicken (contract 1.37, design entwicklung/design/puzzles-senden.html): the round send icon of a puzzle's
 * page and its dialog. To: people (into the direct chat), project chats one is in, followed topic channels; a line of
 * text; the card as it arrives.
 *   <PuzzleSend :id="item.id" :name="item.name" :kind="item.kind" />        a shared item (trinity-internal)
 *   <PuzzleSend kind="skills" :name="skill.id" local />                      a puzzle of this project (Brain)
 * Not on the server yet (only local): the dialog asks first whether to upload it — then only for the people it goes
 * to (grant people), never into the catalog (F1). Someone who does not see it: the dialog says so and offers to give
 * it to them; the server lets operators, admins and (grant people) the people in it do that (F3).
 * The engine is engine/lib/platform-work.js sendItem/give; the AI does the same with trinity_share send/give.
 */
export default {
  components: { Icon, DialogShell, PlatformIcon },
  props: { id: { type: String, default: '' }, kind: { type: String, default: '' }, name: { type: String, default: '' }, local: { type: Boolean, default: false }, icon: { type: Boolean, default: true } },
  setup(props, { expose }) {
    const st = reactive({ open: false, loading: false, q: '', to: [], text: '', people: [], me: '', projects: [], topics: [],
      busy: false, error: '', notShared: false, blind: [], done: '', giveError: '', item: null });
    const itemId = computed(() => props.id || (props.kind && props.name ? props.kind + '/' + props.name : ''));
    const shown = computed(() => !!(platform.url && platform.me) && !!itemId.value);
    async function open() {
      Object.assign(st, { open: true, loading: true, q: '', to: [], text: '', error: '', notShared: false, blind: [], done: '', giveError: '' });
      // the item as the server has it (its picture for the card); a puzzle not shared yet has none
      const [p, pr, tp, it] = await Promise.all([api.platformPeople().catch(() => ({})), api.platformProjects().catch(() => ({})), api.redenTopics().catch(() => ({})), api.platformItem(itemId.value).catch(() => ({}))]);
      st.item = it && it.item ? it.item : null;
      st.me = p.me ? p.me.id : '';
      st.people = (p.people || []).filter(x => x.id !== st.me).map(x => ({ key: 'p:' + x.id, kind: 'person', id: x.id, name: x.displayName || x.name }));
      st.projects = (pr.projects || []).filter(x => x.myRole && x.myRole !== 'requested').map(x => ({ key: 'r:' + x.id, kind: 'project', id: x.local ? 'local' : x.id, name: x.name }));
      st.topics = (tp.channels || []).filter(x => x.following).map(x => ({ key: 't:' + x.topic, kind: 'topic', id: x.topic, name: x.name || x.topic }));
      st.loading = false;
    }
    const all = computed(() => [...st.people, ...st.projects, ...st.topics]);
    const found = computed(() => {
      const q = st.q.trim().toLowerCase();
      if (!q) return [];
      return all.value.filter(x => !st.to.some(y => y.key === x.key) && x.name.toLowerCase().includes(q)).slice(0, 8);
    });
    function add(x) { st.to.push(x); st.q = ''; st.notShared = false; st.blind = []; st.error = ''; }
    function drop(x) { st.to = st.to.filter(y => y.key !== x.key); st.blind = st.blind.filter(id => id !== x.id); }
    const target = x => (x.kind === 'person' ? { person: x.id } : x.kind === 'project' ? { project: x.id } : { topic: x.id });
    const nameOf = id => (st.people.find(x => x.id === id) || { name: id }).name;
    async function send(upload = false) {
      st.busy = true; st.error = ''; st.giveError = '';
      try {
        const r = await api.workSend({ id: props.id || undefined, kind: props.kind || undefined, name: props.name || undefined, to: st.to.map(target), text: st.text, upload });
        if (r.error === 'not-shared') st.notShared = true;
        else if (r.sent) {
          const blind = r.sent.filter(s => s.error === 'not-visible').map(s => s.person);
          const failed = r.sent.filter(s => !s.ok && s.error !== 'not-visible');
          // what arrived is out of the list; who does not see it stays, with the offer to give it to them
          const okKeys = new Set(r.sent.filter(s => s.ok).map(s => (s.person ? 'p:' + s.person : s.project ? 'r:' + s.project : 't:' + s.topic)));
          st.to = st.to.filter(x => !okKeys.has(x.key) && !(x.kind === 'project' && x.id === 'local' && r.sent.some(s => s.ok && s.project)));
          st.blind = blind;
          if (failed.length) st.error = failed[0].error;
          if (!st.to.length && !failed.length) st.done = t('psd.done');
          st.notShared = false;
        } else st.error = r.error || 'server';
      } catch { st.error = 'unreachable'; }
      st.busy = false;
    }
    async function give() {
      st.busy = true; st.giveError = '';
      try {
        const r = await api.workGive(itemId.value, st.blind);
        if (r.ok) { st.blind = []; st.busy = false; return send(); }
        st.giveError = r.error || 'server';
      } catch { st.giveError = 'unreachable'; }
      st.busy = false;
    }
    const err = e => (t('psd.err.' + e) === 'psd.err.' + e ? t('psd.err.server') : t('psd.err.' + e));
    const kindName = k => (t('pfx.one.' + k) === 'pfx.one.' + k ? k : t('pfx.one.' + k));
    const cover = it => (it && it.cover ? thumbUrl(it.id, it.cover.version, it.cover) : '');
    const card = computed(() => st.item || { id: itemId.value, kind: props.kind || itemId.value.split('/')[0], name: props.name });
    expose({ open });   // ShareButton.js: „In einer Nachricht senden“ opens the same dialog
    return { t, st, card, cover, shown, open, found, add, drop, send, give, nameOf, err, kindName };
  },
  template: `
  <button v-if="shown && icon" type="button" class="psd-ic" :aria-label="t('psd.open')" :title="t('psd.open')" @click="open"><Icon name="send" /></button>
  <DialogShell v-if="st.open" :title="t('psd.title', { name })" size="md" @close="st.open = false">
    <p v-if="st.loading" class="p">{{ t('pf.loading') }}</p>
    <template v-else>
      <label class="psd-field"><span>{{ t('psd.to') }}</span>
        <span class="psd-to">
          <span v-for="x in st.to" :key="x.key" class="psd-chip"><em v-if="x.kind !== 'person'">{{ x.kind === 'project' ? '#' : '~' }}</em>{{ x.name }}<button type="button" :aria-label="t('psd.drop', { name: x.name })" @click="drop(x)">✕</button></span>
          <input v-model="st.q" type="text" :placeholder="st.to.length ? '' : t('psd.to.ph')" :aria-label="t('psd.to')" @keydown.enter.prevent="found[0] && add(found[0])">
        </span>
      </label>
      <div v-if="found.length" class="psd-list" role="listbox" :aria-label="t('psd.to')">
        <button v-for="x in found" :key="x.key" type="button" role="option" class="pch-pick-it" @click="add(x)"><em>{{ t('psd.k.' + x.kind) }}</em>{{ x.name }}</button>
      </div>
      <label class="psd-field"><span>{{ t('psd.text') }}</span><input v-model="st.text" class="inp" type="text" maxlength="4000"></label>
      <div class="psd-field"><span>{{ t('psd.card') }}</span>
        <span class="pch-att psd-card"><span class="pch-att-pic" :class="{ ic: !cover(card) }"><img v-if="cover(card)" :src="cover(card)" alt=""><PlatformIcon v-else :item="card" /></span><span><em>{{ kindName(card.kind) }}</em><b>{{ card.name || name }}</b><small v-if="card.latest">v{{ card.latest }}</small></span></span>
      </div>
      <div v-if="st.notShared" class="psd-warn" role="status"><b>{{ t('psd.notShared.h') }}</b> {{ t('psd.notShared', { name }) }}</div>
      <div v-if="st.blind.length" class="psd-warn" role="status"><b>{{ t('psd.blind', { who: st.blind.map(nameOf).join(', '), name }) }}</b> {{ t('psd.blind.d') }}
        <span class="psd-acts"><button type="button" class="btn sm" :disabled="st.busy" @click="give">{{ t('psd.give', { who: st.blind.map(nameOf).join(', ') }) }}</button></span>
        <span v-if="st.giveError" class="err">{{ err(st.giveError) }}</span>
      </div>
      <p v-if="st.error" class="err" role="alert">{{ err(st.error) }}</p>
      <p v-if="st.done" class="note" role="status">{{ st.done }}</p>
    </template>
    <template #foot>
      <button class="btn" type="button" @click="st.open = false">{{ st.done ? t('ds.close') : t('psd.cancel') }}</button>
      <button v-if="st.notShared" class="btn primary" type="button" :disabled="st.busy || !st.to.length" @click="send(true)">{{ t('psd.upload') }}</button>
      <button v-else-if="!st.done" class="btn primary" type="button" :disabled="st.busy || !st.to.length || st.loading" @click="send()">{{ t('psd.send') }}</button>
    </template>
  </DialogShell>`,
};
