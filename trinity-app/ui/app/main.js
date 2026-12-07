import { createApp } from 'vue';
import { Theme } from './core/theme.js';
import { Design } from './core/design.js';
import { I18n } from './core/i18n.js';
import { initLook, look, loadLookFile } from './core/look.js';
import { initScreen } from './core/screen.js';
import { app, refresh, openApp, initSetup } from './core/store.js';
import { openConnection } from './core/areas.js';
import { api } from './core/api.js';
import App from './App.js';
import { startLive, restoreAfterReload } from './core/live.js';
import { openLink } from './core/platform.js';
import { show } from './core/store.js';
import { setMdTranslator } from './core/markdown.js';
import { loadSounds } from './core/sounds.js';

// P4: served by the platform server to a browser session (its lib/bridge.js sets window.TRINITY_BROWSER): every call
// goes below the server's base path, and a call that changes something says it comes from this page
// (X-Trinity-Browser: 1 — the server refuses changing calls without it)
const BROWSER = typeof window !== 'undefined' && window.TRINITY_BROWSER ? window.TRINITY_BROWSER : null;
if (BROWSER) {
  const base = String(BROWSER.base || '');
  const fix = u => (typeof u === 'string' && (u.startsWith('/api/') || u.startsWith('/locales/')) ? base + u : u);
  const plain = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    if (method !== 'GET' && method !== 'HEAD') headers.set('x-trinity-browser', '1');
    return plain(fix(input), { ...init, headers, credentials: 'same-origin' });
  };
  const ES = window.EventSource;
  if (ES) { const Wrapped = function (u, o) { return new ES(fix(u), o); }; Wrapped.prototype = ES.prototype; window.EventSource = Wrapped; }
}

// the Markdown renderer has no texts of its own; its captions (a Mermaid diagram) follow the app's language
setMdTranslator(I18n.t);

// Colors and texts first, then the project, then the first screen (opening rules in store.js).
/** Waits until the fonts of the chosen design are there — at most 1.5 s, then it goes on without them. */
async function fontsReady() {
  const cs = getComputedStyle(document.documentElement);
  const first = v => cs.getPropertyValue(v).split(',')[0].trim();
  const loads = ['--font-display', '--font-body', '--font-mono'].map(first).filter(Boolean).map(f => document.fonts.load('400 1em ' + f).catch(() => null));
  await Promise.race([Promise.all(loads), new Promise(r => setTimeout(r, 1500))]);
}

// What the first screen needs, side by side: colours (theme, design), the project (/api/state) and the person's
// look file. They do not wait on each other; only the language needs the last two.
async function basics() {
  await Promise.all([Theme.init().then(() => Design.init(Theme)), refresh(), loadLookFile()]);
  const lang = app.server?.lang || (navigator.language || 'en').slice(0, 2);
  await I18n.init(look.lang || lang, I18n.state.work);
  return lang;
}

async function start() {
  initScreen();
  if (BROWSER) {
    document.documentElement.classList.add('browser-page');
    const lang = await basics();
    initLook(lang);
    app.splash = false;
    openLink();   // a shared link (#i= a puzzle, #p= a project)
    await fontsReady();
    // loaded only here: the workbench itself does not need it (core/lazy.js)
    const { default: BrowserApp } = await import('./BrowserApp.js');
    createApp(BrowserApp).mount('#app');
    return;
  }
  // the Installer on a server (engine/lib/installer.js): without the cookie of the link nothing opens, only what to do
  const gate = await fetch('/api/installer', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (gate && gate.installer && !gate.in) {
    app.splash = false;
    // no look without /api/…: the browser's own colours and font (.inst-bare)
    document.documentElement.dataset.mode = 'light';
    document.documentElement.classList.add('inst-page');
    const box = document.getElementById('app');
    box.innerHTML = '<div class="inst-bare" role="alert"><h2></h2><p></p></div>';
    box.querySelector('h2').textContent = gate.h || ''; box.querySelector('p').textContent = gate.p || '';
    return;
  }
  // Setup v3: the detection decides the first screen (core/setup3.js, engine/lib/setup-detect.js); asked right away,
  // it runs on the server while the page loads colours, project and language
  const detecting = api.setupDetect().catch(() => null);
  const lang = await basics();   // the person's look file comes before language and colours are applied
  initLook(lang);
  if (app.server) {
    initSetup();
    app.detect = await detecting;
    // Install-Bench: what the own server says, before the first screen is chosen
    // the Installer: no wordmark animation, straight at „Wie einrichten?“ (screens/Installer.js)
    if (app.server.bench === 'server') { app.splash = false; try { app.bench = await api.bench(); } catch { app.bench = null; } }
    openApp();
    restoreAfterReload();
    // ui.js --live (Einstellungen › Live): open straight on the Live screen
    if (location.hash === '#live') { app.splash = false; app.screen = 'live'; history.replaceState(null, '', location.pathname); }
    // an invitation link (the server's page): address and code are filled in, connecting stays the person's click
    // a shared link (#i= a puzzle, #p= a project): straight into the internal
    if (openLink()) { app.splash = false; show('platform'); }
    if (location.hash.startsWith('#einladung=')) {
      const q = new URLSearchParams(location.hash.slice(1));
      app.invitation = { url: q.get('einladung') || '', code: q.get('code') || '' };
      history.replaceState(null, '', location.pathname);
      app.splash = false;
      openConnection('internal');
    }
  }
  await fontsReady();   // no first frame in fallback fonts that then jumps (logo, welcome)
  // Trinity frei (engine/lib/roam.js): her small window shows only her face and her speech bubble
  if (location.hash === '#frei') { document.documentElement.classList.add('frei-page'); createApp((await import('./components/RoamView.js')).default).mount('#app'); startLive(() => {}); return; }
  // the Fokus timer in its own small window (Fokus › Einstellungen › Anzeige): only the ring, the time and the buttons
  if (location.hash === '#fokus') { document.documentElement.classList.add('fokus-page'); createApp((await import('./components/FocusWindow.js')).default).mount('#app'); startLive(() => {}); return; }
  // a window of its own (Einstellungen › Fenster, engine/lib/windows.js): only the part it shows
  if (location.hash.startsWith('#win=')) { document.documentElement.classList.add('win-page'); createApp((await import('./components/WinView.js')).default).mount('#app'); startLive(refresh); return; }
  loadSounds();   // sounds for moments on or off, „Nicht stören“ (core/sounds.js)
  createApp(App).mount('#app');
  startLive(refresh);
}

start().catch(err => {
  document.documentElement.dataset.mode = 'light';
  document.getElementById('app').textContent = String(err);
});
