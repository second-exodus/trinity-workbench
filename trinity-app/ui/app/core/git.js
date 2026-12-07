import { reactive } from 'vue';
import { api } from './api.js';

/**
 * A · Git sichtbar (T-NAX6, engine/lib/git-view.js): the branch, what is not pushed, what is not committed, the changes
 * Trinity holds instead of committing them, and which kinds it commits on its own. One state for the whole page:
 * the chip in the head (GitChip), the save panels (ChangePanel: „Nicht dabei“), Einstellungen › Teilen.
 *
 *   git           { ready, repo, branch, upstream, ahead, dirty, pending, auto }
 *   loadGit()     ask again (after saving, every 20 s while the page is seen, when the window comes back)
 *   gitUi.open    '' | 'pending' | 'push': which dialog the chip shows
 */
export const git = reactive({ ready: false, repo: false, branch: '', upstream: '', ahead: [], dirty: [], pending: [], auto: {} });
export const gitUi = reactive({ open: '' });

let busy = null;
export function loadGit() {
  if (busy) return busy;
  busy = api.git().then(r => { Object.assign(git, { ahead: [], dirty: [], pending: [], auto: {}, ...r, ready: true }); })
    .catch(() => {}).finally(() => { busy = null; });
  return busy;
}
export function takeGit(r) { if (r && r.git) Object.assign(git, r.git, { ready: true }); }

let timer = 0;
export function watchGit() {
  if (timer) return;
  loadGit();
  timer = setInterval(() => { if (!document.hidden) loadGit(); }, 20000);
  window.addEventListener('focus', () => loadGit());
}
