import { computed, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { inbox, inboxUnread, watchInbox, loadInbox, readAllNotes } from '../core/notify.js';
import NotifyList from './NotifyList.js';

/**
 * trinity-internal › Ich › Mitteilungen (design trinity-design/screens/internal/mitteilungen.html, F1): the whole list
 * in full width — every filter, older entries on demand, „Alle gelesen“. The same store and list as the bell in the
 * head (core/notify.js, components/NotifyList.js); „Alle ansehen“ there leads here. Title and the line under it come
 * from the internal's head (screens/Platform.js, pf.tab.notes / pf.head.notes).
 */
export default {
  components: { NotifyList },
  setup() {
    watchInbox();
    onMounted(() => { inbox.views++; loadInbox(); });
    onBeforeUnmount(() => { inbox.views = Math.max(0, inbox.views - 1); });
    const n = computed(inboxUnread);
    return { t, n, readAllNotes };
  },
  template: `
  <div class="nt-page">
    <div class="nt-page-row">
      <span class="nt-page-n" role="status">{{ n ? t('nt.unread.n', { n }) : t('nt.unread.none') }}</span>
      <button type="button" class="link accent" data-anleitung="mitteilungen.read" :disabled="!n" @click="readAllNotes">{{ t('nt.allRead') }}</button>
    </div>
    <NotifyList :label="t('pf.tab.notes')" />
  </div>`,
};
