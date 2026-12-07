import { reactive, watch } from 'vue';
import { api } from './api.js';
import { Theme, specOfTheme, designKey } from './theme.js';
import { lookOver } from './look.js';
import { areaHere } from './areas.js';
import { platform } from './platform.js';

/**
 * 1.49: the company design (Firmendesign) of trinity-internal. The admin sets it under Einstellungen › Aussehen of the
 * internal (components/PlatformCompanyDesign.js); the server keeps it, the engine keeps a copy (engine/lib/platform-design.js)
 * and lists it with the own designs as scope company. Inside the internal it is shown instead of the own look (core/look.js
 * lookOver, never saved); in the workbench it stands under „Meine Designs“ with the label „Firma“ and can be taken.
 */
export const companyDesign = reactive({ admin: false, connected: false, loaded: false, error: '' });

/** The company design as a theme (Theme.state.themes 'company/<id>'), or null. */
export const companyTheme = () => Object.values(Theme.state.themes).find(d => d && d.scope === 'company') || null;

let asking = null;
/** Ask the engine (which looks at the server when the design changed there) and take the answer in. */
export function loadCompanyDesign() {
  if (asking) return asking;
  asking = (async () => {
    try {
      const r = await api.platformCompanyDesign();
      companyDesign.admin = !!r.admin; companyDesign.connected = !!r.connected; companyDesign.error = r.ok === false ? r.error || 'server' : '';
      const now = companyTheme(), next = r.design || null;
      if ((now && now.hash) !== (next && next.hash) || (!!now !== !!next)) await Theme.reload();
    } catch { companyDesign.error = 'unreachable'; }
    companyDesign.loaded = true;
  })().finally(() => { asking = null; });
  return asking;
}

/** Started once by core/look.js: the internal shows the company design while one is there. */
export function initCompanyDesign() {
  watch(() => {
    const def = areaHere() === 'internal' ? companyTheme() : null;
    return def ? JSON.stringify({ ...specOfTheme(def), theme: designKey('company', def.id) }) : '';
  }, js => { lookOver.design = js ? JSON.parse(js) : null; }, { immediate: true });
  // entering the internal (and connecting) looks again: the admin may have changed it meanwhile
  watch(() => areaHere() === 'internal' && !!platform.url, on => { if (on) loadCompanyDesign(); }, { immediate: true });
}
