import { t } from '../core/i18n.js';
import { community, loadMarks, openUpdate, openCommunity, pathOf } from '../core/community.js';

/**
 * CommunityUpdates — the box in the overview (S4b, E4; design section 5 „Punkt in der Kopfzeile, Hinweis in der
 * Übersicht“): one line per taken puzzle with a newer version, „Ansehen“ (its page in the community view) and
 * „Aktualisieren auf vN“ (the update dialog). Only while there is something; it goes when everything is current.
 */
export default {
  setup() {
    loadMarks();
    const when = iso => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
    return { t, community, when, openUpdate, look: u => openCommunity(pathOf(u.url)) };
  },
  template: `
  <div v-if="community.url && community.marks.updates.length" class="locks cmw-gap">
    <h4>trinity-community<span>{{ community.marks.updates.length === 1 ? t('cmw.upd.one') : t('cmw.upd.n', { n: community.marks.updates.length }) }}</span></h4>
    <div v-for="u in community.marks.updates" :key="u.id" class="srow">
      <b>{{ u.folder || u.name }} <span class="ag-tag">{{ t('cmw.kind.' + u.kind) }}</span></b>
      <small>{{ t('cmw.upd.line', { by: u.by, have: u.haveV, latest: u.latestV, when: when(u.sharedAt) }) }}</small>
      <span class="ep-ctl"><button type="button" class="link" @click="look(u)">{{ t('cmw.upd.look') }}</button><button type="button" class="btn sm" @click="openUpdate(u.id)">{{ t('dsp.update.to', { v: u.latestV }) }}</button></span>
    </div>
  </div>`,
};
