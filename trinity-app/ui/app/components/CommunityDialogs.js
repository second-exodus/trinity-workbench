import { t } from '../core/i18n.js';
import { openConnection } from '../core/areas.js';
import { community } from '../core/community.js';
import DialogShell from './DialogShell.js';
import CommunityShare from './CommunityShare.js';
import CommunityTake from './CommunityTake.js';

/**
 * CommunityDialogs — the dialogs of trinity-community over every page (S4b; mounted once in App.js): share
 * (CommunityShare), take and update (CommunityTake), and „Erst diese Workbench anmelden“ when someone wants to share
 * while the workbench is connected but not signed in.
 */
export default {
  components: { DialogShell, CommunityShare, CommunityTake },
  setup() {
    const toSettings = () => { community.signInAsk = false; openConnection('community'); };
    return { t, community, toSettings };
  },
  template: `
  <CommunityShare v-if="community.share" :key="community.share.kind + '/' + community.share.name" />
  <CommunityTake v-if="community.take" :key="'t' + (community.take.ids ? JSON.stringify(community.take) : community.take)" mode="take" />
  <CommunityTake v-if="community.update && !community.take" :key="'u' + community.update" mode="update" />
  <DialogShell v-if="community.signInAsk" :title="t('cmw.signin.title')" @close="community.signInAsk = false">
    <p class="p">{{ t('cmw.signin.d') }}</p>
    <template #foot>
      <button type="button" class="btn" @click="community.signInAsk = false">{{ t('cmw.cancel') }}</button>
      <button type="button" class="btn primary" @click="toSettings">{{ t('cmw.signin.go') }}</button>
    </template>
  </DialogShell>`,
};
