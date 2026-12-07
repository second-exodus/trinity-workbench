import { reactive } from 'vue';
import { load, store } from './storage.js';
import { api } from './api.js';

/**
 * trinity-internal: what the platform screen remembers. With a server connected
 * (Einstellungen › Connectoren, the address is per person in personal.json) the platform
 * shows real data; without one it can run as a preview with example data — whether the
 * preview is on is a per-person choice, like the sidebar folds.
 */

const PREVIEW_KEY = 'trinity-platform-preview-v1';

// the platform's own tabs, in this order (screens/Platform.js); the first is where the platform opens: Entdecken since
// 2026-11-24 (design verknuepfen-entdecken, part 2), Neuigkeiten before
export const PLATFORM_TABS = ['discover', 'news', 'suites', 'projects', 'people', 'chat', 'calendar', 'runners'];

export const platform = reactive({
  agentRun: '',      // 1.62: a run of Internal to open on its results (the bell, core/notify.js; components/PlatformAgentRuns.js)
  preview: !!load(PREVIEW_KEY, false),
  tab: PLATFORM_TABS[0],
  organization: '',
  settings: '',
  privacy: null,   // what the company switched on (GET /privacy); null: not known yet  // the platform's own settings are open on this part ('' = closed; components/PlatformSettings.js)
  project: '',   // the open project on the Projekte tab ('' = the list)
  projectTab: 'over',  // the tab of the open project (kept by components/PlatformProjects.js, so markFrom knows it)
  projectBack: '',     // set by backFrom: the tab the project opens on when one comes back to it, once
  item: '',      // the open item, shown as its own page (kind/name, '' = none)
  itemSettings: '',  // the part of the platform's settings it was opened from ('' = from a tab)
  share: '',     // the share screen of this project: '' | single | suite | template (components/PlatformShare.js)
  sharePick: '', // a puzzle opening the suite form from its own page
  shareFiles: [], // pictures or videos laid on „Teile den ersten Inhalt“ (PlatformFirstPost): the share screen attaches them to the puzzle one picks
  take: '',      // the take-over screen for this item id ('' = none; components/PlatformTake.js)
  kind: '',      // Entdecken opens filtered to this kind once ("+ Seite hinzufügen › Aus trinity-internal": pages)
  navTo: '',     // "own" when "+ Seite hinzufügen › Aus trinity-internal" opened it: the page goes under "Eigene Seiten"
  review: 0,     // how many submissions wait for this person to decide (the platform's settings › Neuigkeiten, components/PlatformStart.js)
  person: '',    // the open profile on the Personen tab ('' = everyone; components/PlatformPerson.js)
  people: 'all', // the view on the Personen tab: all | cares | team (the hand-overs, components/PlatformPeople.js)
  meeting: '',   // the meeting the calendar opens (components/PlatformCalendar.js)
  plan: null,    // a meeting to plan: { project, channel } or { attendees } (the calendar opens its form with it)
  conv: null,    // the conversation the Chat tab opens: { id, channel } or { dm } (components/PlatformInbox.js)
  jump: '',      // a message the open conversation scrolls to once (a Mitteilung opened, core/notify.js)
  handTo: '',    // a profile's "Aufgabe übergeben": whom the hand-over form opens for
  handIn: [],    // hand-overs to this person still open: Übersicht › Hinweise and the dot at „trinity-internal“ (loadHandIns)
  url: '',       // the connected server ('' = none)
  me: null,      // who one is there ({ id, name, role }), null = not signed in (person above is the open profile)
  auth: '',      // how one signs in there: open | invite | oidc (1.61: the first of ways)
  ways: [],      // 1.61: every way the platform allows (an admin ticks them), in order
  domains: [],   // 1.61: the company addresses for the company account, without @
  title: '',     // 1.61: the platform's own name (About.name)
  name: '',      // the name git knows, offered when joining
  from: null,    // where a profile or Übernehmen was opened from (design standard B): markFrom / backFrom
  takeName: '',  // the name of what Übernehmen takes, known before its plan has loaded (the title stands at once)
});

/**
 * Where a sub-page of the platform was opened from (design standard B, „Zurück nennt, woher man kam“): the opener
 * calls markFrom(its own name) before it opens a profile or Übernehmen; Zurück shows „‹ name“ and backFrom() puts the
 * platform back as it was (tab, open project, profile, conversation, item overlay). Without an origin the caller's
 * fallback runs (back to the list) and the link names the list.
 */
export function markFrom(label) {
  platform.from = { label, tab: platform.tab, project: platform.project, projectTab: platform.projectTab, person: platform.person, people: platform.people, item: platform.item, conv: platform.conv, take: platform.take, takeName: platform.takeName };
}
export function backFrom(fallback) {
  const f = platform.from;
  platform.from = null;
  if (!f) { if (fallback) fallback(); return; }
  Object.assign(platform, { tab: f.tab, project: f.project, projectBack: f.project ? f.projectTab : '', person: f.person, people: f.people, item: f.item, conv: f.conv, take: f.take || '', takeName: f.takeName || '', share: '' });
}

// people as faces (design standard C): the tone comes from a person's id, but some lists only know names
// (a project's people) — idOf(name) finds the id once the people are loaded (screens/Platform.js loads them).
// 1.33: their profile pictures too (photos: id → hash); Avatar and the big faces show them instead of the initials.
const faces = reactive({ byName: {}, photos: {}, me: null, loaded: false });
export async function loadFaces() {
  if (faces.loaded) return;
  faces.loaded = true;
  try {
    const r = await api.platformPeople();
    const m = {}, ph = {};
    for (const p of r.people || []) { m[p.name] = p.id; if (p.photo && p.photo.hash) ph[p.id] = p.photo.hash; }
    if (r.me && r.me.photo && r.me.photo.hash) ph[r.me.id] = r.me.photo.hash;
    faces.byName = m; faces.photos = ph; faces.me = r.me || null;
  } catch { faces.loaded = false; }
}
/** 1.34: oneself as the platform knows one (id, name, displayName, handle, photo), for "Angemeldet als"; null before loading. */
export const myFace = () => faces.me;
/** After one's own name or picture changed: everyone's faces again. */
export function reloadFaces() { faces.loaded = false; return loadFaces(); }
/** 1.33: the address of a person's picture ('' without one); the hash makes a new picture a new address. */
export function photoUrl(id, hash) {
  const h = hash || (id ? faces.photos[id] : '');
  return h ? '/api/platform/person-photo?' + new URLSearchParams({ id: String(id), h: String(h) }) : '';
}
export const idOf = name => faces.byName[name] || name;
export const nameOfPerson = id => Object.keys(faces.byName).find(n => faces.byName[n] === id) || '';

export async function loadConnection() {
  try {
    const c = await api.platformConnection();
    Object.assign(platform, { url: c.url || '', me: c.person || null, auth: c.auth || '', ways: c.ways || (c.auth ? [c.auth] : []), domains: c.domains || [], title: c.title || '', name: c.name || '' });
  } catch { platform.url = ''; }
}
const firstConnection = loadConnection();

/** The open hand-overs to me, every minute while a server is connected (not in the preview: its people are examples). */
export async function loadHandIns() {
  if (!platform.url || !platform.me) { platform.handIn = []; return; }
  try { const h = await api.handovers(); platform.handIn = h.ok ? (h.incoming || []).filter(x => x.state === 'open') : []; } catch { /* keep the last list */ }
}
let handTimer = null;
export function watchHandIns() {
  if (handTimer) return;
  firstConnection.then(loadHandIns);
  handTimer = setInterval(loadHandIns, 60 * 1000);
}
/** Open a hand-over: trinity-internal › Personen › Team. */
export function openHandIns() { Object.assign(platform, { tab: 'people', people: 'team', person: '' }); }

export function setPreview(on) { platform.preview = !!on; store(PREVIEW_KEY, !!on); }

/** A1: the address of a picture or video of a shared version (the workbench fetches it from the server once). */
export const mediaUrl = (id, v, m) => '/api/platform/media?' + new URLSearchParams({ id, v: String(v), file: m.file });
/** For a card: the small preview picture when the version has one (1.19), else the file itself. */
/** A project's overview picture (1.29); the hash makes a new picture a new address. */
export const projectCoverUrl = p => '/api/platform/project-cover?' + new URLSearchParams({ id: p.local ? 'local' : p.id, h: String(p.cover.hash) });
export const thumbUrl = (id, v, m) => mediaUrl(id, v, m.thumb || m);

/**
 * A1 (1.19): a small preview of one picture or video, drawn here in the browser (no image library in the workbench or
 * on the server): at most 480 px on its long side, webp (jpeg on the theme's surface where the browser cannot write webp);
 * a video gives its picture at 0.1 s. An optional crop uses source pixels. Resolves to { ext, data (base64) } or null (it could not be drawn).
 */
const THUMB_PX = 480;
export function makeThumb(url, type, crop) {
  return new Promise(settle => {
    const done = v => { clearTimeout(timer); settle(v); };
    const timer = setTimeout(() => done(null), 15000);
    const draw = (el, w, h) => {
      try {
        if (!w || !h) return done(null);
        const { x, y, width, height } = crop || { x: 0, y: 0, width: w, height: h };
        const k = Math.min(1, THUMB_PX / Math.max(width, height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(width * k)); c.height = Math.max(1, Math.round(height * k));
        const g = c.getContext('2d');
        g.drawImage(el, x, y, width, height, 0, 0, c.width, c.height);
        let out = c.toDataURL('image/webp', 0.8);
        let ext = 'webp';
        if (!out.startsWith('data:image/webp')) {
          // jpeg has no transparency: the ground of the cards (the theme's surface), not black
          const ground = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
          if (ground) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = ground; g.fillRect(0, 0, c.width, c.height); }
          out = c.toDataURL('image/jpeg', 0.8); ext = 'jpg';
        }
        done({ ext, data: out.slice(out.indexOf(',') + 1) });
      } catch { done(null); }
    };
    if (type === 'video') {
      const v = document.createElement('video');
      v.muted = true; v.preload = 'auto'; v.playsInline = true;
      v.onloadeddata = () => { v.currentTime = Math.min(0.1, (v.duration || 1) / 2); };
      v.onseeked = () => draw(v, v.videoWidth, v.videoHeight);
      v.onerror = () => done(null);
      v.src = url;
    } else {
      const i = new Image();
      i.decoding = 'async';
      i.onload = () => draw(i, i.naturalWidth || 480, i.naturalHeight || 480);
      i.onerror = () => done(null);
      i.src = url;
    }
  });
}

/** Is trinity-internal there at all: a connected server or the preview. */
export const platformOn = () => !!platform.url || platform.preview;
/** P4: this interface runs in a browser, served by the platform server (no workbench, no project on this computer). */
export const inBrowser = () => typeof window !== 'undefined' && !!window.TRINITY_BROWSER;
/** P4: the server's base path in the browser ('' in the workbench). */
export const browserBase = () => (inBrowser() ? String(window.TRINITY_BROWSER.base || '') : '');
/** The Workbench for one's own computer: the newest Trinity.zip of the public release repo (since 2026-11-25). The
 *  internal in the browser offers it in the person's menu, so someone without a workbench can get one. */
export const WORKBENCH_DOWNLOAD = 'https://github.com/second-exodus/trinity-workbench/releases/latest/download/Trinity.zip';
/**
 * The Runner-Paket (engine/pack-runner.js, docs/agent-laeufe.md › Runner): one archive per system with Node inside,
 * unpacked into a folder of its own, then config.cmd / ./config.sh. Its own release line in the release repo
 * („runner-v…“, not „latest“ — that stays Trinity.zip's); a new runner release changes RUNNER_RELEASE.
 */
export const RUNNER_RELEASE = 'runner-v2026.11.25';
export const RUNNER_DOWNLOADS = [
  { id: 'win-x64', label: 'Windows x64', file: 'trinity-runner-win-x64.zip', win: true },
  { id: 'win-arm64', label: 'Windows ARM', file: 'trinity-runner-win-arm64.zip', win: true },
  { id: 'darwin-arm64', label: 'macOS Apple Silicon', file: 'trinity-runner-darwin-arm64.tar.gz' },
  { id: 'darwin-x64', label: 'macOS Intel', file: 'trinity-runner-darwin-x64.tar.gz' },
  { id: 'linux-x64', label: 'Linux x64', file: 'trinity-runner-linux-x64.tar.gz' },
  { id: 'linux-arm64', label: 'Linux ARM', file: 'trinity-runner-linux-arm64.tar.gz' },
];
export const runnerDownload = file => `https://github.com/second-exodus/trinity-workbench/releases/download/${RUNNER_RELEASE}/${file}`;
/** The command of a runner code (server: node trinity.js runner setup <url> --code …) for the Runner-Paket. */
export const packageCommand = (command, win) => (/^node trinity\.js runner setup /.test(String(command || '')) ? String(command).replace(/^node trinity\.js runner setup /, win ? 'config.cmd ' : './config.sh ') : '');
/**
 * Teilen: a link that opens the internal in the browser on a puzzle (#i=<id>) or a project (#p=<id>) — the server's
 * address, so it works for colleagues too (the workbench knows it as platform.url).
 */
export function shareLink(kind, id) {
  const base = inBrowser() ? location.origin + browserBase() : String(platform.url || '').replace(/\/+$/, '');
  return base + '/app/#' + (kind === 'project' ? 'p' : 'i') + '=' + encodeURIComponent(id);
}
/**
 * „Im Repo ansehen“ (S2): the puzzle's folder in the repo at exactly this version (origin of a version: repo, commit,
 * path), on GitHub, GitLab, Bitbucket and Azure DevOps; elsewhere the repo's start page.
 */
export function repoFolder(origin) {
  const repo = String((origin && origin.repo) || '').replace(/\/+$/, '').replace(/\.git$/, '');
  if (!/^https?:\/\//.test(repo)) return '';
  const commit = String(origin.commit || '');
  const p = String(origin.path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!commit) return repo;
  const enc = p.split('/').map(encodeURIComponent).join('/');
  if (/dev\.azure\.com|visualstudio\.com/.test(repo)) return `${repo}?path=/${enc}&version=GC${encodeURIComponent(commit)}`;
  if (/github\.com/.test(repo)) return `${repo}/tree/${encodeURIComponent(commit)}/${enc}`;
  if (/gitlab\./.test(repo)) return `${repo}/-/tree/${encodeURIComponent(commit)}/${enc}`;
  if (/bitbucket\.org/.test(repo)) return `${repo}/src/${encodeURIComponent(commit)}/${enc}`;
  return repo;
}
/** Such a link on opening: the internal shows the puzzle or the project. True when there was one. */
export function openLink() {
  const m = /^#(i|p)=(.+)$/.exec(location.hash || '');
  if (!m) return false;
  const id = decodeURIComponent(m[2]);
  history.replaceState(null, '', location.pathname + location.search);
  if (m[1] === 'i') platform.item = id; else { platform.tab = 'projects'; platform.project = id; platform.item = ''; }
  return true;
}
