'use strict';

/**
 * platform-reden — Reden in trinity-internal (design entwicklung/design/trinity-internal-rest-v1.html, parts A, B, C).
 *
 * A Reaktionen und Ranglisten
 *   react(root, message, emoji)            one of six signs at a message, on and off again (POST /messages/{m}/reactions)
 *   votes(root, id) · vote(root, id, vote, text) · unvote(root, id)
 *                                          "Hilft mir" and "Hat Probleme" (with a sentence; only who took it over) at a
 *                                          shared item; one vote per person, changeable
 *   problems(root)                         "Hat Probleme" at what I shared (for Start)
 * B Erwähnungen und Benachrichtigungen
 *   notifications(root) · saveNotifications(root, body)   per event: in Trinity, Systemmeldung, Mail when Trinity is closed,
 *                                          and (1.60) In der Liste; the event "update" (new versions of what was taken)
 *   bell(root, conv, on)                   the bell of one conversation (its messages notify, else they only count)
 *   testMail(root, to)                     admin: a test mail over the mail server set up on the server
 * C Kanal je Thema
 *   topicChannels(root) · topicChannel(root, topic) · follow(root, topic, on)
 *   topicChat(root, topic, before) · sayTopic(root, topic, text, item)
 *                                          the channel of a topic, made by the first person who follows; new shared
 *                                          content in the topic comes along as quiet lines (GET /news?topic=)
 *
 * Everything needs a connected server; without one the answers say not-connected (the examples have none of it).
 */

const platform = require('./platform');

const ITEM = new RegExp(JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'plattform-vertrag', 'openapi.json'), 'utf8')).components.schemas.ItemId.pattern);
const MSG = /^[A-Za-z0-9-]{1,80}$/;
const TOPIC = /^[^/#@~]{1,80}(\/[^/#@~]{1,80}){0,9}$/;
const EMOJI = ['👍', '❤️', '😂', '🎉', '👀', '✅'];
const EVENTS = ['mention', 'direct', 'missed', 'invite', 'review', 'channel'];
const failed = r => (r.status === 0 ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 403 ? ((r.body && r.body.error) || 'not-allowed')
  : r.status === 404 ? 'missing' : r.status === 409 ? ((r.body && r.body.error) || 'conflict') : r.status === 400 ? 'invalid' : r.status === 502 ? 'mail' : 'server');
const connected = root => !!platform.connection(root).url;
const NOT = { ok: false, error: 'not-connected' };

// ── A ──
async function react(root, message, emoji) {
  if (!connected(root)) return NOT;
  if (!MSG.test(String(message || '')) || !EMOJI.includes(emoji)) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', `/messages/${message}/reactions`, { emoji });
  return r.status === 200 && r.body ? { ok: true, ...r.body } : { ok: false, error: failed(r) };
}
async function votes(root, id) {
  if (!connected(root)) return NOT;
  if (!ITEM.test(String(id || ''))) return { ok: false, error: 'missing' };
  const r = await platform.callAs(root, 'GET', `/items/${id}/votes`);
  return r.status === 200 && r.body ? { ok: true, ...r.body } : { ok: false, error: failed(r) };
}
async function vote(root, id, kind, text = '') {
  if (!connected(root)) return NOT;
  const t = String(text || '').trim().slice(0, 300);
  if (!ITEM.test(String(id || '')) || !['helps', 'problems'].includes(kind) || (kind === 'problems' && !t)) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'PUT', `/items/${id}/vote`, { vote: kind, ...(kind === 'problems' ? { text: t } : {}) });
  return r.status === 200 && r.body ? { ok: true, ...r.body } : { ok: false, error: failed(r) };
}
async function unvote(root, id) {
  if (!connected(root)) return NOT;
  if (!ITEM.test(String(id || ''))) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'DELETE', `/items/${id}/vote`);
  return r.status === 204 ? votes(root, id) : { ok: false, error: failed(r) };
}
async function problems(root) {
  if (!connected(root)) return { problems: [] };
  const r = await platform.callAs(root, 'GET', '/problems');
  return r.status === 200 && r.body ? { problems: r.body.problems } : { problems: [], error: failed(r) };
}

// ── B ──
async function notifications(root) {
  if (!connected(root)) return NOT;
  const r = await platform.callAs(root, 'GET', '/me/notifications');
  return r.status === 200 && r.body ? { ok: true, settings: r.body } : { ok: false, error: failed(r) };
}
async function saveNotifications(root, body = {}) {
  if (!connected(root)) return NOT;
  const ev = body.events || {};
  // 1.60: "In der Liste" (list) and the event "update" only when the server gave them (an older server knows neither)
  const ways = w => ({ app: !!(w && w.app), system: !!(w && w.system), mail: !!(w && w.mail), ...(w && typeof w.list === 'boolean' ? { list: w.list } : {}) });
  // 1.62: results (Ergebnisse von Agents) likewise only when the server gave it
  const events = Object.fromEntries([...EVENTS, ...['update', 'results'].filter(k => ev[k] && typeof ev[k] === 'object')].map(e => [e, ways(ev[e])]));
  const out = { events };
  if ([0, 10, 60].includes(body.mailAfter)) out.mailAfter = body.mailAfter;
  if (typeof body.email === 'string') out.email = body.email.trim().slice(0, 200);
  if (Array.isArray(body.bells)) out.bells = body.bells.map(String).filter(Boolean).slice(0, 500);
  if (/^[a-z]{2}(-[A-Za-z]{2})?$/.test(String(body.lang || ''))) out.lang = body.lang;
  if (typeof body.tz === 'string' && body.tz && body.tz.length <= 60) out.tz = body.tz;
  if (/^https?:\/\/[^\s]{1,290}$/.test(String(body.link || ''))) out.link = body.link;
  const r = await platform.callAs(root, 'PUT', '/me/notifications', out);
  return r.status === 200 && r.body ? { ok: true, settings: r.body } : { ok: false, error: failed(r) };
}
async function bell(root, conv, on) {
  if (!String(conv || '') || String(conv).length > 200) return { ok: false, error: 'invalid' };
  const cur = await notifications(root);
  if (!cur.ok) return cur;
  const { mail, ...s } = cur.settings;
  const bells = new Set(s.bells || []);
  if (on) bells.add(conv); else bells.delete(conv);
  return saveNotifications(root, { ...s, bells: [...bells] });
}
async function testMail(root, to) {
  if (!connected(root)) return NOT;
  const r = await platform.callAs(root, 'POST', '/mail/test', { to: String(to || '').trim() });
  return r.status === 204 ? { ok: true } : { ok: false, error: failed(r), ...(r.body && r.body.details ? { detail: String(r.body.details[0] || '') } : {}) };
}

// ── C ──
const tq = topic => '?topic=' + encodeURIComponent(topic);
async function topicChannels(root) {
  if (!connected(root)) return { channels: [], error: 'not-connected' };
  const r = await platform.callAs(root, 'GET', '/topic-channels');
  return r.status === 200 && r.body ? { channels: r.body.channels } : { channels: [], error: failed(r) };
}
async function topicChannel(root, topic) {
  if (!connected(root)) return NOT;
  if (!TOPIC.test(String(topic || ''))) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'GET', '/topic-channel' + tq(topic));
  return r.status === 200 && r.body ? { ok: true, channel: r.body } : { ok: false, error: failed(r) };
}
async function follow(root, topic, on) {
  if (!connected(root)) return NOT;
  if (!TOPIC.test(String(topic || ''))) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'PUT', '/topic-channel', { topic, follow: !!on });
  return r.status === 200 && r.body ? { ok: true, channel: r.body } : { ok: false, error: failed(r) };
}
async function topicChat(root, topic, before = '') {
  if (!connected(root)) return { messages: [], error: 'not-connected' };
  if (!TOPIC.test(String(topic || '')) || (before && Number.isNaN(Date.parse(before)))) return { messages: [], error: 'missing' };
  const q = { limit: '50', ...(before ? { before: new Date(before).toISOString() } : {}) };
  const qs = new URLSearchParams({ topic, ...q }).toString();
  const [r, n] = await Promise.all([platform.callAs(root, 'GET', '/topic-channel/chat?' + qs), platform.ask(root, '/news', { topic, ...q })]);
  if (r.status !== 200 || !r.body) return { messages: [], error: failed(r) };
  // the quiet lines: new shared content in the topic (published, accepted)
  const news = n.status === 200 && n.body ? n.body.news.filter(x => x.type === 'published' || x.type === 'accepted') : [];
  return { source: 'server', topic, ...r.body, news };
}
const fileIds = f => (Array.isArray(f) ? f.map(String).filter(x => /^f-[0-9a-f]{12}$/.test(x)).slice(0, 10) : []);
async function sayTopic(root, topic, text, item = '', files = []) {
  if (!connected(root)) return NOT;
  const t = String(text || '').trim(), f = fileIds(files);
  if (!TOPIC.test(String(topic || '')) || (!t && !f.length)) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', '/topic-channel/chat', { topic, text: t.slice(0, 4000), ...(item ? { item: String(item) } : {}), ...(f.length ? { files: f } : {}) });
  return r.status === 201 ? { ok: true, message: r.body } : { ok: false, error: failed(r) };
}

module.exports = { react, votes, vote, unvote, problems, notifications, saveNotifications, bell, testMail, topicChannels, topicChannel, follow, topicChat, sayTopic, EMOJI, EVENTS };
