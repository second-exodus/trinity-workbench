import Platform from './screens/Platform.js';
import PlatformRing from './components/PlatformRing.js';
import PlatformCall from './components/PlatformCall.js';
import ChatWindow from './components/ChatWindow.js';
import { chat } from './core/chat.js';
import { sv } from './core/server-setup.js';

/**
 * trinity-internal in the browser (P4, design entwicklung/design/internal-im-browser.html): the platform server
 * serves this interface to a signed-in browser session (lib/bridge.js of the server). Only trinity-internal: no
 * workbench, no project, no community bar. Its head has the person's menu (PlatformMe: Mein Profil, Einstellungen,
 * Abmelden). What needs a project on a computer is off there (core/platform.js inBrowser).
 *
 * Calls are part of it: PlatformRing for a call that comes in, PlatformCall for the look before joining and the call
 * itself (bar and window). Without PlatformCall, „Anrufen“ only switched the camera on (2026-11-24). Not here:
 * PlatformAfter — keeping the summary writes into a project on a computer.
 * Server einrichten mit Trinity (1.65): the mini chat (ChatWindow) next to the slides, as in the workbench; Trinity runs
 * on the server there (core/chat.js place).
 */
export default {
  components: { Platform, PlatformRing, PlatformCall, ChatWindow },
  setup() { return { chat, sv }; },
  template: `
  <div class="shell browser-shell">
    <main class="main"><Platform /></main>
    <PlatformRing />
    <PlatformCall />
    <ChatWindow v-if="chat.mini && sv.flow.on && sv.flow.trinity" />
  </div>`,
};
