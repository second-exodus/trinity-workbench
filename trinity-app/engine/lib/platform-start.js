'use strict';

/**
 * platform-start — trinity-internal › Start in the workbench (K6 and Prüfen, contract 1.10; design
 * entwicklung/design/start-v1.html): what waits for review, what concerns this project, what happens in the company.
 *
 *   start(root)                       { source, me, review: [Submission], mine: [Submission], updates: [Update],
 *                                       news: [News], problems: [Problem], error? } in one call
 *                                     problems (Reden A): "Hat Probleme" at what this person shared
 *                                     review: open submissions the person may decide (admin, or looks after the topic)
 *                                     mine: the person's own submissions of the last 30 days (and all still open)
 *                                     updates: items this project took (taken.json) that have a newer version
 *   news(root, before)                the page of news before that instant
 *   decide(root, id, accept, note)    accept or decline; declining needs a reason (the person sees it)
 *   topics: in start(), the topics the person looks after (1.57, GET /me/topics): name, review, stewards, below
 *   setStewards(root, topic, stewards, review)  1.57: who looks after a topic (and all below), whether it asks for
 *                                     review — admin or who looks after it or one above (design freigabe.html F3)
 *   requestSteward(root, topic)       1.58: ask to look after a topic; requested: in start(), the open ones; allTopics:
 *                                     every topic of the tree as { id, name } to pick from
 *   decideSteward(root, topic, person, accept)  1.58: who looks after it accepts or declines a request
 *   diff(root, id)                    { text } what a submission changes, as a unified diff
 *   subscribe(root, fn)               fn(news) for each news item as it happens; one connection to the server's
 *                                     stream per root for all its listeners, with that root's key, back after 5 s when
 *                                     it breaks; returns the way to stop listening
 *   subscribeLive(root, fn)           the same for the live events (board, chat, call, signal), same connection
 *
 * Without a server the examples answer (two submissions waiting, a few news), nothing can be decided.
 */

const path = require('node:path');
const platform = require('./platform');

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const DAY = 24 * 60 * 60 * 1000;
const failed = r => (r.status === 0 ? 'unreachable' : r.status === 401 ? 'sign-in' : 'server');

async function start(root) {
  // who one is there: the server says (also with sign-in "open", where there is no key here)
  const meR = platform.connection(root).url ? await platform.callAs(root, 'GET', '/me') : { status: 0 };
  const me = meR.status === 200 && meR.body && meR.body.id ? { id: meR.body.id, name: meR.body.name, role: meR.body.role } : null;
  const [open, own, news, probs, tops] = await Promise.all([
    platform.ask(root, '/submissions', { state: 'open' }),
    me && me.id ? platform.ask(root, '/submissions', { by: me.id }) : Promise.resolve({ status: 200, body: { submissions: [] } }),
    platform.ask(root, '/news', { limit: '30' }),
    me ? require('./platform-talk').problems(root).catch(() => ({ problems: [] })) : Promise.resolve({ problems: [] }),
    me ? platform.callAs(root, 'GET', '/me/topics').catch(() => ({ status: 0 })) : Promise.resolve({ status: 0 }),
  ]);
  const tree = me ? await platform.ask(root, '/topics').catch(() => ({ status: 0 })) : { status: 0 };
  const flat = (nodes, pre = '') => (nodes || []).flatMap(n => [{ id: n.id, name: pre + (n.name || n.id) }, ...flat(n.children, pre + (n.name || n.id) + ' › ')]);
  const source = open.source || news.source || '';
  const error = [open, own, news].find(r => r.status !== 200);
  const since = Date.now() - 30 * DAY;
  const out = {
    source,
    me,
    review: open.status === 200 && open.body ? open.body.submissions.filter(s => s.mayDecide) : [],
    mine: own.status === 200 && own.body ? own.body.submissions.filter(s => s.state === 'open' || Date.parse(s.decidedAt || s.at) > since).slice(0, 12) : [],
    news: news.status === 200 && news.body ? news.body.news : [],
    updates: [],
    retired: [],
    problems: probs.problems || [],
    topics: tops.status === 200 && tops.body && Array.isArray(tops.body.topics) ? tops.body.topics : [],
    requested: tops.status === 200 && tops.body && Array.isArray(tops.body.requested) ? tops.body.requested : [],
    allTopics: tree.status === 200 && tree.body ? flat(tree.body.topics) : [],
  };
  // what this project took, against the newest version on the platform
  const taken = require('./platform-take').taken(root);
  const checked = await Promise.all(Object.entries(taken).map(async ([id, t]) => {
    const r = await platform.item(root, id);
    const it = r.item;
    if (it && it.state) out.retired.push({ id, kind: it.kind, name: it.name, state: it.state, ...(it.successor ? { successor: it.successor } : {}) });
    return it && it.latest > (t.version || 0)
      ? { id, kind: it.kind, name: it.name, have: t.version || 0, latest: it.latest, ...(it.project ? { project: it.project } : {}), ...(it.updatedAt ? { at: it.updatedAt } : {}) }
      : null;
  }));
  out.updates = checked.filter(Boolean).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  if (error) out.error = failed(error);
  return out;
}

async function news(root, before) {
  if (before && Number.isNaN(Date.parse(before))) return { news: [], error: 'invalid' };
  const r = await platform.ask(root, '/news', { limit: '30', ...(before ? { before: new Date(before).toISOString() } : {}) });
  return r.status === 200 && r.body ? { news: r.body.news } : { news: [], error: failed(r) };
}

async function decide(root, id, accept, note = '') {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!ID.test(String(id))) return { ok: false, error: 'missing' };
  const why = String(note || '').trim().slice(0, 2000);
  if (!accept && !why) return { ok: false, error: 'note' };
  const r = await platform.callAs(root, 'POST', `/submissions/${id}/decision`, { accept: !!accept, ...(why ? { note: why } : {}) });
  if (r.status === 200) return { ok: true, submission: r.body };
  const known = { 403: r.body && r.body.error === 'four-eyes' ? 'four-eyes' : 'not-steward', 404: 'missing', 409: (r.body && r.body.error) || 'decided' };
  return { ok: false, error: known[r.status] || failed(r) };
}

async function diff(root, id) {
  if (!ID.test(String(id))) return { error: 'missing' };
  const { url } = platform.connection(root);
  if (!url) {
    const r = require('./platform-mock').request('GET', `/submissions/${id}/diff`);
    return r.status === 200 ? { text: r.body } : { error: 'missing' };
  }
  const key = require('./sharing').loadPersonalSettings(root).platformKey;
  try {
    const r = await fetch(`${url}/api/v1/submissions/${id}/diff`, { headers: platform.headers(key), signal: AbortSignal.timeout(15000) });
    if (r.status !== 200) return { error: r.status === 404 ? 'missing' : failed(r) };
    return { text: await r.text() };
  } catch { return { error: 'unreachable' }; }
}

// ── live ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// One connection to the platform's stream per root, never one for the process: in a workbench there is one root, but
// trinity-internal in the browser (lib/bridge.js there) runs this module once for every signed-in person, each with
// their own folder and key. A single shared connection carried only the first person's events to everyone — a ring or
// the set-up of a call for anybody else never arrived, and that person's chats reached the others.

const relays = new Map();   // root → { listeners, liveListeners, upstream }
function relayOf(root) {
  const k = path.resolve(String(root));
  let r = relays.get(k);
  if (!r) relays.set(k, r = { k, listeners: new Set(), liveListeners: new Set(), upstream: null });
  return r;
}

function relay(root) {
  const R = relayOf(root);
  if (R.upstream) return;
  const abort = new AbortController();
  const mine = { stop: () => abort.abort() };
  R.upstream = mine;
  let since = new Date().toISOString();
  (async () => {
    while (!abort.signal.aborted) {
      const { url } = platform.connection(root);
      if (!url) break;
      const key = require('./sharing').loadPersonalSettings(root).platformKey;
      try {
        const r = await fetch(`${url}/api/v1/news/stream?since=${encodeURIComponent(since)}`, { headers: platform.headers(key), signal: abort.signal });
        if (r.status === 200 && r.body) {
          const reader = r.body.getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += Buffer.from(value).toString('utf8');
            let i;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i); buf = buf.slice(i + 2);
              const data = block.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n');
              if (!data) continue;
              let n; try { n = JSON.parse(data); } catch { continue; }
              // 1.13: board, chat, calls and the set-up of a call come as event live and are not news
              if (/^event: live$/m.test(block)) {
                for (const fn of R.liveListeners) { try { fn(n); } catch { /* one listener does not stop the others */ } }
                continue;
              }
              if (n.at) since = n.at;
              for (const fn of R.listeners) { try { fn(n); } catch { /* one listener does not stop the others */ } }
            }
          }
        }
      } catch { /* broken or stopped */ }
      if (abort.signal.aborted) break;
      await new Promise(res => setTimeout(res, 5000).unref());
    }
    if (R.upstream === mine) R.upstream = null;
  })();
}

// the last listener of a root gone: its connection ends and the root is forgotten
function release(R) {
  if (R.listeners.size || R.liveListeners.size) return;
  if (R.upstream) { R.upstream.stop(); R.upstream = null; }
  if (relays.get(R.k) === R) relays.delete(R.k);
}

function subscribe(root, fn) {
  const R = relayOf(root);
  R.listeners.add(fn);
  relay(root);
  return () => { R.listeners.delete(fn); release(R); };
}

/** fn(event) for each live event (1.13: board, chat, call, signal) over the same connection — this root's own. */
function subscribeLive(root, fn) {
  const R = relayOf(root);
  R.liveListeners.add(fn);
  relay(root);
  return () => { R.liveListeners.delete(fn); release(R); };
}

/** What the list „Erste Schritte“ on Entdecken needs: signed in, profile on, something taken, how much is shared. */
async function firstSteps(root) {
  if (!platform.connection(root).url) return { ok: true, me: null };
  const [me, profile, items] = await Promise.all([platform.callAs(root, 'GET', '/me'), platform.callAs(root, 'GET', '/me/profile'), platform.callAs(root, 'GET', '/items')]);
  if (me.status !== 200 || !me.body) return { ok: true, me: null };
  return { ok: true, me: { id: me.body.id, name: me.body.name, role: me.body.role }, profile: !!(profile.body && profile.body.visible), taken: Object.keys(require('./platform-take').taken(root)).length, items: items.body && Array.isArray(items.body.items) ? items.body.items.length : 0 };
}

async function setStewards(root, topic, stewards, review) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!/^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/.test(String(topic || '')) || !Array.isArray(stewards)) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'PUT', '/topic-stewards', { topic: String(topic), stewards: stewards.map(String), ...(typeof review === 'boolean' ? { review } : {}) });
  if (r.status === 200 && r.body) return { ok: true, topic: r.body };
  return { ok: false, error: r.status === 403 ? ((r.body && r.body.error) || 'not-steward') : r.status === 404 ? 'missing' : r.status === 400 ? 'invalid' : failed(r) };
}

const TOPIC = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/;
async function requestSteward(root, topic) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!TOPIC.test(String(topic || ''))) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', '/topic-requests', { topic: String(topic) });
  if (r.status === 201) return { ok: true, ...r.body };
  return { ok: false, error: r.status === 409 ? 'already' : r.status === 404 ? 'missing' : r.status === 400 ? 'invalid' : failed(r) };
}
async function decideSteward(root, topic, person, accept) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  if (!TOPIC.test(String(topic || '')) || !/^[A-Za-z0-9_-]{1,80}$/.test(String(person || ''))) return { ok: false, error: 'invalid' };
  const r = await platform.callAs(root, 'POST', '/topic-requests/decision', { topic: String(topic), person: String(person), accept: accept === true });
  if (r.status === 200 && r.body) return { ok: true, topic: r.body };
  return { ok: false, error: r.status === 403 ? ((r.body && r.body.error) || 'not-steward') : r.status === 404 ? 'missing' : r.status === 400 ? 'invalid' : failed(r) };
}

module.exports = { firstSteps, start, news, decide, diff, subscribe, subscribeLive, setStewards, requestSteward, decideSteward };
