import { onBeforeUnmount, watch as vwatch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, photoUrl } from '../core/platform.js';
import { show } from '../core/store.js';
import { call, watch, accept, decline, enter, dropNotice, takeOffer } from '../core/call.js';
import { notes, watchNotes, dropNote, openNote } from '../core/notify.js';
import { initials, tone } from '../core/people.js';
import { Icon } from './Icon.js';

/**
 * Wherever one is in Trinity (design entwicklung/design/kommunikation-v1.html "Es klingelt, und man arbeitet weiter"):
 *   - a call ringing for me: who, what about, Annehmen / Ablehnen (30 s, then it counts as missed)
 *   - invitations, changes and cancellations of meetings, and a reminder five minutes before: Zusagen / Beitreten
 *   - after a reload: "Zurück in den Call"
 *   - a call Trinity started and shows (trinity_show puzzle call): what it is about, „Beitreten“ (the person's click)
 *   - Reden B: someone named me, a direct message, a missed call, something to review, a channel with a bell
 *     (core/notify.js; „In Trinity“ in Einstellungen › Connectoren › Benachrichtigungen)
 * Only with a connected platform (the live connection runs through the workbench).
 * One form for all (design standard E): actions as .btn.sm, closing as a small ✕ (icon-btn); the ringing call has no ✕
 * (Annehmen / Ablehnen). Who calls shows in their own tone (core/people.js), the ring keeps pulsing.
 */
export default {
  components: { Icon },
  setup() {
    let stop = null;
    const on = () => { if (platform.url && !stop) { stop = watch(t); watchNotes(t); } if (!platform.url && stop) { stop(); stop = null; } };
    vwatch(() => platform.url, on, { immediate: true });
    onBeforeUnmount(() => { if (stop) stop(); });
    const clock = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
    async function answer(n, response) {
      const r = await api.workRespond(n.meeting, response).catch(() => ({ ok: false }));
      if (r.ok) dropNotice(n.id);
    }
    function join(n) { dropNotice(n.id); enter({ meeting: n.meeting, name: n.title }); }
    function openCalendar(n) { dropNotice(n.id); platform.tab = 'calendar'; platform.meeting = n.meeting; show('platform'); }
    function back() { const b = call.back; call.back = null; enter({ id: b.id, name: b.name }); }
    const openOne = n => { openNote(n); show('platform'); };
    return { photoUrl, t, call, platform, clock, initials, tone, accept, decline, answer, join, openCalendar, back, takeOffer, dropNotice, notes, dropNote, openOne };
  },
  template: `
  <div v-if="call.ring || call.notices.length || call.back || (call.offer && !call.open) || notes.list.length" class="pw-toasts" aria-live="assertive">
    <div v-if="call.ring" class="pw-toast ring" role="alert">
      <div class="top"><span class="av" :class="'pfx-k' + tone(call.ring.from.id || call.ring.from.name)"><img v-if="photoUrl(call.ring.from.id)" :src="photoUrl(call.ring.from.id)" alt=""><template v-else>{{ initials(call.ring.from.name) }}</template></span>
        <span><b>{{ t('pw.ring.title', { name: call.ring.from.name }) }}</b><small>{{ call.ring.call.task ? t('pw.call.at', { task: call.ring.call.task }) : (call.ring.call.project ? call.ring.call.project : t('pw.ring.direct')) }}</small></span></div>
      <div class="row"><button type="button" class="btn primary" @click="accept">{{ t('pw.ring.accept') }}</button><button type="button" class="btn" @click="decline">{{ t('pw.ring.decline') }}</button></div>
    </div>
    <div v-if="call.back && !call.open" class="pw-toast abl-toast" role="status">
      <button class="icon-btn abl-x" type="button" :aria-label="t('pw.close')" :title="t('pw.close')" @click="call.back = null"><Icon name="close" /></button>
      <b>{{ t('pw.back.title') }}</b><small>{{ call.back.name }}</small>
      <div class="row"><button type="button" class="btn primary sm" @click="back">{{ t('pw.back.go') }}</button></div>
    </div>
    <div v-if="call.offer && !call.open" class="pw-toast abl-toast" role="status">
      <button class="icon-btn abl-x" type="button" :aria-label="t('pw.close')" :title="t('pw.close')" @click="call.offer = null"><Icon name="close" /></button>
      <b>{{ t('pw.offer.title') }}</b><small v-if="call.offer.task || call.offer.name">{{ call.offer.task ? t('pw.call.at', { task: call.offer.task }) : call.offer.name }}</small>
      <div class="row"><button type="button" class="btn primary sm" @click="takeOffer">{{ t('pw.call.join') }}</button></div>
    </div>
    <div v-for="n in call.notices" :key="n.id" class="pw-toast abl-toast" role="status">
      <button class="icon-btn abl-x" type="button" :aria-label="t('pw.close')" :title="t('pw.close')" @click="dropNotice(n.id)"><Icon name="close" /></button>
      <b>{{ t('pw.note.' + n.kind, { name: n.from }) }}</b><small>{{ n.title }} · {{ clock(n.start) }}</small>
      <div class="row">
        <template v-if="n.kind === 'invite' || n.kind === 'moved'"><button type="button" class="btn primary sm" @click="answer(n, 'accepted')">{{ t('cal.rsvp.accepted') }}</button><button type="button" class="btn sm" @click="answer(n, 'tentative')">{{ t('cal.rsvp.tentative') }}</button><button type="button" class="btn sm" @click="answer(n, 'declined')">{{ t('cal.rsvp.declined') }}</button></template>
        <button v-else-if="n.kind === 'soon' && !call.open" type="button" class="btn primary sm" @click="join(n)">{{ t('cal.join') }}</button>
        <button v-if="n.kind !== 'cancelled'" type="button" class="btn sm" @click="openCalendar(n)">{{ t('rd.note.open') }}</button>
      </div>
    </div>
    <div v-for="n in notes.list" :key="n.id" class="pw-toast abl-toast" role="status">
      <button class="icon-btn abl-x" type="button" :aria-label="t('pw.close')" :title="t('pw.close')" @click="dropNote(n.id)"><Icon name="close" /></button>
      <b>{{ n.title }}</b><small v-if="n.body">{{ n.body }}</small>
      <div class="row"><button type="button" class="btn primary sm" @click="openOne(n)">{{ t('rd.note.open') }}</button></div>
    </div>
  </div>`,
};
