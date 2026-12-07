import { app, show, openSettings } from './store.js';
import { platform, platformOn } from './platform.js';
import { community } from './community.js';

/**
 * Einstellungen je Bereich (design entwicklung/design/einstellungen-je-bereich.html, decisions E1–E5 A/A/B/A/A):
 * the gear opens the settings of the part one is in — the Workbench (screens/Settings.js, app.settingsSection),
 * trinity-internal (components/PlatformSettings.js, platform.settings) or trinity-community
 * (components/CommunitySettings.js, community.settings). Every list closes its first group with
 * Aussehen and Sprachen: the same two pages, hung into all three lists (E3).
 *
 * A place is "<area>/<section>" (internal/connection, community/profile, workbench/keys) or a bare workbench section;
 * trinity_show (puzzle settings) and trinity_point (settings) open the same places (engine/lib/trinity-actions.js
 * SETTINGS keeps the list the engine checks against).
 */
export const AREAS = ['workbench', 'internal', 'community'];
// the pages every area shows (Aussehen, Sprachen): one source, three ways in
export const ALL = ['look', 'languages'];
// the old Einstellungen › Connectoren (id 'platform') moved to the connection of trinity-internal (E2)
const OLD = { platform: ['internal', 'connection'], connectors: ['internal', 'connection'] };

/** Which part the open screen belongs to. */
export const areaHere = () => (app.screen === 'platform' ? 'internal' : app.screen === 'community' ? 'community' : 'workbench');

/** Opens the settings of an area on a section ('' = where the gear would open them). */
export function openArea(area, section = '') {
  app.lookOpen = false;
  if (area === 'internal') {
    platform.settings = section || (platform.url ? 'news' : 'connection');
    if (app.screen !== 'platform') show('platform');
    return;
  }
  if (area === 'community') {
    community.settings = section || 'connection';
    if (app.screen !== 'community') show('community');
    return;
  }
  openSettings(section || 'intro');
}

/** A place as trinity_show / trinity_point name it: "internal/connection", "community/profile", "keys". */
export function openPlace(place) {
  const s = String(place || '');
  const [a, b] = s.includes('/') ? s.split('/', 2) : ['workbench', s];
  if (OLD[b] && a === 'workbench') return openArea(...OLD[b]);
  if (a === 'all') return openArea(areaHere(), b);
  return openArea(AREAS.includes(a) ? a : 'workbench', b);
}

/** The gear in the head: the settings of the part one is in; a part not connected opens its connection (E5). */
export function gear() {
  const area = areaHere();
  if (area === 'internal') return openArea('internal', platform.url ? 'news' : 'connection');
  if (area === 'community') return openArea('community', 'connection');
  return openSettings();
}

/** Whether the gear shows as on: settings of the part one is in are open. */
export const gearOn = () => app.screen === 'settings' || (app.screen === 'platform' && (!!platform.settings || !platformOn())) || (app.screen === 'community' && (!!community.settings || !community.url));

/** Aussehen or Sprachen in the area one is in (Aussehen → Sprachen stays in trinity-internal). */
export const openHere = section => openArea(areaHere(), section);

/** The connection of an area (the grey tab, „Anmelden“, hints that used to say Connectoren). */
export const openConnection = area => openArea(area, 'connection');
