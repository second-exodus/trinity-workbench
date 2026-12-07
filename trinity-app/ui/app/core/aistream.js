import { api } from './api.js';
import { t } from './i18n.js';

/**
 * One answer of Trinity the way the Trinity chat shows it (core/chat.js, components/AiChat.js) — for every chat of the
 * workbench, so none goes quiet: Block bauen, Karten, Call-Erweiterungen (BlockChat.js), Agents (AgentChat.js), Seiten
 * (PageAi.js), Themes (ThemeChat.js), Puzzle-Bilder (PuzzleImageBuild.js), the test in Einstellungen › KI.
 *
 *   const s = follow(answer)          answer: a reactive message; it gets content, asks, phase, error (and until)
 *   await api.aiChat(body, s.on, signal); s.end()   open questions count as cancelled when the answer is over
 *   askOf(e)                          one of her questions (event ask) as the card shows it — the chat uses it too
 *   answerAsk(a, option)              the person's answer: „Erlauben“, „Für diesen Chat erlauben“, „Ablehnen“
 *   errorText(m)                      the error in words (ai.err.<code>), the detail in brackets
 *
 * Why (2026-11-24): these chats knew only text, done and error. A question „Darf ich?“ reached nobody, so the tool
 * call waited and ended as declined, and while she worked nothing showed it. Now they show the same cards (AiAsk.js),
 * the same working sign (WorkRoll.js) and the same errors as the Trinity chat.
 */

export const askOf = e => ({ id: e.id, title: e.title, kind: e.kind, paths: e.paths || [], input: e.input || '', command: !!e.command,
  options: e.options || [], answer: '', call: e.call || '', created: !!e.created, diff: !!e.diff, status: '',
  ...(typeof e.full === 'string' ? { full: e.full, cut: !!e.cut } : {}) });

export function follow(answer, { onText = null } = {}) {
  if (!Array.isArray(answer.asks)) answer.asks = [];
  answer.phase = 'wait';
  const on = e => {
    if (e.type === 'think') answer.phase = 'think';
    else if (e.type === 'step') {
      answer.phase = 'work';
      // the progress of a change she asked for: at its card (wird erstellt … → erstellt / fehlgeschlagen)
      const a = e.id && answer.asks.find(x => x.call === e.id);
      if (a && e.status) a.status = e.status;
    } else if (e.type === 'text') { answer.phase = 'speak'; answer.content = (answer.content || '') + e.text; if (onText) onText(e.text); }
    else if (e.type === 'ask') { answer.phase = 'ask'; answer.asks = [...answer.asks, askOf(e)]; }
    else if (e.type === 'asked') { const a = answer.asks.find(x => x.id === e.id); if (a) a.answer = e.kind; if (answer.phase === 'ask') answer.phase = 'work'; }
    else if (e.type === 'done') answer.phase = 'done';
    else if (e.type === 'error') { answer.phase = 'error'; answer.error = e.code + (e.detail ? ': ' + e.detail : ''); if (e.until) answer.until = e.until; }
  };
  const end = () => { for (const a of answer.asks) if (!a.answer) a.answer = 'cancelled'; };
  return { on, end };
}

/** The chosen option goes to the CLI; the event „asked“ confirms it. */
export async function answerAsk(a, option) {
  if (a.answer || a.sending) return;
  a.sending = true;
  try { const r = await api.aiAnswer(a.id, option.id); if (!r.ok) a.answer = 'gone'; } catch { a.answer = 'gone'; }
  a.sending = false;
}

export function errorText(m) {
  const e = String((m && m.error) || '');
  if (!e) return '';
  const code = e.split(':')[0];
  // a sentence the chat wrote itself (a change that did not fit …) stays as it is; a code from the CLI gets its words
  if (!/^[a-z][a-z0-9-]*$/.test(code)) return e;
  const k = 'ai.err.' + code, s = t(k);
  return (s === k ? t('ai.err.other', { code }) : s) + (e.includes(':') ? ' (' + e.slice(e.indexOf(':') + 1).trim() + ')' : '');
}
