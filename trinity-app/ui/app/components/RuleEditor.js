import { reactive, computed, watch, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import WeightPick from './WeightPick.js';
import DocPick from './DocPick.js';
import ConventionPick from './ConventionPick.js';
import ChangePanel from './ChangePanel.js';
import PageHead from './PageHead.js';
import ConfirmRow from './ConfirmRow.js';
import SegButton from './SegButton.js';
import { usedLine } from '../core/delete.js';
import { useUnsaved, leaveOk } from '../core/leave.js';
import { api } from '../core/api.js';
import PuzzleIconField from './PuzzleIconField.js';

/**
 * The editor of a rule set (engine/lib/rules.js), used by Einstellungen › Regelwerke: what the AI
 * must do, must not do, how it writes and comments — each rule with an optional "Warum" and "Quelle" — a
 * good and a bad example, more sections as they are (tables, checks, more examples), whether it is a draft (no AI
 * gets it until someone says yes; an open rule "- [ ]" is marked), whether a copy takes over the project's own file
 * (Trinity in its own folder: „Übernehmen“ sets the path into the start folder and adopt), which files it applies to, where its own file lives, and per AI system whether
 * it goes there and where. The text below is the file itself: edit the fields or the text, the other
 * follows. On the right: what saving would change (ChangePanel, the same check the AI gets).
 *
 *   was        the rule set (or template) being changed; '' = a new one
 *   template   true: a template (Einstellungen › Regelwerke › Vorlagen) — no file, systems, links or text
 *   start      a template's values to begin with (template mode)
 *   from       for a new rule set: the templates and rule sets offered under "Aus Vorlage"
 *   backName   the name „‹ Zurück“ goes to (the page it was opened from)
 * Layout (design standard A „Editor“): PageHead (Zurück, name, path, Entfernen) above; boxes .locks > h4 on the
 * left, the ChangePanel on the right („Speichern und committen · Nur speichern · Abbrechen“), both starting at the
 * same line. Entfernen asks first in the row (ConfirmRow). A changed form says so (core/leave.js), so leaving asks.
 * Events: saved (id, message), removed (message), close.
 *   bare       no head of its own: Brain › Regelwerke shows the rule set's head with „Lesen · Bearbeiten“ and
 *              this editor in place; then „Regelwerk entfernen“ stands in a row above the form
 * Errors: what went wrong and what to do (p.err in --bad), above the panel's buttons.
 */

const KINDS = ['must', 'mustNot', 'write', 'comment'];
const SYSTEMS = ['claude', 'copilot', 'cursor'];
const slug = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'regelwerk';
const clone = x => JSON.parse(JSON.stringify(x));
const blankRules = () => Object.fromEntries(KINDS.map(k => [k, []]));
const blank = () => ({ id: '', name: '', description: '', when: '', version: '1.0', author: '', applies: [], tags: [], docs: [], conventions: [], file: '',
  send: Object.fromEntries(SYSTEMS.map(k => [k, { on: false, path: '' }])), aiSources: false, status: '', adopt: [], rules: blankRules(), good: '', bad: '', sections: [], more: {} });
// what a template or a copy brings into a new rule set (never its name, id, file or author)
const BROUGHT = ['description', 'when', 'applies', 'tags', 'rules', 'good', 'bad', 'sections'];

export default {
  components: { PuzzleIconField, WeightPick, DocPick, ConventionPick, ChangePanel, PageHead, ConfirmRow, SegButton },
  props: {
    was: { type: String, default: '' },
    template: Boolean,
    bare: Boolean,
    start: { type: Object, default: null },
    from: { type: Object, default: () => ({ templates: [], rules: [] }) },
    backName: { type: String, default: '' },
  },
  emits: ['saved', 'removed', 'close'],
  setup(props, { emit }) {
    const st = reactive({ open: null, was: props.was || null, appliesText: '', text: '', typing: false, targets: [], usedBy: [], standardFile: '', dir: '',
      msg: '', bad: false, fix: '', dirty: false, saving: false, tag: '', docOpts: [], convOpts: [], pick: '', ask: false, busy: false, base: null });
    // unsaved = the form differs from what was loaded (a new, untouched rule set is not unsaved);
    // Zurück, another page, ✕ and „Lesen“ ask first (design standard D, core/leave.js)
    const snap = () => JSON.stringify([st.open, st.appliesText]);
    useUnsaved(() => !!st.open && st.base !== null && snap() !== st.base);
    const forget = () => { st.base = null; };   // leaving was answered (or nothing is left): no second question

    async function loadDocs() {
      try { st.docOpts = (await api.documentationOptions()).options || []; } catch { st.docOpts = []; }
      try { st.convOpts = (await api.conventions()).conventions || []; } catch { st.convOpts = []; }
    }
    onMounted(async () => {
      try { st.dir = (await api.rules()).dir; } catch { /* the default below */ }
      if (props.template) {
        st.open = clone({ ...blank(), ...(props.start || {}), file: '' });
        st.appliesText = st.open.applies.join('\n'); st.dirty = !props.start; st.base = snap();
        return;
      }
      if (st.was) {
        try {
          const one = await api.ruleSet(st.was);
          st.open = clone({ ...one, file: one.file === one.standardFile ? '' : one.file });
          st.standardFile = one.standardFile; st.usedBy = one.usedBy || [];
        } catch { st.open = clone({ ...blank(), id: st.was }); }
        if (!Array.isArray(st.open.docs)) st.open.docs = [];
        if (!Array.isArray(st.open.conventions)) st.open.conventions = [];
        if (!Array.isArray(st.open.sections)) st.open.sections = [];
        if (!Array.isArray(st.open.adopt)) st.open.adopt = [];
        st.appliesText = st.open.applies.join('\n');
      } else {
        st.open = blank(); st.dirty = true;
        // which systems are on by default comes from Einstellungen › PFC
        try { const r = await api.rulesPreview({ name: 'x' }); for (const x of r.targets) st.open.send[x.system].on = x.on; } catch { st.open.send.claude.on = true; }
      }
      st.base = snap();
      loadDocs();
    });

    /** "Aus Vorlage" (a new rule set only): a template's rules, or everything of another rule set but its name. */
    async function useFrom(v) {
      st.pick = v;
      const [kind, id] = v.split(':');
      let src = null;
      if (kind === 'tpl') src = (props.from.templates || []).find(x => x.id === id) || null;
      else if (kind === 'copy') { try { src = await api.ruleSet(id); } catch { src = null; } }
      const fresh = blank();
      for (const k of BROUGHT) st.open[k] = clone(src && src[k] !== undefined ? src[k] : fresh[k]);
      if (kind === 'copy' && src) { st.open.docs = clone(src.docs || []); st.open.conventions = clone(src.conventions || []); st.open.send = clone(src.send); }
      st.appliesText = st.open.applies.join('\n');
      st.dirty = true;
    }

    function addTag() { const v = st.tag.trim(); if (!v) return; st.open.tags = [...new Set([...(st.open.tags || []), v])]; st.tag = ''; }
    function addRule(k) { st.open.rules[k].push({ text: '', why: '', source: '' }); }
    function dropRule(k, i) { st.open.rules[k].splice(i, 1); }
    // sections no field knows (tables, check commands, more examples): a new one goes at the end
    function addSection() { st.open.sections.push({ title: '', text: '', after: 'end' }); }
    function dropSection(i) { st.open.sections.splice(i, 1); }
    // the project's own file where the copy would go (Trinity in its own folder): this rule set takes it over —
    // its copy is that file, replaced once the rule set goes out (engine/lib/rules.js adopt)
    function adoptHost(sys) { const f = targetOf(sys).host; if (!f) return; st.open.send[sys].path = f; st.open.adopt = [...new Set([...st.open.adopt, sys])]; }
    function unadopt(sys) { st.open.adopt = st.open.adopt.filter(x => x !== sys); }
    // Entwurf: status draft (the old tag "draft" counts too, and goes when switched off)
    const isDraft = () => st.open.status === 'draft' || (st.open.tags || []).some(g => g.toLowerCase() === 'draft');
    function toggleDraft() {
      if (isDraft()) { st.open.status = ''; st.open.tags = (st.open.tags || []).filter(g => g.toLowerCase() !== 'draft'); } else st.open.status = 'draft';
    }

    const applies = () => st.appliesText.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    const current = () => ({ ...st.open, id: slug(st.open.name), applies: applies() });
    const tplInput = () => ({ name: st.open.name, description: st.open.description, when: st.open.when, applies: applies(), tags: st.open.tags, rules: st.open.rules, good: st.open.good, bad: st.open.bad, sections: st.open.sections });
    const input = computed(() => (!st.open ? {} : props.template ? tplInput() : current()));

    // fields → text (and the target paths), unless someone is typing in the text
    let timer = null;
    watch(() => st.open && JSON.stringify([st.open, st.appliesText]), (v, old) => {
      if (!v) return;
      if (old) st.dirty = true;
      if (props.template) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const r = await api.rulesPreview(current());
          if (!st.typing) st.text = r.text;
          st.targets = r.targets;
          if (!st.standardFile || !st.was) st.standardFile = `${st.dir || 'trinity-brain/rules'}/${slug(st.open.name || 'regelwerk')}/RULES.md`;
        } catch { /* keep */ }
      }, 200);
    }, { immediate: true });

    // text → fields: what is typed in the file shows up above
    let ptimer = null;
    function onText() {
      st.typing = true;
      clearTimeout(ptimer);
      ptimer = setTimeout(async () => {
        try {
          const { rules } = await api.rulesParse(slug(st.open.name), st.text, st.open);
          const keep = { file: st.open.file, id: st.open.id };
          Object.assign(st.open, rules, keep);
          st.appliesText = rules.applies.join('\n');
        } catch { /* the text stays as typed */ }
      }, 400);
    }
    function textDone() { st.typing = false; }

    // an error: what went wrong (msg) and what to do (fix); a success: one line
    const say = (m, bad = false, fix = '') => { st.msg = m; st.bad = bad; st.fix = fix; };
    const fixOf = e => (['outside', 'type'].includes(e) ? t('ds.br.rl.fix.path') : ['long', 'glob', 'title'].includes(e) ? '' : t('ds.br.rl.fix.name'));
    // a refused save in words, as engine/lib/rules.js problem() says it: nothing is cut, the too long fields are named
    function problem(r) {
      if (r.error === 'glob') return t('rl.err.glob', { globs: (r.globs || []).join(', ') });
      if (r.error === 'title') return t('rl.err.title', { title: r.title || '' });
      if (r.error !== 'long') return t('rl.err.' + (['exists', 'outside', 'type', 'name'].includes(r.error) ? r.error : 'id'));
      const what = x => (x.kind ? `${t('rl.h.' + x.kind)} ${x.n}${x.field === 'text' ? '' : ' · ' + t('rl.' + x.field)}`
        : { name: t('ag.f.name'), author: t('rl.author'), when: t('rl.when'), description: t('ag.f.desc'), good: t('rl.h.good'), bad: t('rl.h.bad') }[x.field]
          || `${t(x.field === 'tag' ? 'rl.tags' : 'rl.section')} „${x.title}“`);
      return t('rl.err.long', { list: (r.long || []).map(x => t('rl.long.item', { what: what(x), len: x.len, max: x.max })).join(' · ') });
    }
    // commit false = „Nur speichern“: the files are written, nothing is committed
    async function save(commit = true) {
      st.saving = true;
      try {
        if (props.template) {
          const r = await api.ruleTemplateSave(tplInput(), st.was, commit);
          if (!r.ok) return say(r.error === 'exists' ? t('srl.tpl.err.exists') : r.error === 'long' ? problem(r) : t('rl.err.' + (r.error === 'name' ? 'name' : 'id')), true, fixOf(r.error));
          st.was = r.template.id; st.dirty = false; st.base = snap();
          say(commit ? t('srl.tpl.saved') : t('tf.saved.local'));
          return emit('saved', r.template.id, st.msg);
        }
        const r = await api.rulesSave(current(), st.was, commit);
        if (!r.ok) return say(problem(r), true, fixOf(r.error));
        st.was = r.rules.id; st.open.id = r.rules.id; st.usedBy = r.rules.usedBy || []; st.dirty = false; st.base = snap();
        const n = r.rules.targets.filter(x => x.on).length;
        say(commit
          ? t('rl.saved', { n }) + (r.skipped.length ? ' ' + t('rl.skipped', { files: r.skipped.join(', ') }) : '') + (r.error === 'staged' ? ' ' + t('ag.notCommitted') : '')
          : t('tf.saved.local') + (r.skipped.length ? ' ' + t('rl.skipped', { files: r.skipped.join(', ') }) : ''));
        emit('saved', r.rules.id, st.msg);
      } catch (e) { say(t('ep.failed', { msg: e.message }), true); } finally { st.saving = false; }
    }
    // Entfernen asks first in the row (ConfirmRow); only „Entfernen“ there removes and commits
    async function remove() {
      if (!st.was) return;
      st.busy = true;
      try {
        const r = props.template ? await api.ruleTemplateRemove(st.was) : await api.rulesRemove(st.was);
        if (r && r.ok === false) { st.ask = false; return say(t('ep.failed', { msg: r.error || '' }), true); }
        forget();
        emit('removed', t('ep.rl.removed'));
      } catch (e) { st.ask = false; say(t('ep.failed', { msg: e.message }), true); } finally { st.busy = false; }
    }
    async function cancel() { if (await leaveOk()) { forget(); emit('close'); } }
    function back() { forget(); emit('close'); }   // BackLink has asked already
    const canRemove = computed(() => !!st.was && !(props.template && props.start && props.start.builtIn && props.start.id === st.was));
    const targetOf = sys => st.targets.find(x => x.system === sys) || { standard: '' };
    const title = computed(() => (st.was && st.open ? st.open.name || st.was : props.template ? t('srl.tpl.new') : t('ep.rl.new.rules')));
    const hint = computed(() => (props.template ? t('ep.rl.tpl.rules') : st.open ? st.open.file || st.standardFile : ''));
    const askText = computed(() => t(props.template ? 'ep.rl.ask.tpl' : 'ep.rl.ask.rule', { name: (st.open && st.open.name) || st.was || '' }) + usedLine(st.users || []));
    async function askRemove() {
      st.users = [];
      if (!props.template) { try { st.users = (await api.references('rule', st.was)).users || []; } catch { /* asks without the names */ } }
      st.ask = true;
    }
    return { askRemove, t, st, KINDS, SYSTEMS, input, useFrom, addTag, addRule, dropRule, addSection, dropSection, adoptHost, unadopt, isDraft, toggleDraft, save, remove, cancel, back, canRemove, onText, textDone, targetOf, title, hint, askText };
  },
  template: `
  <div v-if="st.open" class="rl" :class="bare ? 'ep-stack' : 'ep-sub'">
    <PageHead v-if="!bare" :title="title" :hint="hint" :back="backName" @back="back">
      <template v-if="!template && st.was" #pic><PuzzleIconField kind="rules" :id="st.was" :name="st.was" /></template>
      <template #actions><SegButton v-if="canRemove" @click="askRemove">{{ t('ds.delete') }}</SegButton></template>
    </PageHead>
    <div v-else-if="canRemove" class="ds-br-rmrow"><button class="btn" type="button" :aria-expanded="String(st.ask)" @click="askRemove">{{ t('ds.br.rl.remove') }}</button></div>
    <ConfirmRow v-if="st.ask" :question="askText" :busy="st.busy" @yes="remove" @no="st.ask = false" />
    <div class="ep-ed">
      <div class="ep-stack">
        <div v-if="!template && !st.was" class="locks">
          <h4>{{ t('ep.rl.from.h') }}</h4>
          <div class="q-row"><label class="q-l" for="rl-from">{{ t('srl.from') }}</label>
            <select id="rl-from" class="inp" :value="st.pick" @change="useFrom($event.target.value)">
              <option value="">{{ t('srl.from.none') }}</option>
              <option v-for="x in (from.templates || [])" :key="'t' + x.id" :value="'tpl:' + x.id">{{ x.name }}</option>
              <option v-for="x in (from.rules || [])" :key="'c' + x.id" :value="'copy:' + x.id">{{ t('srl.from.copy', { name: x.name }) }}</option>
            </select><small class="hintline">{{ t('srl.from.hint') }}</small></div>
        </div>

        <div class="locks">
          <h4>{{ template ? t('ep.rl.box.tpl') : t('ep.rl.box.rules') }}</h4>
          <div class="q-row"><label class="q-l" for="rl-name">{{ t('ag.f.name') }}</label><input id="rl-name" v-model="st.open.name" class="inp" autocomplete="off" :placeholder="t('rl.namePh')"></div>
          <div class="q-row"><label class="q-l" for="rl-applies">{{ t('rl.applies') }}</label><textarea id="rl-applies" v-model="st.appliesText" class="inp" rows="2" spellcheck="false" :placeholder="t('rl.appliesPh')"></textarea><small class="hintline">{{ t('rl.appliesHint') }}</small></div>
          <div v-if="!template" class="q-row"><label class="q-l" for="rl-file">{{ t('rl.file.path') }}</label><input id="rl-file" v-model="st.open.file" class="inp mono" spellcheck="false" :placeholder="st.standardFile"><small class="hintline">{{ t('rl.file.hint') }}</small></div>
          <div class="q-row"><label class="q-l" for="rl-desc">{{ t('ag.f.desc') }}</label><textarea id="rl-desc" v-model="st.open.description" class="inp" rows="3"></textarea><small class="hintline">{{ t('rl.desc.hint') }}</small></div>
          <div class="q-row"><label class="q-l" for="rl-when">{{ t('rl.when') }}</label><input id="rl-when" v-model="st.open.when" class="inp" autocomplete="off" :placeholder="t('rl.whenPh')"></div>
          <div class="q-row"><label class="q-l" for="rl-tag">{{ t('rl.tags') }}</label><span class="ag-chips"><span v-for="(g, i) in (st.open.tags || [])" :key="g" class="ag-tag ssk-chip">{{ g }}<button type="button" class="link" :aria-label="t('rl.drop')" @click="st.open.tags.splice(i, 1)">✕</button></span><input id="rl-tag" v-model="st.tag" class="rl-tagin" autocomplete="off" :placeholder="t('rl.tags.add')" @keydown.enter.prevent="addTag"></span><small class="hintline">{{ t('rl.tags.hint') }}</small></div>
        </div>

        <div v-if="!template" class="locks">
          <h4>{{ t('ep.rl.box.links') }}</h4>
          <div class="q-row"><label class="q-l" for="rl-version">{{ t('rl.version') }}</label><input id="rl-version" v-model="st.open.version" class="inp" autocomplete="off" spellcheck="false"></div>
          <div class="q-row"><span class="q-l">{{ t('rl.author') }}</span><span class="ag-path">{{ st.open.author || t('rl.author.auto') }}</span></div>
          <div class="q-row"><span class="q-l">{{ t('dp.title') }}</span><span class="rl-docs"><DocPick v-model="st.open.docs" :options="st.docOpts" /></span><small class="hintline">{{ t('dp.rules.hint') }}</small></div>
          <div class="q-row"><span class="q-l">{{ t('md.conv') }}</span><span class="rl-docs"><ConventionPick v-model="st.open.conventions" :options="st.convOpts" /></span></div>
          <div class="q-row"><span class="q-l">{{ t('rl.usedBy') }}</span><span class="ag-chips"><span v-for="u in st.usedBy" :key="u.kind + u.name" class="ag-tag">{{ u.name }} · {{ t('rl.kindOf.' + u.kind) }}</span><span v-if="!st.usedBy.length" class="ag-path">{{ t('rl.usedBy.none') }}</span></span></div>
          <div v-if="st.open.id && !bare" class="q-row"><WeightPick :item="'rule:' + st.open.id" /></div>
        </div>

        <div v-for="k in KINDS" :key="k" class="locks">
          <h4>{{ t('rl.h.' + k) }} <span>{{ t('rl.kind.' + k) }}</span></h4>
          <div class="q-row ep-rl-rules">
            <div v-for="(r, i) in st.open.rules[k]" :key="i" class="rl-rule">
              <input :id="'rl-' + k + '-' + i" v-model="r.text" class="ag-search" :class="{ 'rl-open': r.draft }" :placeholder="t('rl.textPh.' + k)" :aria-label="t('rl.h.' + k)" :title="r.draft ? t('rl.draft.rule') : ''" autocomplete="off">
              <input :id="'rl-' + k + '-why-' + i" v-model="r.why" class="ag-search rl-why" :placeholder="t('rl.whyPh')" :aria-label="t('rl.why')" autocomplete="off">
              <button type="button" class="link" :aria-label="t('rl.drop')" :title="t('rl.drop')" @click="dropRule(k, i)">✕</button>
              <input :id="'rl-' + k + '-src-' + i" v-model="r.source" class="ag-search rl-src mono" spellcheck="false" :placeholder="t('rl.sourcePh')" :aria-label="t('rl.source')" autocomplete="off">
            </div>
            <button type="button" class="link rl-addrule" @click="addRule(k)">{{ t('rl.addRule') }}</button>
          </div>
        </div>

        <div class="locks">
          <h4>{{ t('ep.rl.box.examples') }}</h4>
          <div class="q-row"><label class="q-l" for="rl-good">{{ t('rl.h.good') }}</label><textarea id="rl-good" v-model="st.open.good" rows="5" spellcheck="false" class="ag-body"></textarea></div>
          <div class="q-row"><label class="q-l" for="rl-bad">{{ t('rl.h.bad') }}</label><textarea id="rl-bad" v-model="st.open.bad" rows="5" spellcheck="false" class="ag-body"></textarea></div>
        </div>

        <div class="locks">
          <h4>{{ t('rl.sections') }} <span>{{ t('rl.sections.hint') }}</span></h4>
          <div class="q-row ep-rl-rules">
            <div v-for="(x, i) in st.open.sections" :key="i" class="rl-sec">
              <input :id="'rl-sec-' + i" v-model="x.title" class="ag-search" :placeholder="t('rl.section.titlePh')" :aria-label="t('rl.section.titlePh')" autocomplete="off">
              <button type="button" class="link" :aria-label="t('rl.section.drop')" :title="t('rl.section.drop')" @click="dropSection(i)">✕</button>
              <textarea :id="'rl-sec-text-' + i" v-model="x.text" rows="5" spellcheck="false" class="ag-body" :aria-label="x.title || t('rl.section')"></textarea>
            </div>
            <button type="button" class="link rl-addrule" @click="addSection">{{ t('rl.section.add') }}</button>
          </div>
        </div>

        <template v-if="!template">
          <div class="locks">
            <h4>{{ t('rl.targets') }}</h4>
            <div v-for="sys in SYSTEMS" :key="sys" class="srow ep-rl-sys">
              <b>{{ t('rl.sys.' + sys) }}</b>
              <small>{{ st.open.send[sys].path || targetOf(sys).standard || '–' }}</small>
              <span class="ep-ctl"><button class="sw" type="button" role="switch" :aria-checked="String(st.open.send[sys].on)" :aria-label="t('rl.sys.' + sys)" @click="st.open.send[sys].on = !st.open.send[sys].on"></button></span>
              <input :id="'rl-path-' + sys" v-model="st.open.send[sys].path" class="inp mono ep-rl-path" spellcheck="false" :disabled="!st.open.send[sys].on" :placeholder="targetOf(sys).standard" :aria-label="t('rl.target.path', { sys: t('rl.sys.' + sys) })">
              <p v-if="st.open.adopt.includes(sys)" class="hintline ep-rl-pad"><span class="ag-tag">{{ t('rl.adopted') }}</span> <button type="button" class="link" @click="unadopt(sys)">{{ t('rl.adopt.drop') }}</button></p>
              <p v-else-if="st.open.send[sys].on && targetOf(sys).host" class="hintline ep-rl-pad">{{ t('rl.host', { file: targetOf(sys).host }) }} <button type="button" class="link" @click="adoptHost(sys)">{{ t('rl.adopt.btn') }}</button></p>
            </div>
            <p class="hintline ep-rl-pad">{{ t('rl.targetsHint2') }}</p>
            <div class="srow ep-rl-sys">
              <b>{{ t('rl.draft.tag') }}</b>
              <small>{{ t('rl.draft.sub') }}</small>
              <span class="ep-ctl"><button class="sw" type="button" role="switch" :aria-checked="String(isDraft())" :aria-label="t('rl.draft.tag')" @click="toggleDraft"></button></span>
            </div>
            <div class="srow ep-rl-sys">
              <b>{{ t('rl.aiSources') }}</b>
              <small>{{ t('rl.aiSources.hint') }}</small>
              <span class="ep-ctl"><button class="sw" type="button" role="switch" :aria-checked="String(!!st.open.aiSources)" :aria-label="t('rl.aiSources')" @click="st.open.aiSources = !st.open.aiSources"></button></span>
            </div>
          </div>

          <div class="locks">
            <h4>{{ t('rl.file') }} <span>{{ t('rl.file.edit') }}</span></h4>
            <div class="q-row"><textarea id="rl-text" v-model="st.text" class="ag-body rl-text" rows="18" spellcheck="false" :aria-label="t('rl.file')" @input="onText" @blur="textDone"></textarea></div>
          </div>
        </template>
      </div>
      <ChangePanel :puzzle="template ? 'rule-templates' : 'rules'" :id="st.was || ''" :input="input" :dirty="st.dirty" :saving="st.saving" only @save="save(true)" @save-only="save(false)" @cancel="cancel">
        <p v-if="st.msg && st.bad" class="err" role="alert"><b>{{ st.msg }}</b> <span v-if="st.fix">{{ st.fix }}</span></p>
        <p v-else-if="st.msg" class="note" role="status">{{ st.msg }}</p>
        <p v-else-if="st.dirty" class="hintline">{{ t('ag.unsaved') }}</p>
      </ChangePanel>
    </div>
  </div>`,
};
