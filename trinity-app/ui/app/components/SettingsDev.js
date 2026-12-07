import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, loadTools, waitTone } from '../core/tools.js';
import PageHead from './PageHead.js';
import ConfirmRow from './ConfirmRow.js';
import ChangePanel from './ChangePanel.js';
import { useUnsaved } from '../core/leave.js';

/**
 * Einstellungen › Entwicklermodus (engine/lib/tools.js): the switch for real consoles on this PC, and the
 * Werkzeuge that sit under the chats — the team's (committed, in the brain) and one's own (~/.trinity).
 * New ones start from the program's templates (setup/tools/templates.json); nothing is fixed in code.
 * Design standard: switches on the right with their badge (all only for this person), the area as „Nur für dich /
 * Projekt“, removing asks in the row, the editor is a sub-page („‹ Entwicklermodus“ above the name).
 */
const KINDS = ['shell', 'editor', 'web', 'extern', 'board'];

// arguments as one line: spaces separate, quotes keep a part together
function splitArgs(s) {
  const out = []; let cur = '', q = '', any = false;
  for (const ch of String(s || '')) {
    if (q) { if (ch === q) q = ''; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (cur || any) out.push(cur);
  return out;
}
const joinArgs = a => (a || []).map(x => (/\s/.test(x) || x === '' ? '"' + x + '"' : x)).join(' ');

export default {
  components: { PageHead, ConfirmRow, ChangePanel },
  setup() {
    const st = reactive({ keyWait: false, page: 'hub', cur: null, was: '', wasScope: '', scope: 'me', args: '', msg: '', bad: false, saving: false, sure: '', picking: false, fileEdit: null, orig: '' });
    const snap = () => JSON.stringify([st.cur, st.args, st.scope]);
    const dirty = computed(() => st.page === 'edit' && !!st.cur && snap() !== st.orig);
    useUnsaved(() => dirty.value);
    onMounted(() => loadTools());

    function show(r, okKey) {
      st.bad = !r || !r.ok;
      st.msg = st.bad ? t('tl.err.' + ((r && r.error) || 'other')) : t(okKey, { name: (r.tool || {}).name || '' });
      if (r && r.ok) loadTools();
    }
    // Trinity may run commands (with Enter) — the person's own switch, like the developer mode
    async function setFree(on) {
      const r = await api.toolPost('flag', { flag: 'aiFree', on }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { tools.aiFree = on; st.msg = t(on ? 'fr.on.done' : 'fr.off.done'); st.bad = false; } else { st.msg = t('tl.err.other'); st.bad = true; }
    }
    async function setRun(on) {
      const r = await api.toolPost('flag', { flag: 'aiRun', on }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { tools.aiRun = on; st.msg = t(on ? 'tl.run.on.done' : 'tl.run.off.done'); st.bad = false; } else { st.msg = t('tl.err.other'); st.bad = true; }
    }
    // Konsolen-Board: the tone when a console waits, and a system message when Trinity is not in front
    async function setSound(v) {
      const r = await api.toolPost('flag', { flag: 'waitSound', value: v }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { tools.waitSound = v; if (v !== 'aus') waitTone(); } else { st.msg = t('tl.err.other'); st.bad = true; }
    }
    const hear = () => waitTone();
    async function setNote(on) {
      // the browser asks the person once; without their yes there is no system message
      if (on && 'Notification' in window && Notification.permission !== 'granted') {
        const p = await Notification.requestPermission().catch(() => 'denied');
        if (p !== 'granted') { st.msg = t('tb.wait.note.denied'); st.bad = true; return; }
      }
      if (on && !('Notification' in window)) { st.msg = t('tb.wait.note.none'); st.bad = true; return; }
      const r = await api.toolPost('flag', { flag: 'waitNote', on }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { tools.waitNote = on; st.msg = t(on ? 'tb.wait.note.on' : 'tb.wait.note.off'); st.bad = false; } else { st.msg = t('tl.err.other'); st.bad = true; }
    }
    // Sprechen in Konsolen (ToolTerm.js): on, the key, send or only insert; „Eigene …“ takes the next key pressed
    async function setTalk(part) {
      const r = await api.toolPost('flag', { flag: 'talk', value: JSON.stringify(part) }, tools.key).catch(() => ({ ok: false }));
      if (r.ok) { tools.talk = r.talk; st.msg = ''; st.bad = false; } else { st.msg = t(r.error === 'value' ? 'ksp.set.key.bad' : 'tl.err.other'); st.bad = true; }
    }
    function catchKey() {
      st.keyWait = true;
      const on = e => {
        e.preventDefault(); e.stopPropagation();
        removeEventListener('keydown', on, true); st.keyWait = false;
        if (e.key !== 'Escape') setTalk({ key: e.key.length === 1 ? e.key.toUpperCase() : e.key });
      };
      addEventListener('keydown', on, true);
    }
    async function setDev(on) {
      try { show(await api.toolsDev(on), on ? 'tl.dev.on.done' : 'tl.dev.off.done'); } catch { show(null); }
    }

    function openNew(tpl) {
      const x = tpl ? { ...tpl } : { kind: 'shell', name: '', cmd: '', dir: '{project}' };
      delete x.id;
      st.cur = { kind: x.kind, name: x.name || '', cmd: x.cmd || '', url: x.url || '', dir: x.dir || '{project}' };
      st.args = joinArgs(x.args); st.was = ''; st.wasScope = ''; st.scope = 'me'; st.page = 'edit'; st.picking = false; st.msg = ''; st.sure = '';
      st.orig = snap();
    }
    function openEdit(x) {
      st.cur = { id: x.id, kind: x.kind, name: x.name, cmd: x.cmd || '', url: x.url || '', dir: x.dir || '{project}' };
      st.args = joinArgs(x.args); st.was = x.id; st.wasScope = x.scope; st.scope = x.scope === 'team' ? 'team' : 'me'; st.page = 'edit'; st.msg = ''; st.sure = '';
      st.orig = snap();
    }
    const goBack = () => { st.page = 'hub'; st.cur = null; };
    const canSave = computed(() => st.cur && st.cur.name.trim() &&
      (st.cur.kind === 'web' ? /^https?:\/\//i.test(st.cur.url.trim()) : st.cur.kind === 'editor' || st.cur.kind === 'board' || st.cur.cmd.trim()));
    async function save() {
      if (!canSave.value || st.saving) return;
      st.saving = true;
      const tool = { ...st.cur, args: splitArgs(st.args) };
      // a default the person changes becomes theirs; moving between team and me removes the old one
      const was = st.wasScope === st.scope ? st.was : '';
      try {
        const r = await api.toolSave(tool, st.scope, was);
        if (r.ok && st.was && st.wasScope && st.wasScope !== 'default' && st.wasScope !== st.scope) await api.toolRemove(st.was, st.wasScope);
        show(r, 'tl.saved');
        if (r.ok) { st.orig = snap(); goBack(); }
      } catch { show(null); }
      st.saving = false;
    }
    // a default is only hidden (it comes back with „Wieder zeigen“): no question; anything else asks first (ConfirmRow)
    async function remove(x) {
      st.sure = '';
      try { show(await api.toolRemove(x.id, x.scope), 'tl.removed'); } catch { show(null); }
      if (st.page === 'edit') { st.orig = snap(); goBack(); }
    }
    const scopeWord = s => t(s === 'team' ? 'settings.who.project' : 'settings.who.me');
    // „Projekt“ writes the team's file and commits: the panel shows it (design standard, ea-werkzeug)
    const teamFiles = computed(() => [{ path: tools.files.team || '', kind: tools.list.some(x => x.scope === 'team') ? 'mod' : 'add' }]);
    async function unhide() { try { show(await api.toolsUnhide(), 'tl.unhidden'); } catch { show(null); } }
    async function saveFile() {
      try { const r = await api.toolsFile(st.fileEdit.trim()); show(r, 'tl.file.done'); if (r.ok) st.fileEdit = null; } catch { show(null); }
    }
    const what = x => x.kind === 'web' ? x.url : x.kind === 'editor' ? x.dir : x.kind === 'board' ? t('tl.kind.board.what') : [x.cmd, joinArgs(x.args)].filter(Boolean).join(' ');
    return { t, tools, st, KINDS, dirty, teamFiles, scopeWord, setDev, setRun, setFree, setSound, hear, setNote, setTalk, catchKey, openNew, openEdit, goBack, canSave, save, remove, unhide, saveFile, what };
  },
  template: `
  <template v-if="st.page === 'hub'">
    <p class="p ea-lead">{{ t('tl.set.intro') }}</p>
    <div class="locks">
      <h4>{{ t('tl.dev') }}<span>{{ t('ea.dev.box.hint') }}</span></h4>
      <div class="srow">
        <b>{{ t('tl.dev.label') }}<span class="who">{{ t('settings.who.me') }}</span></b>
        <small>{{ t('tl.dev.text') }}</small>
        <button class="sw" type="button" role="switch" :aria-checked="String(!!tools.dev)" :aria-label="t('tl.dev.label')" @click="setDev(!tools.dev)"></button>
      </div>
      <template v-if="tools.dev">
        <div class="srow">
          <b>{{ t('tl.run.label') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('tl.run.text') }}</small>
          <button class="sw" type="button" role="switch" :aria-checked="String(!!tools.aiRun)" :aria-label="t('tl.run.label')" @click="setRun(!tools.aiRun)"></button>
        </div>
        <div class="srow">
          <b><span class="kb-st s-wait kb-setdot" aria-hidden="true"></span> {{ t('tb.wait.sound') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('tb.wait.sound.text') }}</small>
          <span class="ea-ctl kb-soundpick">
            <select class="inp" :value="tools.waitSound" :aria-label="t('tb.wait.sound')" @change="setSound($event.target.value)">
              <option v-for="s in ['holz', 'glocke', 'schale', 'auf', 'aus']" :key="s" :value="s">{{ t('fk.sound.' + s) }}</option>
            </select>
            <button v-if="tools.waitSound !== 'aus'" class="link" type="button" @click="hear">{{ t('fk.tone.hear') }}</button>
          </span>
        </div>
        <div class="srow">
          <b>{{ t('tb.wait.note') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('tb.wait.note.text') }}</small>
          <button class="sw" type="button" role="switch" :aria-checked="String(!!tools.waitNote)" :aria-label="t('tb.wait.note')" @click="setNote(!tools.waitNote)"></button>
        </div>
        <div class="srow">
          <b>{{ t('ksp.set.label') }}<span class="who">{{ t('settings.who.me') }}</span></b>
          <small>{{ t('ksp.set.text', { key: tools.talk.key }) }}</small>
          <button class="sw" type="button" role="switch" :aria-checked="String(!!tools.talk.on)" :aria-label="t('ksp.set.label')" @click="setTalk({ on: !tools.talk.on })"></button>
        </div>
        <template v-if="tools.talk.on">
          <div class="srow ea-sub-row">
            <b>{{ t('ksp.set.key') }}</b>
            <small>{{ t('ksp.set.key.text') }}</small>
            <span class="seg" role="radiogroup" :aria-label="t('ksp.set.key')">
              <button v-for="k in ['Tab', 'F2']" :key="k" type="button" role="radio" :aria-checked="String(tools.talk.key === k)" @click="setTalk({ key: k })">{{ k }}</button>
              <button type="button" role="radio" :aria-checked="String(!['Tab', 'F2'].includes(tools.talk.key))" @click="catchKey">{{ st.keyWait ? t('ksp.set.key.press') : (['Tab', 'F2'].includes(tools.talk.key) ? t('ksp.set.key.own') : tools.talk.key) }}</button>
            </span>
          </div>
          <div class="srow ea-sub-row">
            <b>{{ t('ksp.set.after') }}</b>
            <small>{{ t('ksp.set.after.text') }}</small>
            <span class="seg" role="radiogroup" :aria-label="t('ksp.set.after')">
              <button v-for="v in ['send', 'insert']" :key="v" type="button" role="radio" :aria-checked="String(tools.talk.send === v)" @click="setTalk({ send: v })">{{ t('ksp.set.after.' + v) }}</button>
            </span>
          </div>
        </template>
      </template>
      <div class="srow">
        <b>{{ t('fr.label') }}<span class="who">{{ t('settings.who.me') }}</span></b>
        <small>{{ t('fr.text') }}</small>
        <button class="sw" type="button" role="switch" :aria-checked="String(!!tools.aiFree)" :aria-label="t('fr.label')" @click="setFree(!tools.aiFree)"></button>
      </div>
      <div v-if="tools.dev && !tools.pty" class="ea-msg"><p class="err" role="alert"><b>{{ t('ea.dev.nopty') }}</b> <span>{{ t('ea.dev.nopty.do') }} <code>npm install</code></span></p></div>
      <div v-if="st.msg" class="ea-msg"><p v-if="st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p><p v-else class="note" role="status">{{ st.msg }}</p></div>
    </div>

    <div class="locks">
      <h4>{{ t('tl.list') }}<span>{{ t('tl.list.hint') }}</span></h4>
      <div v-if="!tools.dev && tools.list.some(x => x.locked)" class="ea-msg"><p class="mig">{{ t('tl.list.locked', { names: tools.list.filter(x => x.locked && !x.remote).map(x => x.name).join(', ') }) }} <button class="link accent" type="button" @click="setDev(true)">{{ t('tl.pick.devon') }}</button></p></div>
      <template v-for="x in tools.list" :key="x.id">
        <div class="tf-row">
          <span class="tl-ic" aria-hidden="true">{{ t('tl.ic.' + x.kind) }}</span>
          <span class="tf-t"><b>{{ x.name }} <span class="ag-tag">{{ t('tl.kind.' + x.kind) }}</span> <span v-if="x.locked" class="ag-tag warn">{{ t('tl.locked') }}</span><span v-else-if="x.scope === 'default'" class="ag-tag">{{ t('tl.scope.default') }}</span><span v-else class="who">{{ scopeWord(x.scope) }}</span></b><small><code>{{ what(x) }}</code></small></span>
          <span class="sai-acts">
            <button class="link" type="button" @click="openEdit(x)">{{ t('tf.edit') }} ›</button>
            <button v-if="x.scope === 'default'" class="link" type="button" @click="remove(x)">{{ t('tl.hide') }}</button>
            <button v-else class="link" type="button" :aria-expanded="String(st.sure === x.id)" @click="st.sure = x.id">{{ t('tl.remove') }}</button>
          </span>
        </div>
        <ConfirmRow v-if="st.sure === x.id" :question="t('ea.dev.remove.ask', { name: x.name })" @yes="remove(x)" @no="st.sure = ''" />
      </template>
      <p class="hintline hk-pad">{{ t('tl.defaults') }}<template v-if="tools.hidden.length"> · {{ t('tl.hidden', { names: tools.hidden.map(h => h.name).join(', ') }) }} <button class="link" type="button" @click="unhide">{{ t('tl.unhide') }}</button></template></p>
      <div class="q-row">
        <div class="row"><button class="btn primary" type="button" :aria-expanded="String(st.picking)" @click="st.picking = !st.picking">+ {{ t('tl.add') }}</button></div>
        <div v-if="st.picking" class="row sai-tpls">
          <button v-for="x in tools.templates" :key="x.kind + x.name" class="btn" type="button" @click="openNew(x)">{{ x.name }} · {{ t('tl.kind.' + x.kind) }}</button>
          <button class="btn" type="button" @click="openNew(null)">{{ t('tl.tpl.empty') }}</button>
        </div>
      </div>
    </div>

    <div class="locks">
      <h4>{{ t('tl.where') }}<span>{{ t('ea.dev.where.hint') }}</span></h4>
      <div class="srow">
        <b>{{ t('settings.who.project') }} <code>{{ tools.files.team }}</code></b><small></small>
        <span class="ea-ctl"><button v-if="st.fileEdit === null" class="link" type="button" @click="st.fileEdit = tools.files.team">{{ t('shk.path.change') }}</button></span>
      </div>
      <div v-if="st.fileEdit !== null" class="q-row">
        <label class="q-l" for="tl-file">{{ t('ea.path.new') }}</label><input id="tl-file" v-model="st.fileEdit" class="inp mono" spellcheck="false">
        <div class="row"><button class="btn primary" type="button" :disabled="!st.fileEdit.trim()" @click="saveFile">{{ t('shk.path.save') }}</button><button class="btn" type="button" @click="st.fileEdit = null">{{ t('ds.cancel') }}</button></div>
      </div>
      <div class="srow">
        <b>{{ t('settings.who.me') }} <code>{{ tools.files.me }}</code></b><small></small>
      </div>
    </div>
  </template>

  <div v-if="st.page === 'edit' && st.cur" class="ea-sub">
    <PageHead :title="st.was ? st.cur.name : t('tl.add')" :back="t('tl.dev')" @back="goBack">
      <p v-if="st.was" class="p">{{ t('tl.kind.' + st.cur.kind) }} · <code>{{ what({ ...st.cur, args: [] }) }}</code></p>
    </PageHead>
    <div :class="st.scope === 'team' ? 'ep-ed' : 'ep-stack'">
    <div class="ep-stack">
    <div class="locks">
      <h4>{{ t('ea.dev.tool') }}</h4>
      <div class="q-row"><span class="q-l">{{ t('tl.f.kind') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('tl.f.kind')"><button v-for="k in KINDS" :key="k" type="button" role="radio" :aria-checked="String(st.cur.kind === k)" @click="st.cur.kind = k">{{ t('tl.kind.' + k) }}</button></span>
        <small class="hintline">{{ t('tl.kind.' + st.cur.kind + '.hint') }}</small></div>
      <div class="q-row"><label class="q-l" for="tl-name">{{ t('cv.f.name') }}</label><input id="tl-name" v-model="st.cur.name" class="inp" autocomplete="off"></div>
      <template v-if="st.cur.kind === 'shell' || st.cur.kind === 'extern'">
        <div class="q-row"><label class="q-l" for="tl-cmd">{{ t('tl.f.cmd') }}</label><input id="tl-cmd" v-model="st.cur.cmd" class="inp mono" spellcheck="false" placeholder="pwsh">
          <small class="hintline">{{ t('tl.f.cmd.hint') }}</small></div>
        <div class="q-row"><label class="q-l" for="tl-args">{{ t('tl.f.args') }}</label><input id="tl-args" v-model="st.args" class="inp mono" spellcheck="false" placeholder="-NoLogo">
          <small class="hintline">{{ t('tl.f.args.hint') }}</small></div>
      </template>
      <div v-if="st.cur.kind === 'web'" class="q-row"><label class="q-l" for="tl-url">{{ t('tl.f.url') }}</label><input id="tl-url" v-model="st.cur.url" class="inp mono" spellcheck="false" placeholder="http://127.0.0.1:8080">
        <small class="hintline">{{ t('tl.f.url.hint') }}</small></div>
      <div v-else-if="st.cur.kind !== 'board'" class="q-row"><label class="q-l" for="tl-dir">{{ t('tl.f.dir') }}</label><input id="tl-dir" v-model="st.cur.dir" class="inp mono" spellcheck="false" placeholder="{project}">
        <small class="hintline">{{ t('tl.f.dir.hint') }}</small></div>
      <div class="q-row"><span class="q-l">{{ t('tl.f.for') }}</span>
        <span class="seg" role="radiogroup" :aria-label="t('tl.f.for')"><button v-for="s in ['me', 'team']" :key="s" type="button" role="radio" :aria-checked="String(st.scope === s)" @click="st.scope = s">{{ scopeWord(s) }}</button></span>
        <small class="hintline">{{ t('tl.f.for.' + st.scope) }}</small></div>
      <div v-if="(st.cur.kind === 'shell' || st.cur.kind === 'board') && !tools.dev" class="ea-msg"><p class="mig">{{ t('tl.f.needsDev') }}</p></div>
    </div>
    <div class="row">
      <template v-if="st.scope !== 'team'">
        <button class="btn primary" type="button" :disabled="!canSave || st.saving" @click="save">{{ t('tl.save') }}</button>
        <button class="btn" type="button" @click="goBack">{{ t('ds.cancel') }}</button>
      </template>
      <button v-if="st.was && st.wasScope === 'default'" class="link" type="button" @click="remove({ id: st.was, scope: st.wasScope })">{{ t('tl.hide') }}</button>
      <button v-else-if="st.was && st.sure !== st.was" class="link" type="button" @click="st.sure = st.was">{{ t('tl.remove') }}</button>
    </div>
    <ConfirmRow v-if="st.was && st.sure === st.was" :question="t('ea.dev.remove.ask', { name: st.cur.name })" @yes="remove({ id: st.was, scope: st.wasScope })" @no="st.sure = ''" />
    <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
    </div>
    <ChangePanel v-if="st.scope === 'team'" :files="teamFiles" :errors="canSave ? [] : [t('ea.dev.tool.need')]" :input="st.cur" :dirty="dirty || !st.was" :saving="st.saving" @save="save" @cancel="goBack" />
    </div>
  </div>`,
};
