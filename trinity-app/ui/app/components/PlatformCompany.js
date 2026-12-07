import { reactive, computed, onMounted } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform } from '../core/platform.js';
import { companyTheme } from '../core/company-design.js';
import { assetUrl } from '../core/design-parts.js';

/**
 * The company at the top of trinity-internal › Neuigkeiten (internal v2 Schritt 2, design
 * entwicklung/design/internal-community-v2.html, point 3): the company's cover (picture or video, contract 1.48), its
 * letter as the logo, its name and four numbers from the lists that exist (people, projects, shared contents, online —
 * left out while presence is off). The same head as a project's page (PlatformProjects.js: pfx-cover, pfx-head,
 * pfx-logo, pfx-stats). Only the admin sets or removes the cover (engine/lib/platform.js companyCoverSet).
 * With a company design (1.49, core/company-design.js) the head takes its logo and its accent instead of the letter
 * on the theme's colours.
 */
export default {
  setup() {
    const st = reactive({ c: null, busy: false, err: '' });
    async function load() { const r = await api.platformCompany().catch(() => null); st.c = r && r.ok ? r : null; }
    onMounted(load);
    const admin = computed(() => !!platform.url && (platform.auth === 'open' || !!(platform.me && platform.me.role === 'admin')));
    const title = computed(() => (st.c ? st.c.company || st.c.name : ''));
    const letter = computed(() => (title.value.trim()[0] || '·').toUpperCase());
    const pic = computed(() => (st.c && st.c.cover ? { video: st.c.cover.mime.startsWith('video/'), src: '/api/platform/company-cover?h=' + st.c.cover.hash } : null));
    const design = computed(() => companyTheme());
    const logo = computed(() => (design.value && design.value.images && design.value.images.logo ? assetUrl({ theme: 'company/' + design.value.id }, 'images', design.value.images.logo) : ''));
    const stats = computed(() => (st.c ? ['people', 'projects', 'items', 'online'].filter(k => st.c.counts[k] !== null && st.c.counts[k] !== undefined).map(k => ({ k, n: st.c.counts[k] })) : []));
    const fail = e => { st.err = ['type', 'big', 'not-admin'].includes(e) ? e : 'other:' + (e || ''); };
    async function pick(e) {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      st.busy = true; st.err = '';
      try {
        const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
        const r = await api.platformCompanyCoverSet({ mime: f.type, data });
        if (r.ok) await load(); else fail(r.error);
      } catch { fail('type'); } finally { st.busy = false; }
    }
    async function remove() {
      st.busy = true; st.err = '';
      try { const r = await api.platformCompanyCoverSet({ remove: true }); if (r.ok) await load(); else fail(r.error); } catch { fail('other'); } finally { st.busy = false; }
    }
    const errText = computed(() => (!st.err ? '' : st.err === 'type' || st.err === 'big' ? t('pfc.err') : st.err === 'not-admin' ? t('pfco.err.admin') : t('pfco.err', { e: st.err.slice(6) })));
    return { t, st, admin, title, letter, pic, stats, pick, remove, errText, design, logo };
  },
  template: `
  <section v-if="st.c" class="pfx pfx-k1 pco" :class="{ 'pco-design': design }" :aria-label="title">
    <div class="pfx-cover pfx-hero" :class="{ pic: pic }">
      <template v-if="pic"><video v-if="pic.video" class="pfx-pic" :src="pic.src" muted autoplay loop playsinline preload="metadata" tabindex="-1"></video><img v-else class="pfx-pic" :src="pic.src" alt=""></template>
    </div>
    <div class="pfx-head">
      <span class="pfx-logo" :class="{ 'pco-logo': logo }" aria-hidden="true"><img v-if="logo" :src="logo" alt=""><template v-else>{{ letter }}</template></span>
      <div class="pfx-t">
        <div class="eyebrow">{{ st.c.name }}</div>
        <h2>{{ title }}</h2>
        <p class="pco-say">{{ t('pfco.say') }}</p>
      </div>
      <div v-if="admin" class="pfx-acts">
        <label class="btn pfx-picbtn" :class="{ busy: st.busy }">{{ t(st.c.cover ? 'pfco.change' : 'pfco.add') }}<input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" :disabled="st.busy" @change="pick"></label>
        <button v-if="st.c.cover" type="button" class="link" :disabled="st.busy" @click="remove">{{ t('pfco.remove') }}</button>
      </div>
    </div>
    <p v-if="errText" class="err pfx-sentence" role="alert">{{ errText }}</p>
    <div class="pfx-stats">
      <div v-for="s in stats" :key="s.k"><b>{{ s.n }}</b><small>{{ t('pfco.stat.' + s.k) }}</small></div>
    </div>
  </section>`,
};
