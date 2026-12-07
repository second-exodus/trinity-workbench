import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Own pages in the sidebar (designs entwicklung/design/seiten-pipeline.html, eigene-seiten-verwalten.html): a page of
 * the Übersicht with `nav: 'own'` shows in the section "Eigene Seiten" below Memory, not among the Übersicht's pages.
 * Brain and Memory hold only Trinity's own entries. Own folders (`folders`, page field `folder`) fold like Brain and Memory.
 * Same file as the Übersicht ({memory}/overview/pages.json, one's own in .cache/overview-me.json).
 * The tab of such a page is `page:<scope>:<id>` (screens/Home.js); a folder's key is `folder:<scope>:<id>`.
 * Used by the sidebar (Home.js) and Einstellungen › Eigene Seiten (components/SettingsPages.js).
 */
export const navPages = reactive({ team: [], me: [], folders: { team: [], me: [] }, taken: {}, files: { team: '', me: '' }, loaded: false, rev: 0 });

const SCOPES = ['team', 'me'];
const clone = x => JSON.parse(JSON.stringify(x));

function take(r, bump = true) {
  Object.assign(navPages, { team: r.pages.team || [], me: r.pages.me || [], folders: r.pages.folders || { team: [], me: [] }, taken: r.pages.taken || {}, files: r.pages.files || navPages.files, loaded: true });
  if (bump) navPages.rev++;
}

export async function loadNavPages() {
  try {
    const r = await api.overviewPageList();
    if (r.ok) take(r, false);
  } catch { /* keep the last list */ }
}

/** Save one list (team: one commit, never a push); folders left out stay as they are. */
async function save(scope, pages, folders) {
  const r = await api.overviewPages(scope, pages, scope === 'team', folders);
  if (!r.ok) return { ok: false, error: r.error || '' };
  take(r);
  return { ok: true, committed: !!r.committed };
}

const parse = key => { const [kind, scope, ...rest] = String(key).split(':'); return { kind, scope, id: rest.join(':') }; };
const pagesOf = scope => clone(scope === 'me' ? navPages.me : navPages.team);
const foldersOf = scope => clone(navPages.folders[scope] || []);
const folderIds = () => new Set(SCOPES.flatMap(s => (navPages.folders[s] || []).map(f => f.id)));

/** The own pages of the sidebar, team first. */
export const ownPages = () => [
  ...navPages.team.filter(p => p.nav).map(p => ({ key: 'page:team:' + p.id, scope: 'team', p })),
  ...navPages.me.filter(p => p.nav).map(p => ({ key: 'page:me:' + p.id, scope: 'me', p })),
];

/** Folders with their pages, then the pages without a folder (a folder that is gone counts as none). */
export function navTree() {
  const pages = ownPages();
  const known = folderIds();
  const folders = SCOPES.flatMap(scope => (navPages.folders[scope] || []).map(f => ({ key: 'folder:' + scope + ':' + f.id, scope, f, pages: pages.filter(x => x.p.folder === f.id) })));
  return { folders, loose: pages.filter(x => !x.p.folder || !known.has(x.p.folder)) };
}

/** Find a page or folder by key. */
export function byKey(key) {
  const k = parse(key);
  if (k.kind === 'page') { const p = (k.scope === 'me' ? navPages.me : navPages.team).find(x => x.id === k.id); return p ? { ...k, p } : null; }
  if (k.kind === 'folder') { const f = (navPages.folders[k.scope] || []).find(x => x.id === k.id); return f ? { ...k, f } : null; }
  return null;
}

/** A new empty own page (optionally in a folder); returns its tab key. */
export async function addNavPage(g, name, scope, folder = '') {
  const list = pagesOf(scope);
  const id = 'seite-' + Date.now().toString(36);
  list.push({ id, name, nav: 'own', ...(folder ? { folder } : {}), items: [] });
  const r = await save(scope, list);
  if (!r.ok) return r;
  // cleanPages may have changed the id (slug): the new page is the last of its list
  const made = (scope === 'me' ? navPages.me : navPages.team).slice(-1)[0];
  return { ok: true, key: 'page:' + scope + ':' + made.id, committed: r.committed };
}

/** A new own folder; returns its key. */
export async function addFolder(name, scope) {
  const folders = foldersOf(scope);
  folders.push({ id: 'ordner-' + Date.now().toString(36), name });
  const r = await save(scope, pagesOf(scope), folders);
  if (!r.ok) return r;
  const made = navPages.folders[scope].slice(-1)[0];
  return { ok: true, key: 'folder:' + scope + ':' + made.id };
}

/** Change a page: name, nav ('' = back among the Übersicht's pages, leaves its folder), folder ('' = none). */
export async function setPage(key, patch) {
  const k = parse(key);
  const list = pagesOf(k.scope);
  const p = list.find(x => x.id === k.id);
  if (!p) return { ok: false, error: 'missing' };
  if (patch.name !== undefined) p.name = String(patch.name).trim() || p.name;
  if (patch.nav !== undefined) { if (patch.nav) p.nav = 'own'; else { delete p.nav; delete p.folder; } }
  if (patch.folder !== undefined) { if (patch.folder) p.folder = patch.folder; else delete p.folder; }
  return save(k.scope, list);
}

/** Rename a folder. */
export async function renameFolder(key, name) {
  const k = parse(key);
  const folders = foldersOf(k.scope);
  const f = folders.find(x => x.id === k.id);
  if (!f || !String(name).trim()) return { ok: false };
  f.name = String(name).trim();
  return save(k.scope, pagesOf(k.scope), folders);
}

/** Remove a page (team: one commit; a page taken from trinity-internal loses its note in taken.json, engine). */
export async function removeNavPage(key) {
  const k = parse(key);
  return save(k.scope, pagesOf(k.scope).filter(x => x.id !== k.id));
}

/** Remove a folder: its pages stay (without folder) or go with it. */
export async function removeFolder(key, withPages) {
  const k = parse(key);
  for (const scope of SCOPES) {
    const list = pagesOf(scope);
    if (!list.some(p => p.folder === k.id) && scope !== k.scope) continue;
    const next = withPages ? list.filter(p => p.folder !== k.id) : list.map(p => { if (p.folder === k.id) delete p.folder; return p; });
    const r = await save(scope, next, scope === k.scope ? foldersOf(scope).filter(f => f.id !== k.id) : undefined);
    if (!r.ok) return r;
  }
  return { ok: true };
}

/** Team ↔ only me: the page leaves one list and joins the other (Team → only me: gone for everyone else). Returns the new key. */
export async function setScope(key, to) {
  const k = parse(key);
  if (k.scope === to) return { ok: true, key };
  const from = pagesOf(k.scope);
  const p = from.find(x => x.id === k.id);
  if (!p) return { ok: false, error: 'missing' };
  const into = pagesOf(to);
  into.push(p);
  const a = await save(to, into);
  if (!a.ok) return a;
  const made = (to === 'me' ? navPages.me : navPages.team).slice(-1)[0];
  const b = await save(k.scope, from.filter(x => x.id !== k.id));
  return b.ok ? { ok: true, key: 'page:' + to + ':' + made.id } : b;
}

/**
 * Drag and drop of a page: into a folder ('' = none), placed before another page of the same list
 * (before = page key) or at the end of that folder's pages.
 */
export async function movePage(key, { folder = '', before = '' } = {}) {
  const k = parse(key);
  const list = pagesOf(k.scope);
  const at = list.findIndex(x => x.id === k.id);
  if (at < 0) return { ok: false };
  const [p] = list.splice(at, 1);
  if (folder) p.folder = folder; else delete p.folder;
  const b = before ? parse(before) : null;
  let to = b && b.scope === k.scope ? list.findIndex(x => x.id === b.id) : -1;
  if (to < 0) {
    // after the last page in the same place (same folder, own pages), else at the end
    const same = list.map((x, i) => (x.nav && (x.folder || '') === folder ? i : -1)).filter(i => i >= 0);
    to = same.length ? same[same.length - 1] + 1 : list.length;
  }
  list.splice(to, 0, p);
  return save(k.scope, list);
}

/** Drag and drop of a folder: before another folder of the same list, or at the end. */
export async function moveFolder(key, before = '') {
  const k = parse(key);
  const folders = foldersOf(k.scope);
  const at = folders.findIndex(x => x.id === k.id);
  if (at < 0) return { ok: false };
  const [f] = folders.splice(at, 1);
  const b = before ? parse(before) : null;
  const to = b && b.scope === k.scope ? folders.findIndex(x => x.id === b.id) : -1;
  folders.splice(to < 0 ? folders.length : to, 0, f);
  return save(k.scope, pagesOf(k.scope), folders);
}
