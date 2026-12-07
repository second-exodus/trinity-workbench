import { computed, onMounted, reactive } from 'vue';
import { t } from '../core/i18n.js';
import { cmds, loadCommands, toggleHidden, togglePin, setOrder, setShortcut, saveOwn, removeOwn, keyName } from '../core/commands.js';

/**
 * Einstellungen › Trinity › Befehle (design chat-befehle.html, Szenen 4 und 5): what / shows in the chat and in which
 * order (drag), hidden ones (switch), pinned ones (★), shortcuts — per person, never in the Git (~/.trinity/commands.json).
 * Own commands: a name, what it says, what happens (a text to Trinity, a block, a skill, a page, a tool); the person's
 * own unless „Fürs Team“ (trinity-brain/commands/, one commit, shareable like a skill). engine/lib/commands.js.
 */
const ACTIONS = ['ask', 'block', 'skill', 'page', 'tool'];
const BLOCKS = ['stats', 'aufgaben', 'sprint'];
const empty = () => ({ name: '', description: '', action: 'block', target: '', args: '', shortcut: '', body: '', for: 'me' });

export default {
  setup() {
    const st = reactive({ form: null, prev: '', busy: false, msg: '', bad: false, drag: '', over: '', keyFor: '' });
    onMounted(async () => {
      await loadCommands();
      if (cmds.pending === 'new') { cmds.pending = null; st.form = empty(); }
    });
    const desc = c => c.desc || t('cmd.b.' + c.name);
    const skills = computed(() => cmds.list.filter(c => c.group === 'skills'));
    const pages = computed(() => cmds.list.filter(c => c.group === 'pages'));
    // drag a row onto another: it takes that place
    function drop(target) {
      const ids = cmds.list.map(c => c.id);
      const from = ids.indexOf(st.drag), to = ids.indexOf(target.id);
      st.drag = ''; st.over = '';
      if (from < 0 || to < 0 || from === to) return;
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      setOrder(ids);
    }
    // a shortcut: the next key with Strg, Alt or Cmd; Esc takes it away
    function keyCapture(c, e) {
      e.preventDefault();
      if (e.key === 'Escape') { st.keyFor = ''; return; }
      if (e.key === 'Backspace' || e.key === 'Delete') { setShortcut(c, ''); st.keyFor = ''; return; }
      const k = keyName(e);
      if (!k || !/(Ctrl|Alt|Meta)\+/.test(k)) return;
      setShortcut(c, k); st.keyFor = '';
    }
    function edit(c) {
      st.msg = '';
      if (!c) { st.form = empty(); st.prev = ''; return; }
      // the file is read by the engine: the list carries what the form needs
      st.form = { name: c.name, description: c.desc, action: c.action || 'ask', target: c.target || '', args: c.args || '', shortcut: c.shortcut || '', body: c.body || '', for: c.own || 'me' };
      st.prev = c.name;
    }
    async function save() {
      st.busy = true; st.msg = ''; st.bad = false;
      try {
        const r = await saveOwn(st.form, st.prev);
        if (!r.ok) { st.msg = (r.problems || []).map(p => t('cmd.err.' + p.code)).join(' ') || r.error || ''; st.bad = true; return; }
        st.msg = t(r.committed ? 'cmd.saved.committed' : 'cmd.saved'); st.form = null;
      } catch (e) { st.msg = e.message; st.bad = true; } finally { st.busy = false; }
    }
    async function remove(c) { const r = await removeOwn(c.name); st.msg = r.ok ? t('cmd.removed', { name: c.name }) : r.error || ''; st.bad = !r.ok; }
    const hiddenN = computed(() => cmds.list.filter(c => c.hidden).length);
    return { t, cmds, st, desc, skills, pages, drop, keyCapture, edit, save, remove, toggleHidden, togglePin, hiddenN, ACTIONS, BLOCKS };
  },
  template: `
  <div class="cmds">
    <p class="p">{{ t('cmd.set.lead') }}</p>
    <div v-if="st.form" class="locks cmd-edit">
      <h4><b>{{ st.prev ? t('cmd.own.edit', { name: st.prev }) : t('cmd.own.new') }}</b><span>{{ st.form.for === 'team' ? 'trinity-brain/commands/' : '~/.trinity/commands/' }}{{ st.form.name || '…' }}.md</span></h4>
      <div class="q-grid">
        <div class="q-row"><span class="q-l">{{ t('cmd.f.name') }}</span><input class="inp mono" v-model="st.form.name" placeholder="standup" autocomplete="off"></div>
        <div class="q-row"><span class="q-l">{{ t('cmd.f.args') }}</span><input class="inp mono" v-model="st.form.args" :placeholder="t('cmd.f.args.ph')" autocomplete="off"></div>
      </div>
      <div class="q-row"><span class="q-l">{{ t('cmd.f.desc') }}</span><input class="inp" v-model="st.form.description" :placeholder="t('cmd.f.desc.ph')"></div>
      <div class="q-row"><span class="q-l">{{ t('cmd.f.action') }}</span>
        <span class="seg" role="radiogroup"><button v-for="a in ACTIONS.filter(x => x !== 'ask' || st.form.action === 'ask')" :key="a" type="button" role="radio" :aria-checked="String(st.form.action === a)" @click="st.form.action = a">{{ t('cmd.a.' + a) }}</button></span>
        <small class="hintline">{{ t('cmd.a.' + st.form.action + '.hint') }}</small>
        <small class="hintline">{{ t('pmt.cmd.hint') }}</small></div>
      <div v-if="st.form.action === 'block'" class="q-row"><span class="q-l">{{ t('cmd.f.block') }}</span><select class="inp" v-model="st.form.target"><option value="">–</option><option v-for="b in BLOCKS" :key="b" :value="b">/{{ b }} · {{ t('cmd.b.' + b) }}</option></select></div>
      <div v-else-if="st.form.action === 'skill'" class="q-row"><span class="q-l">{{ t('cmd.f.skill') }}</span><select class="inp" v-model="st.form.target"><option value="">–</option><option v-for="s in skills" :key="s.id" :value="s.name">{{ s.name }}</option></select></div>
      <div v-else-if="st.form.action === 'page'" class="q-row"><span class="q-l">{{ t('cmd.f.page') }}</span><select class="inp" v-model="st.form.target"><option value="">–</option><option v-for="p in pages" :key="p.id" :value="p.target">{{ p.desc }}</option></select></div>
      <div v-else-if="st.form.action === 'tool'" class="q-row"><span class="q-l">{{ t('cmd.f.tool') }}</span><input class="inp mono" v-model="st.form.target" placeholder="git-bash"></div>
      <div v-if="st.form.action === 'ask' || st.form.action === 'skill'" class="q-row"><span class="q-l">{{ st.form.action === 'ask' ? t('cmd.f.body') : t('cmd.f.body.skill') }}</span>
        <textarea class="inp" rows="4" v-model="st.form.body" :placeholder="t('cmd.f.body.ph')"></textarea>
        <small class="hintline">{{ t('cmd.f.vars') }}</small></div>
      <div class="q-row"><span class="q-l">{{ t('cmd.f.for') }}</span>
        <span class="seg" role="radiogroup"><button type="button" role="radio" :aria-checked="String(st.form.for === 'me')" @click="st.form.for = 'me'">{{ t('cmd.for.me') }}</button><button type="button" role="radio" :aria-checked="String(st.form.for === 'team')" @click="st.form.for = 'team'">{{ t('cmd.for.team') }}</button></span>
        <small class="hintline">{{ st.form.for === 'team' ? t('cmd.for.team.hint') : t('cmd.for.me.hint') }}</small></div>
      <div class="q-row q-inline"><button class="btn" type="button" @click="st.form = null">{{ t('tf.remove.no') }}</button><button class="btn primary" type="button" :disabled="st.busy || !st.form.name.trim()" @click="save">{{ t('cmd.save') }}</button><span class="hintline">{{ t('cmd.ai.too') }}</span></div>
    </div>
    <p v-if="st.msg" :class="st.bad ? 'err' : 'note'" role="status">{{ st.msg }}</p>

    <div class="locks">
      <h4><b>{{ t('cmd.set.list') }}</b><span>{{ t('cmd.set.count', { n: cmds.list.length, h: hiddenN }) }}</span></h4>
      <div v-for="c in cmds.list" :key="c.id" class="tf-row cmd-srow" :class="{ over: st.over === c.id, off: c.hidden }" draggable="true"
        @dragstart="st.drag = c.id" @dragend="st.drag = ''; st.over = ''" @dragover.prevent="st.over = c.id" @drop.prevent="drop(c)">
        <span class="cmd-grip" aria-hidden="true">⠿</span>
        <button class="sw" type="button" role="switch" :aria-checked="String(!c.hidden)" :aria-label="t('cmd.set.show', { name: c.name })" @click="toggleHidden(c)"></button>
        <span class="tf-t"><b>/{{ c.name }}<small v-if="c.args" class="cmd-arg"> {{ c.args }}</small></b><small>{{ desc(c) }} · {{ t('cmd.g.' + c.group) }}<template v-if="c.own"> · {{ t('cmd.for.' + c.own) }}</template></small></span>
        <span class="cmd-sacts">
          <button type="button" class="cmd-pin" :class="{ on: c.pinned }" :aria-pressed="String(c.pinned)" :title="t('cmd.pin')" :aria-label="t('cmd.pin')" @click="togglePin(c)">★</button>
          <button v-if="st.keyFor !== c.id" type="button" class="link" @click="st.keyFor = c.id">{{ c.shortcut || t('cmd.key') }}</button>
          <input v-else class="inp mono cmd-keyin" :placeholder="t('cmd.key.ph')" readonly v-focus @keydown="e => keyCapture(c, e)" @blur="st.keyFor = ''">
          <template v-if="c.own"><button type="button" class="link" @click="edit(c)">{{ t('cmd.edit') }}</button><button type="button" class="link" @click="remove(c)">{{ t('cmd.remove') }}</button></template>
        </span>
      </div>
      <div class="q-row"><div class="row"><button class="btn primary" type="button" @click="edit(null)">+ {{ t('cmd.own.new') }}</button></div></div>
    </div>
    <div class="locks">
      <h4><b>{{ t('cmd.where') }}</b><span>{{ t('cmd.where.hint') }}</span></h4>
      <div class="tf-row tf-row2"><span class="tf-t"><b>{{ t('cmd.for.team') }}</b><small><code>trinity-brain/commands/</code> · {{ t('cmd.for.team.hint') }}</small></span></div>
      <div class="tf-row tf-row2"><span class="tf-t"><b>{{ t('cmd.for.me') }}</b><small><code>~/.trinity/commands/</code> · <code>~/.trinity/commands.json</code> · {{ t('cmd.for.me.hint') }}</small></span></div>
    </div>
  </div>`,
  directives: { focus: { mounted: el => el.focus() } },
};
