import { computed, onMounted } from 'vue';
import { t, I18n } from '../core/i18n.js';
import { openSettings } from '../core/store.js';
import { onLive } from '../core/live.js';
import { team, loadHistory, markSeen, waiting, newsSince, areaLabel, takeArea, skipArea } from '../core/team.js';
import PageHead from './PageHead.js';
import StateLine from './StateLine.js';

/**
 * Verlauf: what happened in the project, the team's and your own, read from git.
 * "Neu seit deinem letzten Besuch" on top (if marking is on), a new area waits here
 * for Holen / Nicht für mich when this person chose "Erst fragen".
 */
export default {
  components: { PageHead, StateLine },
  setup() {
    onMounted(async () => {
      if (!team.history) await loadHistory();
      // Freeze the last visit for this view, then count everything as seen.
      team.seenAt = team.history?.personal.lastSeen || null;
      await markSeen();
    });
    onLive(loadHistory);

    const fmt = at => {
      const d = new Date(at), now = new Date();
      const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const diff = Math.round((day(now) - day(d)) / 864e5);
      const time = d.toLocaleTimeString(I18n.state.lang, { hour: '2-digit', minute: '2-digit' });
      if (diff === 0) return t('history.today', { time });
      if (diff === 1) return t('history.yesterday');
      return d.toLocaleDateString(I18n.state.lang, diff < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' });
    };
    const line = e => t('history.' + (e.me ? 'me.' : '') + e.kind, { who: e.name, title: e.title || e.id, area: areaLabel(e.area || ''), ref: e.ref || '', step: e.step || '' });

    const ask = computed(() => waiting());
    const askFor = e => (e.kind === 'area-added' ? ask.value.find(p => p.area === e.area && p.kind === 'new') : null);
    const news = computed(() => newsSince(team.seenAt));
    const rest = computed(() => (team.history?.events || []).filter(e => !news.value.includes(e)));
    // Waiting areas without an event in view still need a row.
    const loose = computed(() => ask.value.filter(p => !news.value.concat(rest.value).some(e => askFor(e) === p)));

    return { t, team, fmt, line, news, rest, loose, askFor, areaLabel, takeArea, skipArea, openSettings };
  },
  template: `
  <div class="history">
    <PageHead :title="t('history.title')" :text="t('history.sub')" />
    <template v-if="!team.history">
      <p v-if="team.error" class="err" role="alert"><b>{{ t('history.err', { detail: team.error }) }}</b> <span>{{ t('me.err.git') }}</span></p>
      <StateLine v-else loading framed />
    </template>
    <template v-else>
      <div v-if="news.length || loose.length" class="locks">
        <h4>{{ t('history.new') }}<span>{{ news.length + loose.length }}</span></h4>
        <div v-for="p in loose" :key="'p' + p.area" class="hrow">
          <b>{{ t('history.pending.' + p.kind, { area: areaLabel(p.area), ref: p.ref }) }}</b>
          <span class="acts-inline">
            <button class="btn primary" type="button" :disabled="!!team.busy" @click="takeArea(p.area)">{{ team.busy === p.area ? t('history.busy') : t(p.kind === 'new' ? 'history.take' : 'history.update') }}</button>
            <button v-if="p.kind === 'new'" class="btn" type="button" :disabled="!!team.busy" @click="skipArea(p.area)">{{ t('history.skip') }}</button>
          </span>
        </div>
        <div v-for="e in news" :key="e.hash + e.kind + (e.id || e.area)" class="hrow">
          <b>{{ line(e) }}</b><span class="when">{{ fmt(e.at) }}</span>
          <span v-if="askFor(e)" class="acts-inline">
            <button class="btn primary" type="button" :disabled="!!team.busy" @click="takeArea(e.area)">{{ team.busy === e.area ? t('history.busy') : t('history.take') }}</button>
            <button class="btn" type="button" :disabled="!!team.busy" @click="skipArea(e.area)">{{ t('history.skip') }}</button>
          </span>
        </div>
      </div>
      <p v-if="team.error" class="err" role="alert"><b>{{ t('history.err', { detail: team.error }) }}</b> <span>{{ t('me.err.git') }}</span></p>
      <div class="locks">
        <h4 data-anleitung="history.all">{{ news.length || loose.length ? t('history.before') : t('history.all') }}</h4>
        <div v-for="e in rest" :key="e.hash + e.kind + (e.id || e.area)" class="hrow">
          <b>{{ line(e) }}</b><span class="when">{{ fmt(e.at) }}</span>
          <span v-if="askFor(e)" class="acts-inline">
            <button class="btn primary" type="button" :disabled="!!team.busy" @click="takeArea(e.area)">{{ t('history.take') }}</button>
            <button class="btn" type="button" :disabled="!!team.busy" @click="skipArea(e.area)">{{ t('history.skip') }}</button>
          </span>
        </div>
        <p v-if="!rest.length" class="tf-empty">{{ t('history.empty') }}</p>
      </div>
      <button class="link back-link" type="button" data-anleitung="history.settings" @click="openSettings('sharing')">{{ t('history.settings') }} ›</button>
    </template>
  </div>`,
};
