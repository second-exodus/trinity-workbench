import { ref, computed, onMounted, nextTick } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { tools, loadTools, toolOf, saveView } from '../core/tools.js';
import { frameFor } from '../core/blockframe.js';
import AiChat from './AiChat.js';
import ToolDock from './ToolDock.js';
import BlockPage from './BlockPage.js';

/**
 * A window of its own (engine/lib/windows.js opens the workbench with #win=<id>): only the part it shows — a Werkzeug
 * or a Konsolen-Board (the dock alone), an own page, a widget, the Trinity chat. Its title is the window's name (the
 * taskbar shows it; „immer im Vordergrund“ finds the window by it). It runs in a browser profile of its own, so what
 * it keeps in this browser (open tabs, the board's view) is its own and does not touch the workbench's.
 */
export default {
  components: { AiChat, ToolDock, BlockPage },
  setup() {
    const win = ref(null), err = ref(''), block = ref(null), part = ref('');
    const id = decodeURIComponent((location.hash.match(/^#win=([^&]+)/) || [])[1] || '');

    onMounted(async () => {
      let r; try { r = await (await fetch('/api/windows')).json(); } catch { r = null; }
      const w = r && (r.windows || []).find(x => x.id === id);
      if (!w) { err.value = t('win.err.missing'); document.title = 'Trinity'; return; }
      win.value = w; document.title = w.name;
      const { kind, id: sid } = w.shows;
      if (kind === 'tool' || kind === 'board') {
        await loadTools();
        const x = toolOf(sid);
        if (!x) { err.value = t('win.err.shows'); return; }
        if (x.locked) { err.value = t('tl.f.needsDev'); return; }
        if (x.kind === 'extern') { err.value = t('win.err.extern'); return; }
        tools.shown = true; tools.max = true;
        if (x.kind === 'board') {
          // the board with every running console that lies on it
          tools.view = 'board'; tools.board = x.id;
          for (const c of tools.running) if (!tools.open.includes(c) && (toolOf(c) || {}).kind === 'shell') tools.open.push(c);
          tools.fit++;
        } else {
          tools.view = 'tabs';
          if (!tools.open.includes(x.id)) tools.open = [x.id];
          tools.active = x.id;
        }
        saveView();
        part.value = 'dock';
        return;
      }
      if (kind === 'page' || kind === 'widget') {
        let o; try { o = await api.overview(30, false); } catch { o = null; }
        const b = o && (o.blocks || []).find(x => x.id === sid);
        if (!b || (kind === 'page' && !b.has.page)) { err.value = t('win.err.shows'); return; }
        block.value = b; part.value = kind;
        return;
      }
      part.value = kind;   // chat
    });

    // a widget fills its window; „open“ in it shows its page in the same window
    const widgetFrame = () => frameFor('w-' + block.value.id, block.value.html, block.value.needs, { max: () => innerHeight - 8, onOpen: () => { if (block.value.has.page) part.value = 'page'; } });
    const noop = () => {};
    return { t, win, err, part, block, widgetFrame, noop };
  },
  template: `
  <div class="win" :class="'win-' + part">
    <p v-if="err" class="win-err hintline" role="alert">{{ err }}</p>
    <ToolDock v-else-if="part === 'dock'" alone />
    <AiChat v-else-if="part === 'chat'" />
    <BlockPage v-else-if="part === 'page' && block" :block="block" @back="part = 'widget'" @edit="noop" />
    <iframe v-else-if="part === 'widget' && block" class="ov-frame win-widget" sandbox="allow-scripts" :data-frame="'w-' + block.id" :title="block.title" :srcdoc="widgetFrame()"></iframe>
  </div>`,
};
