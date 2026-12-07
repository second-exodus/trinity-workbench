import { ref, reactive, computed, onMounted, onBeforeUnmount, watch, watchEffect } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { app } from '../core/store.js';
import { openConnection } from '../core/areas.js';
import { community, loadCommunity, takeFromFrame, loadNotes, countNotes, signedOutThere, openCommunity } from '../core/community.js';
import CommunitySettings from '../components/CommunitySettings.js';

/**
 * trinity-community under the app's head (S4b). The start page offers the browser link and embeds the community's
 * own pages (?rahmen=1: without their own head).
 *
 * Signing in there: the engine asks the community for a one-time ticket with this workbench's device key and the
 * frame gets it after # (engine/lib/community.js frame). The frame tells this page where it is and, on „Übernehmen“,
 * only which entry is meant; the workbench's own dialog does the rest (components/CommunityTake.js). Messages count
 * only from the frame itself and from the community's origin.
 *
 * S8b: Nachrichten are read and written here too (E10 A): the community's left bar has „Nachrichten“; the frame is a
 * device of its own with its own key in the browser's storage for the community's origin (approved once, like a new
 * browser). New messages are notes, so they count in the number at the tab.
 *
 * The gear opens the community's settings here (components/CommunitySettings.js, design einstellungen-je-bereich);
 * not connected, the part opens with „Nicht verbunden“ and its settings on Verbindung (E5).
 *
 * Direkt (design community-direkt.html): the frame fills everything under the head — no nav, no page head of its own;
 * „Im Browser öffnen“ sits in the head (App.js). Not signed in, this workbench asks the community for a waiting code
 * and hands it to the frame (#dc=…): signing in there confirms the workbench too (community S4c); the frame says
 * „signed-in“, the workbench takes its key and opens the page again, signed in. The code is asked for again when it
 * runs out (ten minutes).
 *
 * The look: the frame asks with „look?“ and gets the CSS variables this page's theme and design wrote onto <html>
 * (colours, fonts, head and side bar) and the mode; a change of the look here goes there again. A community without
 * this keeps its own look (trinity-community docs/aussehen.md).
 */
export default {
  components: { CommunitySettings },
  setup() {
    const frame = ref(null);
    const st = reactive({ src: '', allowed: null, error: '', here: '/', code: '', codeAt: 0 });
    let poll = null;
    const CODE_MS = 9 * 60 * 1000;
    // the waiting code of this workbench (not signed in): a new one when none is there or it is about to run out
    async function waitingCode() {
      if (st.code && Date.now() - st.codeAt < CODE_MS) return st.code;
      const r = await api.community('signin', { name: 'Workbench · ' + (app.projectName || 'Trinity') }).catch(() => null);
      st.code = r && r.ok && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(r.code) ? r.code : '';
      st.codeAt = Date.now();
      return st.code;
    }
    // ask whether the code was confirmed: right after the frame says so, and slowly while the page is open
    async function takeKey() {
      if (community.signedIn || !st.code) return;
      const d = await api.community('signin-done').catch(() => null);
      if (d && d.ok) { st.code = ''; await loadCommunity(); return; }
      // the code ran out before the sign-in (ten minutes): a new one, the frame opens again with it
      if (d && !d.waiting && Date.now() - st.codeAt > CODE_MS) { st.code = ''; build(); }
    }
    function startPoll() { stopPoll(); poll = setInterval(takeKey, 4000); }
    function stopPoll() { if (poll) clearInterval(poll); poll = null; }
    const origin = computed(() => { try { return new URL(community.url).origin; } catch { return ''; } });
    // the look for the frame: every custom property on <html> but --zoom (the frame is zoomed with this page already)
    function lookNow() {
      const s = document.documentElement.style, vars = {};
      for (let i = 0; i < s.length; i++) { const k = s[i]; if (k.startsWith('--') && k !== '--zoom') vars[k] = s.getPropertyValue(k).trim(); }
      return { vars, mode: document.documentElement.dataset.mode === 'light' ? 'light' : 'dark' };
    }
    let lastLook = '', lookTimer = 0;
    function sendLook(again) {
      const w = frame.value && frame.value.contentWindow;
      if (!w || !origin.value) return;
      const look = lookNow(), js = JSON.stringify(look);
      if (!again && js === lastLook) return;
      lastLook = js;
      w.postMessage({ source: 'trinity-workbench', type: 'look', ...look }, origin.value);
    }
    const lookWatch = new MutationObserver(() => { clearTimeout(lookTimer); lookTimer = setTimeout(() => sendLook(false), 150); });

    async function build() {
      if (!community.checked) await loadCommunity();
      if (!community.url) { st.src = ''; return; }
      const r = await api.communityGet('frame', { origin: location.origin }).catch(() => ({ ok: false, error: 'unreachable' }));
      if (!r.ok) { st.error = r.error || 'unreachable'; st.src = ''; return; }
      st.error = ''; st.allowed = r.allowed;
      if (r.allowed === false) { st.src = ''; return; }
      const p = community.path || '/';
      st.here = p;
      const code = !community.signedIn ? await waitingCode() : '';
      if (code) startPoll(); else stopPoll();
      st.src = community.url.replace(/\/+$/, '') + p + (p.includes('?') ? '&' : '?') + 'rahmen=1&wb=' + encodeURIComponent(location.origin) + (r.ticket ? '#rt=' + r.ticket : code ? '#dc=' + code : '');
    }
    function onMessage(e) {
      if (!frame.value || e.source !== frame.value.contentWindow || e.origin !== origin.value) return;
      const d = e.data;
      if (!d || d.source !== 'trinity-community') return;
      if (d.type === 'page' && typeof d.path === 'string' && d.path.startsWith('/')) { st.here = d.path; community.path = d.path; if (d.path.startsWith('/mitteilungen') || d.path.startsWith('/nachrichten')) setTimeout(loadNotes, 800); }   // S8: the list was opened there: the number at the tab follows; S8b: so was a conversation (its note is read then)
      takeFromFrame(d);
      // S8c: the frame's live numbers (its own stream): the number at the tab follows at once
      if (d.type === 'counts' && Number.isInteger(d.unseen) && d.unseen >= 0) countNotes(d.unseen);
      if (d.type === 'signed-out') signedOutThere();
      if (d.type === 'signed-in') takeKey();
      if (d.type === 'look?') sendLook(true);
    }
    onMounted(() => { window.addEventListener('message', onMessage); lookWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-mode'] }); build(); });
    onBeforeUnmount(() => { window.removeEventListener('message', onMessage); lookWatch.disconnect(); clearTimeout(lookTimer); stopPoll(); });
    // a link from outside (the share result, the overview): the frame opens that page
    watch(() => community.frameAt, build);
    watch(() => community.signedIn, build);
    watch(() => community.url, build);
    // not connected: nothing but the settings on Verbindung; they stay open once the address is connected
    const off = computed(() => community.checked && !community.url);
    watchEffect(() => { if (off.value && !community.settings) community.settings = 'connection'; });
    return { t, openCommunity, st, frame, community, openConnection, origin: location.origin };
  },
  template: `
  <section class="pf cmw">
    <CommunitySettings v-if="community.settings" />
    <div v-show="!community.settings" class="cmw-direct">
      <div v-if="st.allowed === false || st.error" class="cmw-problem">
        <p v-if="st.allowed === false" class="err" role="alert"><b>{{ t('cmw.frame.no') }}</b> <span>{{ t('cmw.frame.no.d', { origin }) }}</span></p>
        <p v-else class="err" role="alert"><b>{{ t('cn.cm.err.' + (['unreachable', 'not-connected'].includes(st.error) ? st.error : 'other')) }}</b></p>
        <button type="button" class="link" @click="openConnection('community')">{{ t('cmw.toConnection') }}</button>
      </div>
      <iframe v-if="st.src" ref="frame" class="cmw-frame" :src="st.src" :title="t('bar.community')" allow="publickey-credentials-get *" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>
    </div>
  </section>`,
};
