import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { app } from '../core/store.js';
import { team, loadSharing, areaLabel } from '../core/team.js';
import { api } from '../core/api.js';
import { tools, loadTools } from '../core/tools.js';
import { useUnsaved } from '../core/leave.js';
import ChangePanel from './ChangePanel.js';
import StateLine from './StateLine.js';
import GitAutoSettings from './GitAutoSettings.js';

/**
 * Einstellungen › Teilen: three levels — what the project shares through git (switchable,
 * written as Trinity's "nur lokal" block in .gitignore), what this person takes over from
 * the others (personal.json, never in git), and what is never shared.
 * The right column is the shared ChangePanel (design standard D3): the files, the block and the git commands before anything is saved.
 * „Branch teilen“ (Werkraum, docs/werkraum.md): the branches of the consoles' own Arbeitsstände and of Server-Workspaces,
 * each pushed only by its button here — Trinity never pushes on its own.
 */
const CHOICE = ['auto', 'ask', 'never'];

export default {
  components: { ChangePanel, StateLine, GitAutoSettings },
  setup() {
    const draft = reactive({ shared: {}, personal: null, ready: false });
    const ui = reactive({ saving: false, msg: '', bad: false });

    function reset() {
      const s = team.sharing;
      if (!s) return;
      draft.shared = Object.fromEntries(s.team.map(i => [i.id, i.shared]));
      draft.personal = { ...s.personal, skipAreas: [...s.personal.skipAreas] };
      draft.ready = true;
    }
    onMounted(async () => { await loadSharing(); reset(); if (!tools.ready) loadTools(); });
    // the branches of the Konsolen-Board's cards: an own Arbeitsstand (dir) or a Server-Workspace (ws)
    const branches = computed(() => Object.entries(tools.cards || {}).filter(([, c]) => c.branch && (c.dir || c.ws)).map(([id, c]) => ({ id, ...c })));
    const pushing = reactive({});
    async function pushBranch(c) {
      pushing[c.id] = { busy: true };
      const r = await api.werkraumPost('share-branch', c.ws ? { ws: c.ws } : { dir: c.dir, branch: c.branch }).catch(() => ({ ok: false }));
      pushing[c.id] = { done: r.ok, msg: r.ok ? t('share.branch.ok', { branch: c.branch }) : t('share.branch.bad', { why: r.detail || r.error || '' }) };
    }

    const items = computed(() => team.sharing?.team || []);
    const teamChanged = computed(() => items.value.some(i => draft.shared[i.id] !== i.shared));
    const personalChanged = computed(() => {
      const p = team.sharing?.personal, d = draft.personal;
      if (!p || !d) return false;
      return ['newAreas', 'updates', 'feed'].some(k => p[k] !== d[k]) || [...p.skipAreas].sort().join() !== [...d.skipAreas].sort().join();
    });
    // The project's areas, plus any skipped one that is no longer in it (so it can be switched back).
    const areaIds = computed(() => [...new Set([...(app.server?.areas || []), ...(draft.personal?.skipAreas || [])])]);

    const memory = computed(() => team.sharing?.never.find(n => n.id === 'personal')?.paths[0] || 'personal.json');
    // Same rules as engine/lib/sharing.js plan(): our own "nur lokal" lines, plus an exception
    // for every shared path the project's own rules would ignore.
    const block = computed(() => {
      const lines = ['# --- Trinity: nur lokal (Einstellungen › Teilen) ---', memory.value];
      for (const i of items.value) {
        const want = draft.shared[i.id];
        if (!want && (i.local || i.shared)) for (const p of i.paths) lines.push({ text: p, add: !i.local });
        if (want) for (const r of i.foreign.filter(f => f.fixable)) lines.push({ text: '!' + r.path, add: !i.excepted });
        if (i.local && want) for (const p of i.paths) lines.push({ text: p, del: true });
        if (i.excepted && !want) for (const r of i.foreign) lines.push({ text: '!' + r.path, del: true });
      }
      lines.push('# --- /Trinity: nur lokal ---');
      return lines.map(l => (typeof l === 'string' ? { text: l, c: l.startsWith('#') } : l));
    });
    /** "deiner .gitignore (Zeile 2: trinity-memory/)" — where a rule of the project comes from. */
    const where = r => {
      const src = r.source === '.gitignore' ? t('share.foreign.mine')
        : /info\/exclude$/.test(r.source) ? '.git/info/exclude'
        : /^([a-z]:)?\//i.test(r.source) ? t('share.foreign.global')
        : r.source;
      return t('share.foreign.where', { src, line: r.line, pattern: r.pattern });
    };
    // Per row only a short tag; what each rule means is said once, above the rows.
    const note = i => {
      const r = i.foreign.find(f => !f.fixable) || i.foreign[0];
      return t(i.excepted ? 'share.foreign.tag.excepted' : 'share.foreign.tag', { where: where(r) });
    };
    const rules = computed(() => {
      const seen = new Map();
      for (const i of items.value) for (const r of i.foreign) {
        const key = r.source + ':' + r.line;
        if (!seen.has(key)) seen.set(key, { ...r, excepted: i.excepted, text: '' });
      }
      return [...seen.values()].map(r => ({ ...r, text: t(r.fixable ? (r.excepted ? 'share.foreign.excepted' : 'share.foreign.fix') : 'share.foreign.blocked', { where: where(r) }) }));
    });
    const cmds = computed(() => {
      const out = [];
      if (teamChanged.value) {
        for (const i of items.value.filter(i => i.shared && !draft.shared[i.id])) out.push({ text: 'git rm -r --cached ' + i.paths.join(' '), note: t('share.cmd.keep') });
        for (const i of items.value.filter(i => !i.shared && draft.shared[i.id])) out.push({ text: 'git add ' + i.paths.join(' ') });
        out.push({ text: 'git add .gitignore' }, { text: 'git commit -m "trinity: Teilen angepasst"' }, { text: 'git push' });
      }
      if (personalChanged.value) out.push({ text: memory.value + ' ← ' + t('share.cmd.personal'), c: true });
      return out;
    });

    useUnsaved(() => teamChanged.value || personalChanged.value);
    // the files saving writes: Trinity's block in .gitignore (team), the personal file (only me)
    const files = computed(() => [
      ...(teamChanged.value ? [{ path: '.gitignore', kind: 'mod' }] : []),
      ...(personalChanged.value ? [{ path: memory.value, kind: 'mod' }] : []),
    ]);

    function toggleSkip(id) {
      const s = draft.personal.skipAreas;
      const i = s.indexOf(id);
      if (i >= 0) s.splice(i, 1); else s.push(id);
    }

    async function save(commit) {
      ui.saving = true; ui.msg = ''; ui.bad = false;
      try {
        const body = { personal: personalChanged.value ? draft.personal : undefined };
        if (teamChanged.value) { body.shared = { ...draft.shared }; body.commit = commit; }
        const r = await api.sharingSave(body);
        if (r.ok === false) {
          ui.bad = true;
          ui.msg = t('share.err.' + (r.error || 'git'), { detail: r.detail || '' });
        } else {
          ui.msg = r.error === 'push' ? t('share.ok.nopush', { detail: r.detail || '' })
            : r.committed ? t('share.ok.pushed')
            : teamChanged.value ? t('share.ok.local')
            : t('share.ok.saved');
          ui.bad = r.error === 'push';
          if (r.applied && !r.applied.ok) { ui.bad = true; ui.msg += ' ' + t('share.err.apply', { detail: r.applied.detail || '' }); }
        }
        if (r.state) { team.sharing = r.state; if (r.ok !== false) reset(); }
      } catch (e) {
        ui.bad = true; ui.msg = e.message;
      }
      ui.saving = false;
    }

    return { files, t, team, draft, ui, items, teamChanged, personalChanged, areaIds, areaLabel, block, cmds, note, rules, toggleSkip, save, reset, CHOICE , branches, pushing, pushBranch };
  },
  template: `
  <div class="ep-stack">
  <p class="ep-lead">{{ t('share.intro') }}</p>
  <StateLine v-if="!draft.ready" loading framed />
  <div v-else class="ep-ed share-ed">
    <div class="ep-stack">
      <GitAutoSettings />
      <div class="locks">
        <h4>{{ t('share.team.title') }}<span>{{ t('share.team.hint') }}</span></h4>
        <p v-if="!team.sharing.git" class="share-note">{{ t('share.nogit') }}</p>
        <ul v-if="rules.length" class="rules-note">
          <li v-for="r in rules" :key="r.source + r.line" :class="{ blocked: !r.fixable }">{{ r.text }}</li>
        </ul>
        <div v-for="i in items" :key="i.id" class="srow">
          <b>{{ t('share.item.' + i.id) }}</b>
          <small>{{ t('share.item.' + i.id + '.why') }} <code>{{ i.paths.join(', ') }}</code></small>
          <small v-if="i.foreign.length" class="foreign" :class="{ blocked: !i.canShare }"><i class="tag-dot" aria-hidden="true"></i>{{ note(i) }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('share.item.' + i.id)">
            <button type="button" role="radio" class="team" :aria-checked="String(draft.shared[i.id])" :disabled="!i.shared && !i.canShare" @click="draft.shared[i.id] = true">{{ t('share.on') }}</button>
            <button type="button" role="radio" :aria-checked="String(!draft.shared[i.id])" @click="draft.shared[i.id] = false">{{ t('share.off') }}</button>
          </span>
        </div>
      </div>

      <div v-if="branches.length" class="locks">
        <h4>{{ t('share.branch.title') }}<span>{{ t('share.branch.hint') }}</span></h4>
        <div v-for="c in branches" :key="c.id" class="srow">
          <b>⑂ {{ c.branch }}</b>
          <small>{{ c.ws ? t('share.branch.ws', { name: c.title || c.id }) : t('share.branch.wt', { name: c.title || c.id, dir: c.dir }) }}</small>
          <small v-if="pushing[c.id] && pushing[c.id].msg" :class="{ bad: !pushing[c.id].done }" :role="pushing[c.id].done ? 'status' : 'alert'">{{ pushing[c.id].msg }}</small>
          <span class="ep-ctl"><button class="btn" type="button" :disabled="pushing[c.id] && pushing[c.id].busy" @click="pushBranch(c)">{{ t('share.branch.push') }}</button></span>
        </div>
      </div>

      <div class="locks">
        <h4>{{ t('share.mine.title') }}<span>{{ t('share.mine.hint') }}</span></h4>
        <div v-for="k in ['newAreas', 'updates']" :key="k" class="srow">
          <b>{{ t('share.mine.' + k) }}</b>
          <small>{{ t('share.mine.' + k + '.why') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('share.mine.' + k)">
            <button v-for="c in CHOICE" :key="c" type="button" role="radio" :aria-checked="String(draft.personal[k] === c)" @click="draft.personal[k] = c">{{ t('share.choice.' + c) }}</button>
          </span>
        </div>
        <div class="srow">
          <b>{{ t('share.mine.feed') }}</b>
          <small>{{ t('share.mine.feed.why') }}</small>
          <span class="seg" role="radiogroup" :aria-label="t('share.mine.feed')">
            <button type="button" role="radio" :aria-checked="String(draft.personal.feed)" @click="draft.personal.feed = true">{{ t('share.feed.on') }}</button>
            <button type="button" role="radio" :aria-checked="String(!draft.personal.feed)" @click="draft.personal.feed = false">{{ t('share.feed.off') }}</button>
          </span>
        </div>
      </div>

      <div class="locks">
        <h4>{{ t('share.skip.title') }}<span>{{ t('ep.mx.share.skip.hint') }}</span></h4>
        <div class="chips">
          <button v-for="id in areaIds" :key="id" type="button" role="checkbox" class="chip" :aria-checked="String(draft.personal.skipAreas.includes(id))" @click="toggleSkip(id)">
            <span class="cb-s" aria-hidden="true"></span>{{ areaLabel(id) }}
          </button>
          <span v-if="!areaIds.length" class="share-note">{{ t('share.skip.none') }}</span>
        </div>
        <p class="share-note">{{ t('share.skip.note') }}</p>
      </div>

      <div class="locks">
        <h4>{{ t('share.never.title') }}<span>{{ t('share.never.hint') }}</span></h4>
        <div v-for="n in team.sharing.never" :key="n.id" class="srow">
          <b>{{ t('share.never.' + n.id) }}</b>
          <small><code v-if="n.paths.length">{{ n.paths[0] }}</code><template v-if="n.paths.length"> · </template>{{ t('share.never.' + n.id + '.why') }}</small>
          <span class="fixed">{{ t('share.never.badge') }}</span>
        </div>
      </div>
    </div>

    <!-- the shared ChangePanel (design standard D3): the files, the Trinity block of .gitignore and the git commands as content -->
    <ChangePanel :input="draft" :files="files" :dirty="teamChanged || personalChanged" :saving="ui.saving" :commit="!!team.sharing.git && teamChanged" only @save="save(true)" @save-only="save(false)" @cancel="reset">
      <div class="pre share-pre">
        <h5><span>{{ t('share.pre.block') }}</span><span>{{ teamChanged ? t('share.pre.changed') : t('share.pre.same') }}</span></h5>
        <pre><span v-for="(l, n) in block" :key="n" :class="{ c: l.c, add: l.add, del: l.del }">{{ (l.add ? '+ ' : l.del ? '- ' : '') + l.text }}
</span></pre>
      </div>
      <div v-if="cmds.length" class="pre share-pre">
        <h5><span>{{ t('share.pre.cmds') }}</span></h5>
        <pre><span v-for="(c, n) in cmds" :key="n" :class="{ c: c.c }">{{ c.text }}<span v-if="c.note" class="c">  # {{ c.note }}</span>
</span></pre>
      </div>
      <p v-if="ui.msg && ui.bad" class="note bad" role="alert">{{ ui.msg }}</p>
      <p v-else-if="ui.msg" class="note" role="status">{{ ui.msg }}</p>
    </ChangePanel>
  </div>
  </div>`,
};
