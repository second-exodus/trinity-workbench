import { shallowRef, reactive } from 'vue';
import { app, show } from './store.js';
import { openArea } from './areas.js';
import { look, ownDesign, useTheme, designPreview } from './look.js';
import { designKey, themeById } from './theme.js';
import { versions } from './design.js';
import { newDesignId, saveDesign } from './design-save.js';
import { t } from './i18n.js';

const clone = value => JSON.parse(JSON.stringify(value));
export const designWorkbench = shallowRef(null);
export const requestedDesign = shallowRef(null);

export function openDesignEditor(start) {
  requestedDesign.value = start;
  openArea('workbench', 'look');
}

export function startDesignWorkbench(options = {}) {
  if (designWorkbench.value) return;
  const initial = clone(options.design || look.design);
  const own = themeById(initial.theme);
  const version = versions(initial.type).find(item => item.id === initial.version);
  const name = options.name || own?.name || version?.name || t('dz.ver.' + initial.type + '.' + initial.version);
  const holder = reactive({ design: initial });
  const dirty = () => JSON.stringify(holder.design) !== JSON.stringify(initial);
  const session = reactive({
    holder, name, scope: options.scope || own?.scope || 'me', history: [], picking: false, saving: false, asking: false, error: '',
    put(design) {
      if (JSON.stringify(holder.design) === JSON.stringify(design)) return;
      if (session.history.length === 30) session.history.shift();
      session.history.push(holder.design);
      holder.design = ownDesign(design);
      designPreview.value = holder.design;
    },
    undo() {
      if (!session.history.length) return;
      holder.design = session.history.pop();
      designPreview.value = holder.design;
    },
    async finish() {
      if (session.saving) return;
      session.saving = true;
      session.error = '';
      try {
        let start;
        if (options.finish) start = await options.finish(holder.design, session.scope);
        else if (dirty()) {
          const id = own?.id || newDesignId(name);
          const key = designKey(session.scope, id);
          const source = own && { id: own.id, scope: own.scope };
          if (source && source.scope !== session.scope && themeById(key)) throw new Error('exists');
          const result = await saveDesign({ id, name, modes: own?.modes || ['light', 'dark'], design: holder.design, own, scope: session.scope, source });
          if (!result?.ok || result.error) throw new Error(result?.error || 'save');
          useTheme(key);
          start = { id: key };
        } else start = own ? { id: designKey(own.scope, own.id) } : { design: initial };
        close();
        openDesignEditor(start);
      } catch {
        session.error = t('ea.saveFail');
      } finally {
        session.saving = false;
      }
    },
    discard(confirmed = false) {
      if (session.saving) return;
      if (dirty() && !confirmed) {
        session.asking = true;
        return;
      }
      close();
      if (options.back) openDesignEditor(options.back);
    },
  });
  function close() {
    designPreview.value = null;
    designWorkbench.value = null;
  }
  designPreview.value = initial;
  designWorkbench.value = session;
  app.lookOpen = false;
  if (app.screen !== 'home') show('home');
}
