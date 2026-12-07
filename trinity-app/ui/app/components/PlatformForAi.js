import { reactive, computed, ref } from 'vue';
import { t } from '../core/i18n.js';

/**
 * internal › Projekt › Übersicht, side column: „Für deine KI“ (design entwicklung/design/bereiche-v5-entwurf.html part
 * 4, 2026-11-24). A text to copy into another workbench: its AI then knows this project and reads it over Trinity's MCP
 * (trinity_internal, engine/lib/trinity-internal.js read: project, knowledge-search, board, chat — the calls as an AI
 * makes them). No key, token or address in it: every workbench reads the internal with its own sign-in.
 */
export default {
  name: 'PlatformForAi',
  props: { name: { type: String, required: true }, id: { type: String, required: true } },
  setup(props) {
    const st = reactive({ copied: false });
    const pre = ref(null);
    const call = args => JSON.stringify(args).replace(/,"/g, ', "').replace(/":/g, '": ');
    const text = computed(() => [
      t('pfx.ov.ai.head', { name: props.name, id: props.id }),
      t('pfx.ov.ai.tool'),
      '· ' + call({ do: 'project', id: props.id }) + ' — ' + t('pfx.ov.ai.project'),
      '· ' + call({ do: 'knowledge-search', project: props.id, q: '<' + t('pfx.ov.ai.word') + '>' }) + ' — ' + t('pfx.ov.ai.search'),
      '· ' + call({ do: 'board', id: props.id }) + ' — ' + t('pfx.ov.ai.board'),
      '· ' + call({ do: 'chat', id: props.id }) + ' — ' + t('pfx.ov.ai.chat'),
    ].join('\n'));
    let timer = 0;
    function done() { st.copied = true; clearTimeout(timer); timer = setTimeout(() => { st.copied = false; }, 1600); }
    // the clipboard inside the click; without it (no secure page, no permission) the text is selected to copy by hand
    function copy() {
      const select = () => { const r = document.createRange(); r.selectNodeContents(pre.value); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text.value).then(done, select); return; }
      } catch { /* below */ }
      select();
    }
    return { st, t, pre, text, copy };
  },
  template: `
  <div class="pfx-box pfo-ai" data-trinity="project.for-ai">
    <h4>{{ t('pfx.ov.ai.h') }}</h4>
    <p class="pfo-ai-text">{{ t('pfx.ov.ai.text', { name }) }}</p>
    <pre ref="pre" class="pfo-copy">{{ text }}</pre>
    <button type="button" class="btn sm pfo-copybtn" @click="copy">{{ st.copied ? t('pfx.ov.ai.copied') : t('pfx.ov.ai.copy') }}</button>
  </div>`,
};
