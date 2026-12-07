import { reactive } from 'vue';
import { api } from './api.js';
import { t } from './i18n.js';
import { app } from './store.js';

/**
 * Which provider runs an agent, for the logo next to every agent (Brain › Agents, workflows, Live).
 * Providers and their logos come from ./logos/ai/index.json, the connections from Einstellungen › KI.
 * A model belongs to the connection that names it (model, chat, checked models); otherwise to the
 * provider whose pattern matches. "inherit" runs with the main session: its source (Claude Code,
 * Copilot) decides when known, else the project's assistant (config.json aiAssistant).
 */
export const aiModels = reactive({ providers: [], conns: [], svg: {}, loaded: false });

let loading = null;
export function loadAiModels() {
  if (loading) return loading;
  loading = Promise.all([
    fetch('./logos/ai/index.json').then(r => (r.ok ? r.json() : [])).catch(() => []),
    api.ai().then(r => r.connections || []).catch(() => []),
  ]).then(async ([providers, conns]) => {
    aiModels.providers = Array.isArray(providers) ? providers : [];
    aiModels.conns = conns;
    const files = new Set([...aiModels.providers.map(p => p.file), ...conns.map(c => c.logo)].filter(f => /^[\w.-]+\.svg$/.test(f || '')));
    const svgs = await Promise.all([...files].map(f => fetch(`./logos/ai/${f}`).then(r => (r.ok ? r.text() : '')).catch(() => '')));
    aiModels.svg = Object.fromEntries([...files].map((f, i) => [f, svgs[i]]));
    aiModels.loaded = true;
  });
  return loading;
}

/** The connections changed (Einstellungen › KI): load again, logos included. */
export function reloadAiModels() { loading = null; return loadAiModels(); }

const isInherit = m => !m || m === 'inherit';
const providerById = id => aiModels.providers.find(p => p.id === id) || null;
const matches = (p, m) => { try { return !!p.models && new RegExp(p.models, 'i').test(m); } catch { return false; } };

/** model (+ the session's source for "inherit") → { provider, title, model, file, inherit, unknown }. */
export function aiOf(model, src = '') {
  if (!aiModels.loaded) loadAiModels();
  const m = String(model || '').trim();
  if (isInherit(m)) {
    const from = src || (app.server && app.server.config && app.server.config.aiAssistant) || '';
    const p = from ? aiModels.providers.find(x => (x.sources || []).includes(from)) : null;
    return { provider: p ? p.id : '', title: p ? titleOf(p) : '', model: '', file: p ? p.file : '', inherit: true, unknown: false };
  }
  const c = aiModels.conns.find(x => x.model === m || (x.chat || []).includes(m) || (x.models || []).includes(m));
  const p = c ? providerById(c.provider) : aiModels.providers.find(x => matches(x, m));
  if (!p) return { provider: '', title: '', model: m, file: '', inherit: false, unknown: true };
  return { provider: p.id, title: titleOf(p), model: modelName(m), file: (c && c.logo) || p.file, inherit: false, unknown: false };
}

const titleOf = p => { const k = 'aim.p.' + p.id, s = t(k); return s === k ? p.title : s; };
const modelName = m => (['sonnet', 'opus', 'haiku'].includes(m) ? t('ag.model.' + m) : m);

/** "Anthropic · Opus", "wie die Hauptsitzung", "gpt-x · kein Provider" — the words beside the logo. */
export function aiLine(a) {
  if (a.inherit) return a.title ? `${a.title} · ${t('ag.model.inherit')}` : t('ag.model.inherit');
  if (a.unknown) return `${a.model} · ${t('aim.noProvider')}`;
  return `${a.title} · ${a.model}`;
}

export const aiSvg = a => (a.file && aiModels.svg[a.file]) || '';

/** The same tile as components/AiMark.js, as markup for views drawn from strings (Live). */
export function aiHtml(a, size) {
  const svg = aiSvg(a), line = aiLine(a).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<span class="aim aim-${size}${svg ? '' : ' dash'}${a.inherit ? ' inh' : ''}" title="${line}" role="img" aria-label="${line}">${svg ? `<span class="aim-svg">${svg}</span>` : '<span class="aim-none"></span>'}</span>`;
}
