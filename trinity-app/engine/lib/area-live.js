'use strict';

// Read-only projection of the existing recording; timestamps also let the browser expire it locally.
const V = require('./history');
const SESSION_MS = 180000, RECENT_MS = 60000;
const kinds = { skill: 'skills', rule: 'rules', convention: 'conventions', hook: 'hooks' };
function snapshot(root, now = Date.now()) {
  const out = { on: V.isOn(root), sessions: [], puzzles: [] };
  if (!out.on) return out;
  for (const s of V.sessions(root, { loose: true })) {
    const expires = Date.parse(s.to) + SESSION_MS;
    if (s.ended || expires <= now || !Number.isFinite(expires)) continue;
    out.sessions.push({ id: s.id, from: s.from, expires });
    const ls = V.lines(root, s.id), tree = V.build(root, ls);
    for (const a of tree.agents) {
      const add = (ref, until) => { if (until > now) out.puzzles.push({ ref, until: Math.min(until, expires), session: s.id, agent: a.id, parent: a.parent }); };
      if (a.id !== V.DIRECTOR && !a.done) add('agents/' + a.name, expires);
      for (const st of a.steps) {
        if (kinds[st.art]) add(kinds[st.art] + '/' + st.id, Date.parse(st.t) + RECENT_MS);
      }
      // No after-MCP is recorded: the next event of this agent ends the use; cap silence at 60 s.
      const own = ls.filter(l => (l.agent || V.DIRECTOR) === a.id && l.ev !== 'trinity-hook');
      const last = own[own.length - 1];
      if (!a.done && last && last.ev === 'before-mcp') {
        const m = a.steps.filter(st => st.art === 'mcp').pop();
        if (m) add('mcp/' + m.id, Date.parse(m.t) + RECENT_MS);
      }
    }
  }
  return out;
}
function forArea(root, area, now) {
  const live = snapshot(root, now);
  const refs = new Set([...(area.puzzles || []).map(p => p.kind + '/' + p.id), ...((area.board || {}).nodes || []).map(n => n.ref)]);
  return { ...live, puzzles: live.puzzles.filter(p => refs.has(p.ref)) };
}
module.exports = { snapshot, forArea };
