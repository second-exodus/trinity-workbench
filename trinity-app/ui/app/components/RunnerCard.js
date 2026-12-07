import { computed } from 'vue';
import { t } from '../core/i18n.js';
import { Icon } from './Icon.js';

/**
 * One runner as a calm card (design trinity-design/runner-seite, version 4, A): the people card's measures (ppl-card)
 * without its band — the runner's picture with its state dot, name, owner, one line what it is at (the agent and project
 * of its run, „frei“, or „aus · zuletzt …“) and one quiet line what it can (programs, how many MCP servers and keys).
 * What uses it stands in the detail (PlatformRunners.js). static: no button (the examples, the dialog's last step).
 */
export function ago(v) {
  if (!v) return '';
  const min = Math.max(0, Math.round((Date.now() - Date.parse(v)) / 60000));
  return min < 60 ? t('rn.min', { n: min }) : min < 1440 ? t('rn.hours', { n: Math.round(min / 60) }) : new Date(v).toLocaleDateString();
}
export const programName = p => (p === 'codex' ? 'Codex' : p === 'claude' ? 'Claude' : p);
export function canLine(r) {
  const c = r.can || {}, mcp = (c.mcp || []).length, keys = (c.keys || []).length;
  return [(c.programs || []).map(programName).join(', '), mcp ? t(mcp === 1 ? 'rn.can.mcp.one' : 'rn.can.mcp', { n: mcp }) : '', keys ? t(keys === 1 ? 'rn.can.keys.one' : 'rn.can.keys', { n: keys }) : ''].filter(Boolean).join(' · ');
}
export function nowLine(r, runs) {
  if (r.state === 'off') return t('rn.state.off') + ' · ' + t('rn.lastSeen', { time: ago(r.seen) });
  const run = r.run && (runs || []).find(x => x.id === r.run);
  if (r.state === 'busy') return run ? t('rn.card.busy', { agent: run.agent, project: run.project, since: t('rn.since', { time: ago(run.started) }) }) : t('rn.working');
  return t('rn.state.free');
}

export default {
  components: { Icon },
  props: { runner: { type: Object, required: true }, runs: { type: Array, default: () => [] }, static: { type: Boolean, default: false } },
  emits: ['open'],
  setup(props) {
    const now = computed(() => nowLine(props.runner, props.runs));
    const can = computed(() => canLine(props.runner));
    return { t, now, can };
  },
  template: `<component :is="static ? 'div' : 'button'" :type="static ? undefined : 'button'" class="rn-card" :class="{ static }" :aria-label="static ? undefined : t('rn.openRunner', { name: runner.name })" @click="!static && $emit('open', runner.id)">
    <span class="ppl-av sq rn-av"><Icon name="runners" /><i class="rn-dot" :class="'rn-dot-' + runner.state" :title="t('rn.state.' + runner.state)"></i></span>
    <b>{{ runner.name }}</b>
    <span class="ppl-where">{{ runner.owner || '—' }}</span>
    <span class="rn-now">{{ now }}</span>
    <span v-if="can" class="rn-can">{{ can }}</span>
  </component>`,
};
