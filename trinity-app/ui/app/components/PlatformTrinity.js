import { onMounted, onBeforeUnmount, watch } from 'vue';
import { t } from '../core/i18n.js';
import { chat, enterPlace, leavePlace } from '../core/chat.js';
import { platform } from '../core/platform.js';
import AiChat from './AiChat.js';

/**
 * Trinity in trinity-internal (design entwicklung/design/internal-trinity-chat.html, T4 Ich › Trinity, T5 Projekt ›
 * Trinity): the workbench's Trinity chat itself (AiChat, with its face, chats, voice, drawing board, cards), at a
 * place — scope "me" (the whole internal) or a project's id. Its chats are on the server and it runs there with the
 * Team-Topf of Trinity's rules (core/chat.js enterPlace). Without a pool the chat says who sets one up (F2). In the
 * workbench the person may pick their own connection too (T6): it runs here with the MCP tools, the chat is kept on the server.
 */
export default {
  components: { AiChat },
  props: { scope: { type: String, default: 'me' } },
  setup(props) {
    onMounted(() => enterPlace(props.scope, t('ptr.conn')));
    watch(() => props.scope, s => enterPlace(s, t('ptr.conn')));
    onBeforeUnmount(leavePlace);
    return { t, chat, platform };
  },
  template: `
  <div class="ptr">
    <p v-if="chat.ready && chat.place && !chat.place.pool && chat.cur.conn === 'team-topf'" class="ptr-nopool" role="status"><b>{{ t('ptr.nopool.h') }}</b> {{ t(platform.me && platform.me.role === 'admin' ? 'ptr.nopool.admin' : 'ptr.nopool') }}</p>
    <AiChat />
  </div>`,
};
