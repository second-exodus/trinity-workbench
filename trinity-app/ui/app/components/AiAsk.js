import { t } from '../core/i18n.js';
import { showFiles } from '../core/stage.js';
import { answerAsk } from '../core/aistream.js';

/**
 * One of Trinity's questions „Darf ich?“ in an answer, the card of the Trinity chat (AiChat.js) — the same in every
 * chat of the workbench (core/aistream.js): what she wants to do, the files or the command, the change as lines, then
 * „Erlauben“, „Für diesen Chat erlauben“, „Ablehnen“. After the answer: the decision, or how far the change is.
 *   a      the question (aistream.askOf)
 *   live   the answer is still running (a change she was allowed shows „wird erstellt …“)
 *   send   how the answer goes out; default the CLI's (aistream.answerAsk), the Trinity chat on the server has its own
 */
const ORDER = ['allow_once', 'allow_always', 'reject_once', 'reject_always'];

export default {
  // head, labels (kind → text) and note: another asker than Trinity (an agent run on the Trinity page, T-QBSY)
  props: { a: { type: Object, required: true }, live: { type: Boolean, default: false }, send: { type: Function, default: null },
    head: { type: String, default: '' }, labels: { type: Object, default: null }, note: { type: String, default: '' } },
  setup(props) {
    const askOpts = a => [...a.options].sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind));
    const askLabel = o => { if (props.labels && props.labels[o.kind]) return props.labels[o.kind]; const k = 'aic.ask.' + o.kind, s = t(k); return s === k ? (o.name || o.kind) : s; };
    const askDone = a => { const k = 'aic.ask.done.' + a.answer, s = t(k); return s === k ? a.answer : s; };
    // „Ganz ansehen“: her whole proposal, kept with the card (before and after the answer);
    // „Datei ansehen“: once allowed, the files as they are now in the project
    const hasProposal = a => typeof a.full === 'string' && a.paths.length > 0;
    const hasFile = a => String(a.answer).startsWith('allow') && a.paths.length > 0 && !a.command;
    const seeProposal = a => showFiles([{ path: a.paths[0], title: t('aic.ask.proposal', { name: a.paths[0].split('/').pop() }), text: a.full }], a.title);
    const seeFile = a => showFiles(a.paths.map(p => ({ path: p })), a.title);
    // after the answer: how far the change is — while she works on it, done (✓), or it failed; else the decision
    function askState(a, live) {
      if (!String(a.answer).startsWith('allow')) return { text: askDone(a), cls: 'no' };
      const verb = a.command ? 'run' : a.created ? 'create' : 'write', name = (a.paths[0] || '').split('/').pop();
      if (a.status === 'completed') return { text: t('aic.ask.st.done.' + verb, { name }), cls: 'ok' };
      if (a.status === 'failed') return { text: t('aic.ask.st.failed', { name }), cls: 'no' };
      if (live) return { text: t('aic.ask.st.busy.' + verb, { name }), cls: 'busy' };
      return { text: askDone(a), cls: '' };
    }
    // the change as lines: added green, removed red (a diff on the card)
    const diffLines = s => String(s).split('\n').map(l => ({ l, c: l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'at' : '' }));
    const pick = o => (props.send || answerAsk)(props.a, o);
    return { t, askOpts, askLabel, hasProposal, hasFile, seeProposal, seeFile, askState, diffLines, pick };
  },
  template: `
  <div class="aic-ask" :class="{ open: !a.answer }" :role="a.answer ? null : 'group'" :aria-label="head || t('aic.ask.head')">
    <small class="aic-askh">{{ head || t('aic.ask.head') }}</small>
    <b>{{ a.title }}</b>
    <div v-if="a.paths.length" class="aic-askp"><code v-for="p in a.paths" :key="p">{{ p }}</code></div>
    <pre v-if="a.input && a.diff" class="aic-aski aic-diff"><small>{{ t('aic.ask.change') }}</small><span v-for="(d, k) in diffLines(a.input)" :key="k" :class="d.c">{{ d.l }}</span></pre>
    <pre v-else-if="a.input" class="aic-aski"><small v-if="a.command">{{ t('aic.ask.cmd') }}</small>{{ a.input }}</pre>
    <small v-if="a.cut" class="hintline">{{ t('aic.ask.cut') }}</small>
    <div v-if="hasProposal(a) || hasFile(a)" class="row">
      <button v-if="hasProposal(a)" class="btn" type="button" @click="seeProposal(a)">{{ t('aic.ask.seeAll') }}</button>
      <button v-if="hasFile(a)" class="btn" type="button" @click="seeFile(a)">{{ t('aic.ask.seeFile') }}</button>
    </div>
    <div v-if="!a.answer" class="row">
      <button v-for="o in askOpts(a)" :key="o.id" type="button" :class="o.kind === 'allow_once' ? 'btn primary' : 'btn'" :disabled="a.sending" @click="pick(o)">{{ askLabel(o) }}</button>
    </div>
    <small v-if="!a.answer && note" class="hintline">{{ note }}</small>
    <small v-else-if="a.answer" class="aic-askd" :class="askState(a, live).cls" role="status">{{ askState(a, live).text }}</small>
  </div>`,
};
