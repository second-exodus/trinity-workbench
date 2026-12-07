import { reactive, computed, watch, onMounted } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { mdToHtml } from '../core/markdown.js';
import { tasks, activeFlows, openTask } from '../core/tasks.js';
import PageHead from './PageHead.js';
import StateLine from './StateLine.js';
import CommunityShareButton from './CommunityShareButton.js';
import PuzzleSend from './PuzzleSend.js';
import { platform } from '../core/platform.js';
import { community } from '../core/community.js';

/**
 * One Checklist (Aufgaben › Checklists; design entwicklung/design/checklisten-aufgaben.html; engine lib/checklists.js):
 * the groups of the Markdown file as cards, each point with its tick. A point opens to what tells it is done and the
 * notes — how it was done, links, who — written straight into the file under the point. „→ Aufgabe“ makes a task of a
 * point: the row then shows the task, and once the task is finished the point is ticked (engine sync). „Roh“ is the
 * whole file to edit by hand.
 */
export default {
  components: { PageHead, StateLine, CommunityShareButton, PuzzleSend },
  props: { id: { type: String, required: true } },
  emits: ['back'],
  setup(props, { emit }) {
    const st = reactive({ loading: true, error: '', list: null, mode: 'view', raw: '', open: {}, notes: {}, mk: {}, adding: -1, add: '', addHint: '', group: '', onlyOpen: false, busy: false, msg: '', more: false, ask: false });
    async function load() {
      try {
        const r = await api.checklistOne(props.id);
        if (r.error) throw new Error(t('cl.err.missing'));
        st.list = r; st.error = '';
        if (st.mode !== 'raw') st.raw = r.text;
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(() => { if (!st.busy) load(); });
    watch(() => props.id, () => { st.loading = true; st.open = {}; st.mk = {}; st.mode = 'view'; load(); });
    const key = x => x.line + ':' + x.text;
    async function act(input, after) {
      st.busy = true; st.msg = '';
      try {
        const r = await api.checklistAct(props.id, input);
        if (!r.ok) { st.msg = t('cl.err.' + (['changed', 'text', 'missing', 'task'].includes(r.error) ? r.error : 'other')); await load(); }
        else { if (r.list) { st.list = r.list; st.raw = r.list.text; } if (after) after(r); }
      } catch (e) { st.msg = e.message; }
      st.busy = false;
    }
    const tick = x => act({ act: 'tick', line: x.line, text: x.text, done: !x.done });
    function flip(x) {
      const k = key(x), on = !st.open[k];
      st.open = { ...st.open, [k]: on };
      if (on) st.notes = { ...st.notes, [k]: x.notes };
    }
    const saveNotes = x => { const k = key(x), notes = st.notes[k] || ''; return act({ act: 'notes', line: x.line, text: x.text, notes }, () => { st.open = { ...st.open, [k]: false }; }); };
    const notesChanged = x => (st.notes[key(x)] || '') !== (x.notes || '');
    // → Aufgabe: a small form under the point (title = the point, the flow); the task comes back as a chip
    const flows = computed(() => activeFlows());
    function askTask(x) { const k = key(x); st.mk = { ...st.mk, [k]: st.mk[k] ? null : { title: x.text, flow: (flows.value[0] || {}).id || '' } }; }
    const makeTask = x => { const m = st.mk[key(x)]; return act({ act: 'task', line: x.line, text: x.text, title: m.title, flow: m.flow }, () => { st.mk = { ...st.mk, [key(x)]: null }; }); };
    const untask = x => act({ act: 'untask', line: x.line, text: x.text });
    const goTask = x => { if (x.task && !x.task.missing) openTask(x.task.id); };
    const day = d => (d ? new Date(d + 'T12:00:00').toLocaleDateString(I18n.state.lang, { day: 'numeric', month: 'numeric' }) : '');
    function line(x) {
      if (x.task && x.done && x.task.doneAt) return t('cl.task.doneBy', { id: x.task.id, day: day(x.task.doneAt) }) + (x.notes ? ' · ' + t('cl.note', { text: firstLine(x.notes) }) : '');
      if (x.task && !x.done) return x.task.missing ? t('cl.task.gone', { id: x.task.id }) : t('cl.task.running', { id: x.task.id, step: x.task.step || t('cl.task.open') });
      return x.notes ? t('cl.note', { text: firstLine(x.notes) }) : x.hint ? t('cl.hint', { text: x.hint }) : x.done ? t('cl.noNote') : '';
    }
    const addPoint = gi => act({ act: 'add', group: gi, text: st.add, hint: st.addHint }, () => { st.add = ''; st.addHint = ''; });
    const addGroup = () => act({ act: 'add', group: -1, groupName: st.group, text: st.add }, () => { st.group = ''; st.add = ''; st.adding = -1; });
    const saveRaw = () => act({ act: 'raw', text: st.raw }, () => { st.mode = 'view'; });
    const remove = () => act({ act: 'remove' }, () => emit('back'));
    const pct = computed(() => (st.list && st.list.of ? Math.round(st.list.done / st.list.of * 100) : 0));
    const asTask = computed(() => (st.list ? st.list.groups.flatMap(g => g.items).filter(x => x.task && !x.done).length : 0));
    const shown = g => (st.onlyOpen ? g.items.filter(x => !x.done) : g.items);
    const firstLine = s => String(s || '').split('\n').find(l => l.trim()) || '';
    const md = s => mdToHtml(s || '');
    function moreOut(e) { if (!e.currentTarget.contains(e.relatedTarget)) st.more = false; }
    return { t, st, tasks, platform, community, key, tick, flip, saveNotes, notesChanged, flows, askTask, makeTask, untask, goTask, line, addPoint, addGroup, saveRaw, remove, pct, asTask, shown, md, moreOut };
  },
  template: `
  <div class="cl-page">
    <button id="cl-page-start" type="button" class="link" @click="$emit('back')">‹ {{ t('tasks.checklists') }}</button>
    <StateLine v-if="st.loading" loading />
    <p v-else-if="st.error" class="err" role="alert">{{ st.error }}</p>
    <template v-else>
      <PageHead :title="st.list.title" :text="st.list.description || t('cl.page.sub')" :hint="st.list.source ? t('cl.source', { source: st.list.source }) : ''">
        <template #actions>
          <CommunityShareButton kind="checklists" :name="id" /><PuzzleSend kind="checklists" :name="id" local />
          <span class="seg" role="radiogroup" :aria-label="t('cl.mode')">
            <button type="button" role="radio" :aria-checked="String(st.mode === 'view')" @click="st.mode = 'view'">{{ t('cl.mode.view') }}</button>
            <button type="button" role="radio" :aria-checked="String(st.mode === 'raw')" @click="st.raw = st.list.text; st.mode = 'raw'">{{ t('cl.mode.raw') }}</button>
          </span>
          <div class="pfs-menu ar-more" @keydown.esc="st.more = false" @focusout="moreOut">
            <button type="button" class="btn ar-more-btn" aria-haspopup="menu" :aria-expanded="String(st.more)" :aria-label="t('ar.actions')" :title="t('ar.actions')" @click="st.more = !st.more">⋯</button>
            <div v-if="st.more" class="pfs-drop" role="menu">
              <button type="button" role="menuitem" class="ar-danger" @click="st.more = false; st.ask = true"><b>{{ t('cl.remove') }}</b></button>
            </div>
          </div>
        </template>
      </PageHead>
      <p v-if="platform.url || community.url" class="hintline cl-sharenote">{{ t('cl.share.note') }}</p>
      <p v-if="st.ask" class="note cl-ask" role="alert">{{ t('cl.remove.ask', { name: st.list.title }) }}
        <button type="button" class="btn sm" :disabled="st.busy" @click="remove">{{ t('cl.remove') }}</button><button type="button" class="link" @click="st.ask = false">{{ t('ds.cancel') }}</button></p>
      <p v-if="st.msg" class="err" role="alert">{{ st.msg }}</p>

      <!-- Roh: the whole Markdown file -->
      <form v-if="st.mode === 'raw'" class="locks cl-raw" @submit.prevent="saveRaw">
        <h4>{{ st.list.title }}</h4>
        <textarea v-model="st.raw" class="inp mono" rows="24" spellcheck="false" :aria-label="t('cl.mode.raw')"></textarea>
        <p class="hintline">{{ t('cl.raw.hint') }}</p>
        <div class="ar-chips"><button type="submit" class="btn primary sm" :disabled="st.busy || st.raw === st.list.text">{{ t('tpl.save') }}</button><button type="button" class="link" @click="st.mode = 'view'">{{ t('ds.cancel') }}</button></div>
      </form>

      <template v-else>
        <div class="cl-sum">
          <span class="bp-bar" aria-hidden="true"><i :style="{ width: pct + '%' }"></i></span>
          <span class="hintline">{{ t('cl.sum', { done: st.list.done, of: st.list.of }) }}<template v-if="asTask"> · {{ t('cl.asTask', { n: asTask }) }}</template></span>
          <button v-if="st.list.of > st.list.done" type="button" class="link" :aria-pressed="String(st.onlyOpen)" @click="st.onlyOpen = !st.onlyOpen">{{ st.onlyOpen ? t('cl.showAll') : t('cl.onlyOpen') }}</button>
        </div>
        <p v-if="!st.list.groups.length" class="hintline">{{ t('cl.empty') }}</p>
        <div v-for="(g, gi) in st.list.groups" :key="gi + g.name" class="locks cl-group">
          <h4>{{ g.name || t('cl.points') }}<span>{{ t('cl.of', { done: g.items.filter(x => x.done).length, of: g.items.length }) }}</span></h4>
          <div v-for="x in shown(g)" :key="key(x)" class="srow cl-row" :class="{ done: x.done, 'open-row': st.open[key(x)] || st.mk[key(x)] }">
            <button type="button" class="cb" :class="{ task: x.task && !x.done }" role="checkbox" :aria-checked="String(x.done)" :aria-label="x.text" :disabled="st.busy" @click="tick(x)"></button>
            <b><button type="button" class="link cl-name" :aria-expanded="String(!!st.open[key(x)])" @click="flip(x)">{{ x.text }}</button></b>
            <small>{{ line(x) }}</small>
            <span class="ep-ctl">
              <button v-if="x.task && !x.task.missing" type="button" class="ck-task" @click="goTask(x)"><span class="uid">{{ x.task.id }}</span> {{ x.done ? t('cl.task.finished') : x.task.step || t('cl.task.open') }} ›</button>
              <button v-else-if="!x.done" type="button" class="link" :aria-expanded="String(!!st.mk[key(x)])" @click="askTask(x)">→ {{ t('cl.task.make') }}</button>
              <button type="button" class="link" @click="flip(x)">{{ st.open[key(x)] ? '▾' : (x.notes ? t('cl.notes.open') : t('cl.notes.write')) + ' ›' }}</button>
            </span>
            <!-- → Aufgabe: the task gets the point as its title and „how to tell“ in its text -->
            <form v-if="st.mk[key(x)]" class="ck-make" @submit.prevent="makeTask(x)">
              <b>{{ t('cl.task.formH') }}</b>
              <div class="ck-row">
                <label class="ck-title">{{ t('tasks.col.title') }}<input v-model="st.mk[key(x)].title" class="inp" maxlength="200" required v-focus></label>
                <label v-if="flows.length > 1">{{ t('tasks.col.flow') }}<select v-model="st.mk[key(x)].flow" class="inp"><option v-for="f in flows" :key="f.id" :value="f.id">{{ f.name }}</option></select></label>
                <button type="submit" class="btn primary sm" :disabled="st.busy || !st.mk[key(x)].title.trim()">{{ t('cl.task.create') }}</button>
                <button type="button" class="link" @click="askTask(x)">{{ t('ds.cancel') }}</button>
              </div>
              <small class="hintline">{{ t('cl.task.explain') }}</small>
            </form>
            <div v-if="st.open[key(x)]" class="cl-detail">
              <div v-if="x.hint" class="ar-hint"><b>{{ t('cl.hint.h') }}</b><span>{{ x.hint }}</span></div>
              <label class="cl-notes">{{ t('cl.notes.h') }}
                <textarea v-model="st.notes[key(x)]" class="inp" rows="5" :placeholder="t('cl.notes.ph')" v-focus></textarea></label>
              <div class="ar-chips">
                <button type="button" class="btn primary sm" :disabled="st.busy || !notesChanged(x)" @click="saveNotes(x)">{{ t('cl.notes.save') }}</button>
                <button v-if="!x.done" type="button" class="btn sm" :disabled="st.busy" @click="notesChanged(x) ? saveNotes(x).then(() => tick(x)) : tick(x)">{{ t('cl.tickNow') }}</button>
                <button v-if="x.task" type="button" class="link" :disabled="st.busy" @click="untask(x)">{{ t('cl.task.drop') }}</button>
                <button type="button" class="link" @click="flip(x)">{{ t('ds.cancel') }}</button>
              </div>
              <div v-if="x.notes && !notesChanged(x)" class="md cl-md" v-html="md(x.notes)"></div>
            </div>
          </div>
          <div class="srow cl-add">
            <form v-if="st.adding === gi" class="cl-addform" @submit.prevent="addPoint(gi)">
              <input v-model="st.add" class="inp" maxlength="300" required :placeholder="t('cl.add.ph')" :aria-label="t('cl.add')" v-focus>
              <input v-model="st.addHint" class="inp" maxlength="300" :placeholder="t('cl.add.hint')" :aria-label="t('cl.add.hint')">
              <button type="submit" class="btn sm" :disabled="st.busy || !st.add.trim()">{{ t('cl.add') }}</button><button type="button" class="link" @click="st.adding = -1">{{ t('ds.cancel') }}</button>
            </form>
            <button v-else type="button" class="link" @click="st.adding = gi; st.add = ''; st.addHint = ''">+ {{ t('cl.add') }}</button>
          </div>
        </div>
        <form v-if="st.adding === -2" class="locks cl-group cl-addgroup" @submit.prevent="addGroup">
          <h4>{{ t('cl.addGroup') }}</h4>
          <div class="cl-addform"><input v-model="st.group" class="inp" maxlength="120" required :placeholder="t('cl.f.group.ph')" v-focus><input v-model="st.add" class="inp" maxlength="300" required :placeholder="t('cl.add.ph')">
            <button type="submit" class="btn sm" :disabled="st.busy || !st.group.trim() || !st.add.trim()">{{ t('cl.add') }}</button><button type="button" class="link" @click="st.adding = -1">{{ t('ds.cancel') }}</button></div>
        </form>
        <p v-else class="hintline"><button type="button" class="link" @click="st.adding = -2; st.group = ''; st.add = ''">+ {{ t('cl.addGroup') }}</button></p>
      </template>
    </template>
  </div>`,
};
