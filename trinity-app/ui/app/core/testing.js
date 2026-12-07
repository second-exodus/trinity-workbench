import { reactive } from 'vue';

/**
 * „Testing“ at the tabs of trinity-internal (T-8XPK; design entwicklung/design/testing-marker.html): a feature that was
 * approved recently carries a small „Testing“ at its tab for DAYS days after its approval, then it goes by itself.
 * Trinity ships the list (FEATURES: where the tab is, which tab, the day it was approved); the company's admin can
 * switch all markers off (internal › Einstellungen › Einrichtung; the server's /about then says testingMarkers: false,
 * screens/Platform.js puts it into testing.off). Shown by components/TestingMark.js.
 *
 * where: 'nav' — the tabs on the left of trinity-internal (core/platform.js PLATFORM_TABS)
 *        'project' — the tabs of a project (components/PlatformProjects.js)
 */
export const DAYS = 30;
export const FEATURES = [
  { id: 'werkraum', where: 'project', tab: 'werkraum', since: '2026-11-16' },   // the Absprache (werkraum-sichtbar)
  { id: 'files', where: 'project', tab: 'files', since: '2026-11-16' },         // Thema D, Dateiablage
  { id: 'docs', where: 'project', tab: 'docs', since: '2026-11-16' },           // F, Doku from the repo
  { id: 'repo', where: 'project', tab: 'repo', since: '2026-11-16' },           // F, reading and writing the repo
  { id: 'trinity', where: 'project', tab: 'trinity', since: '2026-11-12' },     // Trinity-Chat im Internal
];
export const testing = reactive({ off: false });

const dayOf = s => new Date(s + 'T00:00:00');
/** The marker of a tab, or null: { id, since, until } while the feature is younger than DAYS days. */
export function markerFor(where, tab, now = new Date()) {
  if (testing.off) return null;
  const f = FEATURES.find(x => x.where === where && x.tab === tab);
  if (!f) return null;
  const since = dayOf(f.since), until = new Date(since.getTime() + DAYS * 864e5);
  return now >= since && now < until ? { id: f.id, since, until } : null;
}
