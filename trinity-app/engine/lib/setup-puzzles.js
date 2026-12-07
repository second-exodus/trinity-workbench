'use strict';

/**
 * Setup v3, step Abschließen: the puzzles of trinity-internal and of trinity-community that fit the areas a new
 * project chose (task T-SFH1, part 2). The setup shows them under „Passt zu deinen Bereichen“; what the person ticks
 * is taken in the setup run (orchestrate.js, step puzzles: platform-take.take, community.take).
 *
 *   matching(root, chosen, { community })   { internal: Source, community: Source } (community only when asked)
 *     Source: { connected, error?, items: [{ id, kind, name, description, topic|tags, latest, project, area, fit, why }] }
 *     fit: area (fits a chosen area) · group (fits only the theme above it, e.g. „Testing“); area first
 *   fit(words, chosen)                 the best match of a puzzle's topic segments or tags against the chosen areas
 *   chosenInfo(root, chosen)           every chosen area with its group and the words it goes by (id, names)
 *
 * A company names its topics itself (trinity-internal › Themen: testing/e2e-tests, frontend/barrierefreiheit) and the
 * community uses free tags; Trinity's areas have their own ids (e2e, a11y). So a word fits an area when it is the
 * area's id or one of its names in any language, also in plural or with -tests (e2e-tests → e2e, pipelines → pipeline).
 * What the project took already is left out; retired puzzles never show (the platform leaves them out of /items).
 */

const areasLib = require('./setup-areas');

const lower = s => String(s || '').trim().toLowerCase();
// e2e-tests → e2e, pipelines → pipeline, unit-testing → unit; short words stay as they are
const stem = w => { let s = lower(w).replace(/[-_ ](tests?|testing)$/, ''); if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1); return s; };
const namesOf = n => (n && typeof n === 'object' ? Object.values(n) : [n]).map(lower).filter(Boolean);

/** Every chosen area: { id, group, groupWords, words } — words are the id and the names, as stems. */
function chosenInfo(root, chosen) {
  const groups = areasLib.own(root);
  const out = [];
  for (const id of chosen) {
    // a catalogue's area id names its theme too (testing/e2e, testing/core): the last part is the area, the first the theme
    const parts = id.split('/').filter(Boolean);
    const leaf = parts[parts.length - 1] || id;
    const g = groups.find(x => (x.areas || []).some(a => a.id === id || a.id === leaf));
    const a = g && g.areas.find(x => x.id === id || x.id === leaf);
    const words = new Set([leaf, ...(a ? namesOf(a.name) : [])].map(stem));
    const theme = g || (parts.length > 1 ? groups.find(x => x.id === parts[0]) : null);
    const groupWords = new Set([...(theme ? [theme.id, ...namesOf(theme.name)] : []), ...(parts.length > 1 ? [parts[0]] : [])].map(stem));
    out.push({ id, group: theme ? theme.id : parts.length > 1 ? parts[0] : '', words, groupWords });
  }
  return out;
}

/** The best fit of a list of words (topic segments or tags): { area, fit, why } or null. */
function fit(words, chosen) {
  const ws = (words || []).map(w => ({ raw: lower(w), s: stem(w) })).filter(w => w.s);
  for (const c of chosen) for (const w of ws) if (c.words.has(w.s)) return { area: c.id, fit: 'area', why: w.raw };
  for (const c of chosen) for (const w of ws) if (c.groupWords.has(w.s)) return { area: c.id, fit: 'group', why: w.raw };
  return null;
}

const order = (chosen, list) => list.sort((a, b) => (a.fit === b.fit ? 0 : a.fit === 'area' ? -1 : 1)
  || chosen.findIndex(c => c.id === a.area) - chosen.findIndex(c => c.id === b.area) || String(a.name).localeCompare(String(b.name)));

async function fromInternal(root, chosen) {
  const platform = require('./platform');
  // without a connected trinity-internal nothing: the examples of the mock would mislead in a real setup
  if (!platform.connection(root).url) return { connected: false, items: [] };
  const r = await platform.items(root, {}).catch(() => ({ items: [], error: 'unreachable' }));
  if (r.error) return { connected: true, error: r.error, items: [] };
  let taken = {};
  try { taken = require('./platform-take').taken(root); } catch { /* nothing taken */ }
  const out = [];
  for (const it of r.items || []) {
    if (!it || !it.id || taken[it.id] || (it.state && it.state !== 'active')) continue;
    const f = fit(String(it.topic || '').split('/'), chosen);
    if (f) out.push({ id: it.id, kind: it.kind, name: it.name || it.id, description: it.description || '', topic: it.topic || '', latest: it.latest || null, project: it.project || '', ...f });
  }
  return { connected: true, items: order(chosen, out) };
}

async function fromCommunity(root, chosen) {
  const community = require('./community');
  const c = community.connection(root);
  if (!c.url) return { connected: false, items: [] };
  // the community filters by one tag per call: the chosen areas and their themes, at most 24 words
  const tags = [...new Set(chosen.flatMap(x => [x.id, x.group]).filter(Boolean).map(lower))].slice(0, 24);
  const answers = await Promise.all(tags.map(tag => community.items(root, { tag }).catch(() => ({ ok: false }))));
  if (answers.length && answers.every(a => !a.ok)) return { connected: true, error: answers[0].error || 'unreachable', items: [] };
  const seen = new Map();
  for (const a of answers) for (const it of (a.ok && a.items) || []) if (it && it.id && !seen.has(it.id)) seen.set(it.id, it);
  const out = [];
  for (const it of seen.values()) {
    if (it.state === 'moved' || it.state === 'gone') continue;
    const f = fit(it.tags || [], chosen);
    if (f) out.push({ id: it.id, kind: it.kind, name: it.name || it.id, description: it.description || '', tags: it.tags || [], latest: it.tag || null, by: (it.by && (it.by.name || it.by)) || '', ...f });
  }
  return { connected: true, items: order(chosen, out) };
}

// community: only when the setup shows the community (ui core/setup3.js COMMUNITY); it has a default address, and
// asking a community that is not open yet would only cost the time of its timeout
async function matching(root, chosen = [], { community: withCommunity = false } = {}) {
  const info = chosenInfo(root, chosen.map(String));
  const none = { connected: false, items: [] };
  if (!info.length) return { internal: none, community: none };
  const [internal, community] = await Promise.all([fromInternal(root, info), withCommunity ? fromCommunity(root, info) : none]);
  return { internal, community };
}

module.exports = { matching, fit, chosenInfo, stem };
