// Shared parts of the agent-run pages (task T-QBSY): the formatting of a run, its artifact thumbnails, the rows of
// runs and the playbook answers. Used by Brain › Agents › Läufe (AgentRunsView), the run page (AgentRunPage) and,
// later, the Trinity page.
import { I18n } from '../core/i18n.js';
import { aiOf } from '../core/ai-models.js';
import { arText as tr, arUrl, openText } from '../core/agent-runs.js';

export const glyphs = { diff: '+ −', data: '{ }', report: '≡', doc: '▤', file: '▧', video: '▶', link: '↗' };
export const isRunning = run => ['running', 'waiting', 'queued'].includes(run?.status);
export const locale = () => I18n.state.lang || undefined;
export const num = value => Number(value || 0).toLocaleString(locale());
// below ten cents the cents alone say little: up to four places (0,0067 $)
export const dollars = value => value == null ? '—' : new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: Math.abs(value) < 0.1 ? 4 : 2 }).format(value);
export const duration = minutes => minutes == null ? '—' : tr('minutes', { n: num(minutes) });
export const playbookDate = value => value ? new Date(value + 'T00:00:00Z').toLocaleDateString(locale(), { dateStyle: 'short', timeZone: 'UTC' }) : '—';
export const when = value => value ? new Date(value).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : '—';
export function localDateTime(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export const isHtml = artifact => /\.html$/i.test(artifact.name);
export const fileUrl = (run, artifact) => arUrl('/file', { id: run.id, run: run.run, name: artifact.name });
export const statusText = status => tr('status.' + status);
export const aiName = ai => ai === 'codex' ? 'Codex' : 'Claude';
export const markModel = item => aiOf(item.model, item.ai).file ? item.model : '';
export const elapsed = (run, now) => isRunning(run) && run.start
  ? Math.max(0, Math.round((now - Date.parse(run.start)) / 6000) / 10) : run.minutes;

// a run on a Runner of the internal: where it ran, or what it waits for
export function runPlace(run) {
  if (!run?.remote) return '';
  return run.remote.ranOn ? tr('onRunner', { name: run.remote.ranOn }) : tr('queuedFor', { target: run.remote.target?.runner || run.remote.target?.group || '' });
}

// the label of a run's trigger without the overview's event and source names (the page passes a better one when it has them)
export function plainTrigger(item) {
  const trigger = item.kind || item.trigger;
  return trigger ? tr('trigger.' + trigger) : '—';
}

export const ArtifactPreview = {
  name: 'ArtifactPreview',
  props: ['run', 'artifact'],
  setup: () => ({ fileUrl, glyphs }),
  template: `
    <img v-if="artifact.kind === 'image'" :src="fileUrl(run, artifact)" alt="" loading="lazy" decoding="async">
    <span v-else class="ar-glyph" :class="'ar-kind-' + artifact.kind" aria-hidden="true">{{ glyphs[artifact.kind] || glyphs.file }}</span>`,
};

export const RunRows = {
  name: 'RunRows',
  components: { ArtifactPreview },
  props: ['runs', 'now', 'triggerLabel'],
  emits: ['open'],
  setup: () => ({ tr, when, duration, dollars, elapsed, statusText, runPlace, openText }),
  template: `
    <div v-if="runs.length" class="ar-box">
      <button v-for="(run, n) in runs" :key="run.id + '/' + run.run" type="button" class="ar-run-row" :data-anleitung="n === 0 ? 'runs.recent.first' : null" @click="$emit('open', run)">
        <span class="ar-main">
          <time class="hintline" :datetime="run.start">{{ when(run.start) }}</time>
          <span class="ag-nm">{{ run.id }} <span v-if="run.test" class="ag-tag acc">{{ tr('test') }}</span></span>
          <span class="hintline">{{ [triggerLabel(run), runPlace(run), duration(elapsed(run, now)), dollars(run.usd)].filter(Boolean).join(' · ') }}</span>
          <span class="ar-status" :class="'ar-status-' + run.status"><i></i>{{ statusText(run.status) }}</span>
        </span>
        <span class="ar-run-result">
          <span class="ar-summary">{{ run.line || tr('noReport') }}</span>
          <span v-if="run.results?.open" class="ag-tag acc ar-res-chip">{{ openText(run.results.open) }}</span>
          <span v-if="run.artifacts.length" class="ar-thumbs">
            <span v-for="artifact in run.artifacts.slice(0, 4)" :key="artifact.name" class="ar-thumb" :title="artifact.name">
              <ArtifactPreview :run="run" :artifact="artifact" />
              <small>{{ artifact.name }}</small>
            </span>
            <span v-if="run.artifacts.length > 4" class="ar-thumb ar-more">+{{ run.artifacts.length - 4 }}</span>
          </span>
        </span>
      </button>
    </div>
    <p v-else class="hintline">{{ tr('noRuns') }}</p>`,
};

export const PlaybookAnswers = {
  name: 'PlaybookAnswers',
  props: ['busy'],
  emits: ['answer'],
  setup: () => ({ tr }),
  template: `
    <span class="ar-actions">
      <button v-for="answer in ['no', 'yes']" :key="answer" class="btn sm" :class="{ primary: answer === 'yes' }" type="button" :disabled="busy" @click="$emit('answer', answer)">{{ tr('pb.' + answer) }}</button>
    </span>`,
};
