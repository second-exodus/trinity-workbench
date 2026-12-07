import { reactive } from 'vue';
import { api } from './api.js';

/**
 * Text pages with sub-pages (T-DX9D step 2, design entwicklung/design/seiten-speicherort.html): one folder per page with
 * page.md, sub-pages are sub-folders (engine/lib/pages.js). Where a page lives: git (in the project) or local (only on
 * this machine); the id says it: "git:handbuch/einrichtung". The tab of a page in the workbench is "seite:<id>".
 * Used by the sidebar (components/NavPages.js) and the page itself (components/PageView.js).
 */
export const seiten = reactive({ tree: [], std: 'git', connected: false, internalReady: false, loaded: false, rev: 0 });

export async function loadSeiten() {
  try {
    const r = await api.seitenTree();
    if (r && r.ok !== false) Object.assign(seiten, { tree: r.tree || [], std: r.std || 'git', connected: !!r.connected, internalReady: !!r.internalReady, loaded: true });
  } catch { /* keep the last tree */ }
}

/** After a change: the tree new, and every open page knows (rev). */
export async function changed() { await loadSeiten(); seiten.rev++; }

/** The page with this id somewhere in the tree, with its parents. */
export function findSeite(id, list = seiten.tree, up = []) {
  for (const s of list) {
    if (s.id === id) return { s, up };
    const r = findSeite(id, s.children || [], [...up, s]);
    if (r) return r;
  }
  return null;
}

export const tabOf = id => 'seite:' + id;
export const idOfTab = tab => (String(tab).startsWith('seite:') ? String(tab).slice(6) : '');
export const whereOf = id => String(id).split(':')[0];
