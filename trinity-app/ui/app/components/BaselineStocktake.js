import { reactive, computed, onMounted, watch } from 'vue';
import { t, tw, I18n } from '../core/i18n.js';
import { api } from '../core/api.js';
import { onLive } from '../core/live.js';
import { app, show } from '../core/store.js';
import { chat, loadChat, newChat, send, setMini } from '../core/chat.js';

/**
 * The Bestandsaufnahme inside the Baseline (lib/stocktake.js; design entwicklung/design/bestandsaufnahme.html):
 * the groups a full project adds — Unterschiede zwischen deinen Dateien (like a diff: path:line, the line, „… gilt“,
 * below what the AI changes then), Leere Teile der Workbench (kind fill: a part of Trinity still empty while the project
 * has what fills it), Doku, Regeln, fremde KI-Teile, Ablesbar, Info. Each finding: who does it, how big, a tick.
 * Startklar-Helfer (design startklar-helfer.html): a finding a helper does names it (Doku-Schreiber, Konventionen-Leser,
 * Import); own skills, agents and rule files get „Prüfen“ — the check of lib/puzzle-import.js opens under the row,
 * „Übernehmen“ per puzzle (a rule file as a draft), „Umstellen“ where the brain has it already.
 *
 *   <BaselineStocktake />                         Übersicht › Baseline: every click is saved (tasks in the flow „Einzug“, committed)
 *   <BaselineStocktake setup :take :picks />      the setup slide „Baseline“: read only, the ticks and picks go into the setup run
 */

export default {
  props: { setup: { type: Boolean, default: false }, take: { type: Object, default: null }, picks: { type: Object, default: null } },
  setup(props) {
    const st = reactive({ loading: true, error: '', data: null, busy: '', msg: '', bad: false, tick: {}, show: {}, chk: {} });
    const say = (m, bad = false) => { st.msg = m; st.bad = bad; };
    const tick = computed(() => props.take || st.tick);

    async function load() {
      try {
        const r = props.setup ? await api.setupBestand(I18n.state.lang) : await api.bestand(I18n.state.lang);
        if (r.ok === false) { st.error = r.error || ''; return; }
        st.data = r; st.error = '';
        // ticked by default: everything that can become a task and has none yet, TODO/FIXME only on a click
        for (const f of r.items) if (f.task && !f.taskId && f.way !== 'leave' && f.kind !== 'diff' && tick.value[f.id] === undefined) tick.value[f.id] = true;
        if (props.picks) for (const f of r.items) if (f.kind === 'diff' && props.picks[f.data.topic] === undefined) props.picks[f.data.topic] = f.data.propose;
      } catch (e) { st.error = e.message; } finally { st.loading = false; }
    }
    onMounted(load);
    onLive(() => { if (!st.busy && !props.setup) load(); });
    watch(() => I18n.state.lang, load);

    const groups = computed(() => (st.data ? st.data.groups : []));
    const ticked = computed(() => (st.data ? st.data.items.filter(f => f.task && !f.taskId && f.way !== 'leave' && f.kind !== 'diff' && tick.value[f.id]) : []));
    const j = a => (a || []).join(', ');
    // the words of a „fill“ finding: the same as lib/stocktake.js fillVars()
    const fv = d => ({ n: d.n || (d.fields || d.files || d.paths || []).length, fields: j(d.fields), path: d.path || '', files: j(d.files), dirs: j(d.dirs), paths: j(d.paths), kern: j(d.kern), cmd: d.cmd || '', memory: d.memory || '' });

    /** The title of a finding in the app language (the same keys the report uses in the work language). */
    function title(f) {
      const d = f.data || {};
      switch (f.kind) {
        case 'diff': return t('bs.q.' + d.topic);
        case 'doc': return t('bs.t.doc', { path: d.path });
        case 'gap': return t('bs.t.gap', { name: d.name });
        case 'rules': return t('bs.t.rules', { files: j(d.files) });
        case 'normalize': return t('bs.t.normalize', { n: d.files.length });
        case 'instr': return t('bs.t.instr', { files: j(d.files) });
        case 'agent': return t('bs.t.agent', { name: d.name });
        case 'skills': return t('bs.t.skills', { n: d.names.length, names: j(d.names) });
        case 'switch': return t('bs.t.switch', { n: d.n });
        case 'move': return t('bs.t.move', { to: d.to, paths: j(d.paths), n: d.n });
        case 'cursor': return t('bs.t.cursor', { files: j(d.files) });
        case 'commands': return t('bs.t.commands', { n: d.files.length });
        case 'hooks': return t('bs.t.hooks', { n: d.n });
        case 'mcp': return t('bs.t.mcp', { names: j(d.names) });
        case 'modules': return t('bs.t.modules', { n: d.dirs.length, dirs: j(d.dirs) });
        case 'todo': return t('bs.t.todo', { n: d.n });
        case 'info': return t('bs.t.info', { files: d.files, todo: d.todo, people: d.people });
        case 'fill': return t('bs.t.fill.' + d.part, fv(d));
        default: return f.title || f.id;
      }
    }
    /** The line below the title: what happens with it. */
    function sub(f) {
      const d = f.data || {};
      switch (f.kind) {
        case 'doc': return t('bs.s.doc');
        case 'gap': return t('bs.s.gap.' + d.status, { path: d.path });
        case 'rules': return t(f.helper ? 'bs.s.rules.cr' : 'bs.s.rules');
        case 'normalize': return t('bs.s.normalize', { rules: d.rules.map(r => t('pr.r.' + r)).join(', ') });
        case 'instr': return t('bs.s.instr');
        case 'agent': return d.role ? t('bs.s.agent', { role: t('bs.role.' + d.role) }) : t('bs.s.agent.any');
        case 'skills': return t(f.helper ? 'bs.s.skills.im' : 'bs.s.skills');
        case 'move': return t('bs.s.move', { to: d.to });
        case 'switch': return t('bs.s.switch', { names: Object.values(d.names || {}).map(a => a.join(', ')).join(' · ') });
        case 'cursor': case 'commands': return t('bs.s.transfer');
        case 'hooks': case 'mcp': return t('bs.s.stay');
        case 'modules': return t('bs.s.modules');
        case 'todo': return t('bs.s.todo', { dirs: d.by.map(x => `${x.dir} (${x.n})`).join(', ') });
        case 'info': return [d.untested.length ? t('bs.s.untested', { dirs: j(d.untested) }) : '', d.active.length ? t('bs.s.active', { dirs: j(d.active) }) : ''].filter(Boolean).join(' · ');
        case 'fill': return t('bs.s.fill.' + d.part + (d.via ? '.via' : d.sub ? '.' + d.sub : d.status === 'missing' ? '.missing' : ''), fv(d));
        default: return f.job ? f.job.split('\n')[0] : '';
      }
    }
    const pickOf = f => (props.picks ? props.picks[f.data.topic] : f.pick) || '';
    const shown = f => pickOf(f) || f.data.propose;
    const changes = f => f.data.after[shown(f)] || [];
    const lineNo = x => (x.lines && x.lines.length > 1 ? x.lines[0] + '–' + x.lines[x.lines.length - 1] : x.line);

    // a click shows what the AI changes then; the setup keeps it for the run, the page saves it with „Festlegen“
    function choose(f, s) { if (props.picks) props.picks[f.data.topic] = s; else if (!f.pick) st.show[f.id] = s; }
    const decide = f => act('pick', { topic: f.data.topic, say: preview(f) }, r => t('bs.m.pick', { task: r.done.task || '' }));
    const preview = f => (props.picks ? shown(f) : f.pick || st.show[f.id] || f.data.propose);
    const previewChanges = f => f.data.after[preview(f)] || [];

    async function act(what, more, ok) {
      st.busy = what;
      try {
        const r = await api.bestandDo(what, { lang: I18n.state.lang, ...more });
        if (r.ok === false) return say(r.error, true);
        st.data = r; say(ok ? ok(r) : t('bs.m.saved'));
      } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    const runNow = () => act('run', {}, () => t('bs.m.ran'));
    const makeTasks = () => act('tasks', { ids: ticked.value.map(f => f.id) }, r => t('bs.m.tasks', { n: (r.done.made || []).length }));
    const setWay = (f, w) => act('way', { id: f.id, way: w });

    /** „Mit KI tiefer“: the AI reads the prose and adds findings through trinity_baseline (do: find); nothing changes. */
    const deep = () => tw('bs.p.deep');
    async function toChat() {
      try { if (!chat.ready) await loadChat(); } catch { /* no AI page */ }
      if (!chat.cur.conn || chat.busy) return copy(deep());
      newChat(); setMini(true); send(deep()); say(t('bl.sent'));
    }
    async function copy(text) { try { await navigator.clipboard.writeText(text); say(t('bl.copied')); } catch { say(t('copy.fail'), true); } }
    const openTasks = () => { app.homeTab = 'tasks'; show('home'); };
    const taskLabel = f => t('bs.ts.' + (f.taskState || 'open'), { id: f.taskId });

    /** „Prüfen“: the check of the finding's skills, agents or rule files (reads only); again closes it. */
    async function check(f, again = false) {
      if (st.chk[f.id] && !again) { delete st.chk[f.id]; return; }
      st.chk[f.id] = { loading: true, items: [], error: '' };
      try { const r = await api.importCheck(f.data.keys || f.data.names || []); st.chk[f.id] = { loading: false, items: r.items || [], error: r.ok === false ? r.error : '' }; }
      catch (e) { st.chk[f.id] = { loading: false, items: [], error: e.message }; }
    }
    /**
     * „Übernehmen“: one puzzle into the brain (committed; the original stays in git) — a rule file as a draft beside its
     * original; „Umstellen“ when the brain has it already: the original gives way to Trinity's pointer.
     */
    async function take(f, x) {
      st.busy = 'take:' + x.key;
      try {
        const r = await api.importTake(x.key || x.name);
        if (r.ok === false) return say(r.error, true);
        say(t(r.mode === 'switch' ? 'bs.im.switched' : r.draft ? 'bs.im.draft' : 'bs.im.took', { name: x.name, path: r.path }));
        await check(f, true); await load();
      } catch (e) { say(e.message, true); } finally { st.busy = ''; }
    }
    const mark = ok => (ok === 'y' ? '✓' : ok === 'stop' ? '✗' : '–');
    const cls = ok => (ok === 'y' ? 'y' : ok === 'w' ? 'w' : 'n');

    return { st, t, check, take, mark, cls, groups, ticked, tick, title, sub, shown, changes, lineNo, choose, decide, preview, previewChanges, pickOf, runNow, makeTasks, setWay, toChat, copy, deep, openTasks, taskLabel };
  },
  template: `
  <div class="ba">
    <p v-if="st.loading" class="tf-empty framed" role="status">{{ t('bl.loading') }}</p>
    <p v-else-if="st.error" class="err" role="alert"><b>{{ st.error }}</b></p>
    <p v-else-if="!st.data" class="tf-empty framed">{{ t('bl.none') }}</p>
    <template v-else>
      <div v-if="!setup" class="bl-card ba-head ue-bahead">
        <div class="ba-big"><b>{{ st.data.pct }}<small>%</small></b><span>{{ t('bs.after', { after: st.data.after }) }}</span></div>
        <div class="ba-headt">
          <span v-if="st.data.never" class="hintline">{{ t('bs.never') }}</span>
          <span v-else class="hintline">{{ t('bs.last', { at: new Date(st.data.at).toLocaleDateString(), file: 'trinity-memory/project/baseline.md' }) }}</span>
          <span class="hintline">{{ t('bs.count', { n: st.data.counts.tasks, ai: st.data.counts.ai, review: st.data.counts.review, you: st.data.counts.you }) }}</span>
        </div>
        <p v-if="st.msg && st.bad" class="err ue-bamsg" role="alert"><b>{{ st.msg }}</b></p>
        <span v-else-if="st.msg" class="hintline ue-bamsg" role="status">{{ st.msg }}</span>
        <!-- the buttons at the bottom of the card, nothing beside the text (design standard H); the main one far right -->
        <div class="ba-acts ue-baacts">
          <button v-if="st.data.flow" class="link" type="button" @click="openTasks">{{ t('bs.flowLink') }}</button>
          <span class="ue-sp"></span>
          <button class="btn" type="button" :disabled="!!st.busy" @click="runNow">{{ t('bs.run') }}</button>
          <button class="btn" type="button" @click="toChat">{{ t('bs.deep') }}</button>
          <button v-if="ticked.length" class="btn primary" type="button" :disabled="!!st.busy" @click="makeTasks">{{ t('bs.make', { n: ticked.length }) }}</button>
        </div>
      </div>

      <div v-for="g in groups" :key="g.group" class="locks ba-grp">
        <h4>{{ t('bs.g.' + g.group) }} <span>{{ t('bs.gs.' + g.group) }}</span></h4>
        <template v-for="f in g.items" :key="f.id">
          <!-- a difference: the places side by side like a diff, „… gilt“ picks, below what the AI changes then -->
          <div v-if="f.kind === 'diff'" class="ba-df">
            <div class="ba-df-h"><b>{{ title(f) }}<span v-if="f.isNew" class="ba-new">{{ t('bs.new') }}</span></b><small>{{ t('bs.df.sub', { n: f.data.files.length }) }}</small></div>
            <div class="ba-files">
              <div v-for="x in f.data.files" :key="x.path + x.line" class="ba-file" :class="{ on: x.say === preview(f) }">
                <span class="p"><code>{{ x.path }}:{{ lineNo(x) }}</code><small v-if="x.run" class="ba-run">{{ t('bs.run.' + x.run) }}</small></span>
                <div class="ba-code"><div v-for="(l, k) in x.text.split('\\n')" :key="k">{{ l }}</div></div>
                <button type="button" :aria-pressed="String(x.say === preview(f))" :disabled="!setup && !!f.pick" @click="choose(f, x.say)">{{ x.say === preview(f) ? '✓ ' : '' }}{{ t('bs.df.holds', { label: f.data.labels[x.say] }) }}</button>
              </div>
            </div>
            <div class="ba-after">
              <p v-if="f.pick && !setup">{{ t('bs.df.picked', { label: f.data.labels[f.pick] }) }} · {{ f.taskId ? taskLabel(f) : '' }}</p>
              <p v-else>{{ t(previewChanges(f).length === 1 ? 'bs.df.after1' : 'bs.df.after', { label: f.data.labels[preview(f)], n: previewChanges(f).length }) }}<template v-if="preview(f) === f.data.propose"> · {{ t('bs.df.propose') }}</template></p>
              <div class="ba-dl">
                <template v-for="c in previewChanges(f)" :key="c.path + c.line">
                  <div class="f">{{ c.path }}<span v-if="c.prose"> · {{ t('bs.df.prose') }}</span></div>
                  <div v-for="(l, k) in c.del.split('\\n')" :key="'d' + k" class="l del"><i>-</i><i>{{ c.line + k }}</i><span>{{ l }}</span></div>
                  <div v-for="(l, k) in c.add.split('\\n')" :key="'a' + k" class="l add"><i>+</i><i>{{ c.line + k }}</i><span>{{ l }}</span></div>
                </template>
              </div>
            </div>
            <div v-if="!setup && !f.pick" class="ba-acts"><button class="btn primary" type="button" :disabled="!!st.busy" @click="decide(f)">{{ t('bs.df.set', { label: f.data.labels[preview(f)] }) }}</button><span class="hintline">{{ t('bs.df.setHint') }}</span></div>
          </div>

          <!-- any other finding: what, what happens, who and how big, the tick -->
          <div v-else class="ba-row" :class="{ off: f.way === 'leave' }">
            <span class="t"><b>{{ title(f) }}<span v-if="f.isNew" class="ba-new">{{ t('bs.new') }}</span><span v-if="f.by === 'ai'" class="ba-new">{{ t('bs.byAi') }}</span></b><small>{{ sub(f) }}</small></span>
            <span class="ba-r">
              <template v-if="f.group === 'info' && f.kind === 'info'"></template>
              <template v-else-if="f.who === 'now'"><span class="ba-now">{{ t(setup ? 'bs.now.setup' : f.way === 'refer' && f.kind === 'doc' ? 'bs.now.do' : 'bs.now') }}</span>
                <button v-if="!setup && f.kind === 'doc'" class="btn" type="button" :disabled="!!st.busy" @click="setWay(f, 'refer')">{{ t('bs.refer') }}</button></template>
              <template v-else>
                <button v-if="f.helper === 'import'" class="btn" type="button" :aria-expanded="String(!!st.chk[f.id])" @click="check(f)">{{ t('bs.im.check') }}</button>
                <span v-if="f.helper" class="ba-who">{{ t('bs.helper.' + f.helper) }}</span><span v-else-if="f.who" class="ba-who">{{ t('bs.who.' + f.who) }}</span><span v-if="f.size" class="ba-sz">{{ f.size }}</span>
                <span v-if="f.taskId" class="ba-task">{{ taskLabel(f) }}</span>
                <button v-else-if="f.task && f.way !== 'leave'" class="cb ba-cb" type="button" role="checkbox" :aria-checked="String(!!tick[f.id])" :aria-label="t('bs.asTask')" :title="t('bs.asTask')" @click="tick[f.id] = !tick[f.id]"></button>
                <button v-if="!setup && !f.taskId && f.kind === 'todo'" class="btn" type="button" :disabled="!!st.busy" @click="tick[f.id] = true; makeTasks()">{{ t('bs.asTasks') }}</button>
                <button v-if="!setup && !f.taskId" class="link" type="button" :disabled="!!st.busy" @click="setWay(f, f.way === 'leave' ? '' : 'leave')">{{ t(f.way === 'leave' ? 'bs.unleave' : 'bs.leave') }}</button>
              </template>
            </span>
          </div>
          <!-- the skill check under its row: per skill the result, the checks and what lies where afterwards -->
          <div v-if="f.kind !== 'diff' && st.chk[f.id]" class="ba-chk-box">
            <span class="bl-lab">{{ t('bs.im.h') }}</span>
            <span v-if="st.chk[f.id].loading" class="hintline">{{ t('bl.loading') }}</span>
            <p v-else-if="st.chk[f.id].error" class="err" role="alert"><b>{{ st.chk[f.id].error }}</b></p>
            <span v-else-if="!st.chk[f.id].items.length" class="hintline">{{ t('bs.im.none') }}</span>
            <div v-for="x in st.chk[f.id].items" :key="x.key || x.name" class="ba-sk">
              <div class="ba-sk-h"><b>{{ x.name }}<small v-if="x.target !== x.name"> → {{ x.target }}</small><small v-if="x.kind"> · {{ t('pr.k.' + x.kind) }}</small></b><span class="ba-res" :class="x.result">{{ t('im.res.' + x.result) }}</span></div>
              <div class="bl-checks"><div v-for="c in x.checks" :key="c.key"><span :class="cls(c.ok)">{{ mark(c.ok) }}</span><span>{{ t('im.c.' + c.key) }}<small>{{ c.key === 'rules' && c.rules ? c.rules.map(r => t('pr.r.' + r)).join(', ') : t('im.w.' + c.key + '.' + c.why, { n: c.n || '' }) }}</small></span></div></div>
              <div v-if="x.result !== 'stop'" class="ba-files-after"><div v-for="a in x.after" :key="a.path"><i>{{ a.how }}</i><code>{{ a.path }}</code><small>{{ t('im.after.' + a.why) }}</small></div></div>
              <div v-if="!setup" class="ba-acts">
                <span v-if="x.result === 'stop'" class="hintline">{{ t('bs.im.stop') }}</span>
                <span v-else-if="x.mode === 'switch' && !x.ready" class="hintline">{{ t('bs.im.notready') }}</span>
                <button v-else class="btn" type="button" :disabled="!!st.busy" @click="take(f, x)">{{ t(x.mode === 'switch' ? 'bs.im.switch' : 'bs.im.take') }}</button>
              </div>
            </div>
          </div>
        </template>
      </div>
      <p v-if="setup && st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b></p>
      <span v-else-if="setup && st.msg" class="hintline">{{ st.msg }}</span>
    </template>
  </div>`,
};
