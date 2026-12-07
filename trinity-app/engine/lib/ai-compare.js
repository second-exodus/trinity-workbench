'use strict';

/**
 * ai-compare — the page „Abgleich“ (T-JW39, docs/ki-sync.md): does every AI have every puzzle, and the same?
 *
 * lib/ai-sync.js knows the files and their states; here they become spots („Stellen“) a person decides one by one:
 *   all    Allen geben      the change goes into the original and to every AI
 *   back   Zurücknehmen     the copy becomes like the original again
 *   keep   So lassen        nothing is written, this spot may differ
 *   write  Trinity schreibt  the copy is missing or only old
 *   ki     an AI makes a proposal from the person's comment (ai-sync mergeOne); written when the person takes it
 *
 *   page(root)                        → { ais, types, spots, proposals, connections, last }
 *   whole(root, id)                   → the original and the copy in full
 *   apply(root, { [spot]: choice })   → { done, ki, failed, files }   ki: a change whose place in the original is not clear
 */
const fs = require('node:fs');
const path = require('node:path');
const { paths } = require('./paths.js');
const S = require('./ai-sync');
const H = require('./sync-hunks');

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };
const partsKey = id => id + '@parts';
const full = l => !!l.trim();
const typeKey = r => (r.type === 'eigen' ? 'eigen:' + r.area : r.type);
const OPEN = ['ki', 'both', 'foreign'];

/** The changes of one copy that still wait (without those a person left as they are). */
function changesOf(r, kept) {
  const from = r.state === 'foreign' || r.base === null ? r.text : r.base;
  const left = kept[partsKey(r.id)] || [];
  return { from, list: H.hunks(from, r.cur).filter(h => !left.includes(h.key)) };
}

function spotsOf(rows, kept) {
  const out = [];
  for (const r of rows) {
    const one = { row: r.id, type: typeKey(r), puzzle: r.puzzle, ai: r.ai, global: r.level === 'global', proposal: !r.found && !!r.proposal };
    if (r.found) {
      const text = H.linesOf(r.cur);
      out.push({ ...one, id: r.id + '@new', kind: 'new', def: r.type === 'mcp' ? '' : 'all', choices: ['all', 'keep'], more: Math.max(0, text.length - 12), lines: text.slice(0, 12).map((t, i) => ({ s: '+', o: '', n: i + 1, t })) });
    } else if (r.state === 'missing' || r.state === 'brain') {
      out.push({ ...one, id: r.id + '@' + r.state, kind: r.state === 'missing' ? 'missing' : 'old', def: 'write', choices: ['write'], lines: [] });
    } else if (OPEN.includes(r.state)) {
      const { from, list } = changesOf(r, kept);
      for (const h of list) {
        const gone = !h.add.some(full);
        out.push({ ...one, id: r.id + '@' + h.key, kind: gone ? 'gone' : h.del.some(full) ? 'changed' : 'added', def: gone ? 'back' : 'all', choices: ['all', 'back', 'keep', 'ki'],
          lines: H.view(from, h), place: JSON.stringify(h.del.some(full) ? h.del : [h.before, h.after]), text: JSON.stringify(h.add) });
      }
    }
  }
  // two AIs changed the same place differently: an AI has to bring it together
  for (const s of out) if (s.place && s.kind !== 'gone' && out.some(x => x !== s && x.puzzle === s.puzzle && x.type === s.type && x.ai !== s.ai && x.place === s.place && x.text !== s.text)) { s.clash = true; s.def = 'ki'; }
  return out.map(({ place, text, ...s }) => s);
}

/** Trinity's parts in an AI's instruction file (lib/agent-files.js) that are missing or old. */
function guides(root) {
  const out = {};
  try {
    const own = require('./rules').SYSTEMS;
    for (const r of require('./agent-files').status(root).rows) {
      if (!r.system) continue;
      const bad = Object.entries(r.cells).filter(([k, c]) => (c === 'old' || c === 'missing') && k !== 'workspaces' && !(k === 'rules' && own.includes(r.system)));
      out[r.system] = { path: r.path, bad: bad.length, missing: !r.exists };
    }
  } catch { /* none */ }
  return out;
}

function page(root) {
  const A = require('./ai-systems'), kept = S.keptOf(root), rows = S.rows(root, { withText: true });
  const spots = spotsOf(rows, kept);
  // a copy that went into a proposal of another AI's copy waits with it
  const inside = new Set(rows.flatMap(r => (!r.found && r.proposal && r.proposal.with) || []).map(o => o.id));
  for (const s of spots) if (inside.has(s.row)) s.proposal = true;
  const st = S.status(root), on = new Set(st.matrix.ais.map(a => a.id));
  const entries = A.list(root).filter(e => on.has(e.id)), samples = A.samples(root), guide = guides(root), host = paths(root).host;
  for (const [ai, g] of Object.entries(guide)) if (on.has(ai) && g.bad) spots.push({ id: 'guide:' + ai, row: 'guide:' + ai, type: 'anleitung', puzzle: g.path, ai, kind: g.missing ? 'missing' : 'old', def: 'write', choices: ['write'], lines: [] });
  const types = A.TYPES.map(key => ({ key, total: key === 'anleitung' ? 1 : (samples[key] || []).length }));
  for (const p of require('./ai-areas').places(root)) if (!types.some(t => t.key === 'eigen:' + p.name)) types.push({ key: 'eigen:' + p.name, name: p.name, total: new Set(rows.filter(r => r.type === 'eigen' && r.area === p.name && !r.found).map(r => r.puzzle)).size });

  // open: spots wait · ok: the same · none: this AI does not need it · empty: nothing there yet
  const cell = (t, e) => {
    const n = spots.filter(s => s.type === t.key && s.ai === e.id).length;
    if (n) return { state: 'open', n };
    const place = e.rows.find(r => (t.name ? r.type === 'eigen' && r.name === t.name : r.type === t.key) && r.where && r.form !== 'anleitung');
    if (!place) return { state: 'none' };
    if (['hooks', 'mcp'].includes(t.key)) {
      // only a pointer to Trinity stands there: it is there or not
      const there = t.total && [root, host].some(d => fs.existsSync(path.join(d, place.where))) && !place.where.startsWith('~');
      return { state: there ? 'ok' : 'empty' };
    }
    return { state: t.total && (t.key === 'anleitung' || rows.some(r => typeKey(r) === t.key && r.ai === e.id)) ? 'ok' : 'empty' };
  };
  for (const t of types) t.cells = Object.fromEntries(entries.map(e => [e.id, cell(t, e)]));

  const puzzles = {};   // type → puzzle → ai → state, for the page of one type
  for (const r of rows) { const p = (puzzles[typeKey(r)] = puzzles[typeKey(r)] || {}); (p[r.puzzle] = p[r.puzzle] || {})[r.ai] = r.found ? 'new' : r.state === 'missing' ? 'missing' : ['same', 'kept'].includes(r.state) ? r.state : 'changed'; }
  const proposals = rows.filter(r => !r.found && r.proposal).map(r => {
    const src = r.source ? readText(r.source) : '';
    return { id: r.id, type: typeKey(r), puzzle: r.puzzle, ai: r.ai, why: r.proposal.why, note: r.proposal.note || '', lines: H.hunks(src, r.proposal.text).flatMap(h => [...H.view(src, h), null]).slice(0, -1) };
  });
  return { ais: entries.map(e => ({ id: e.id, name: e.name, short: e.short, color: e.color })), types, puzzles, spots, proposals, connections: st.connections, ki: st.ki, last: st.last };
}
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

function whole(root, id) {
  const r = S.rows(root, { withText: true }).find(x => x.id === id);
  return r ? { id, puzzle: r.puzzle, ai: r.ai, type: typeKey(r), original: r.text || '', copy: r.cur || '' } : null;
}

/** One copy: the changes for everyone into the original, the others taken back, left as they are, or still open. */
function applyRow(root, r, choice) {
  const kept = S.keptOf(root), { list } = changesOf(r, kept), tr = S.TRANSLATORS[r.type];
  const of = c => list.filter(h => choice[r.id + '@' + h.key] === c);
  const out = { done: [], ki: [], touched: [] };
  const before = r.source ? readText(r.source) : '';
  let source = before;
  for (const h of of('all')) {
    const next = r.source ? H.put(source, h) : null;
    if (next === null) out.ki.push(h); else { source = next; out.done.push(h); }
  }
  if (source !== before) {
    const w = tr.write(root, r.file, r, source);
    const now = w.ok ? (tr.want(root)[r.file] || {}).text || '' : '';
    // the type's own form may drop a line it does not know: then nothing is taken, an AI does it
    const lines = new Set(now.split('\n').map(l => l.trim()));
    if (!w.ok || out.done.some(h => h.add.some(l => full(l) && !lines.has(l.trim())))) {
      fs.writeFileSync(r.source, before, 'utf8');
      out.ki.push(...out.done); out.done = [];
    } else out.touched.push(...w.touched);
  }
  const want = (tr.want(root)[r.file] || { text: r.text }).text;
  const keep = of('keep'), gone = new Set([...out.done, ...of('back')].map(h => h.key));
  const earlier = H.hunks(r.state === 'foreign' || r.base === null ? r.text : r.base, r.cur).filter(h => (kept[partsKey(r.id)] || []).includes(h.key));
  const stay = [...list.filter(h => !gone.has(h.key)), ...earlier];
  let copy = want;
  for (const h of stay) { const next = copy === null ? null : H.put(copy, h); copy = next; }
  out.done.push(...of('back'), ...keep);
  if (copy === null) {   // the place of what stays is not clear: the copy is not touched, only what went into the original counts
    for (const h of [...of('back')]) { out.done.splice(out.done.indexOf(h), 1); out.ki.push(h); }
    return out;
  }
  out.touched.push(...tr.overwrite(root, r.file, { ...r, text: want }).touched);
  const k = S.keptOf(root);
  delete k[r.id]; delete k[partsKey(r.id)];
  if (stay.length) {
    fs.writeFileSync(r.file, copy, 'utf8');
    const keptNow = new Set([...keep, ...earlier].map(h => JSON.stringify([h.del, h.add])));
    const left = H.hunks(want, copy), mine = left.filter(h => keptNow.has(JSON.stringify([h.del, h.add])));
    if (mine.length === left.length) k[r.id] = S.hash(copy);
    else if (mine.length) k[partsKey(r.id)] = mine.map(h => h.key);
  }
  if (JSON.stringify(k) !== JSON.stringify(S.keptOf(root))) { writeJson(S.keepFile(root), k); out.touched.push(S.keepFile(root)); }
  return out;
}

function apply(root, choices, { commit = false } = {}) {
  const want = choices && typeof choices === 'object' ? choices : {};
  const res = { ok: true, done: [], ki: [], failed: [], files: [] }, touched = [];
  const byRow = {};
  for (const [spot, c] of Object.entries(want)) if (['all', 'back', 'keep', 'write'].includes(c)) { const row = spot.slice(0, spot.lastIndexOf('@')); (byRow[row] = byRow[row] || {})[spot] = c; }
  const guide = Object.keys(want).some(s => s.startsWith('guide:'));
  for (const [id, choice] of Object.entries(byRow)) {
    if (id.startsWith('guide:') || !id) continue;
    const spots = Object.keys(choice);
    try {
      const r = S.rows(root, { withText: true }).find(x => x.id === id);   // read again: an earlier change may have renewed it
      if (!r || r.state === 'same') { res.done.push(...spots); continue; }
      if (r.found) {
        const d = S.decide(root, id, choice[id + '@new'] === 'all' ? 'take' : 'drop', { commit });
        if (d.ok) res.done.push(...spots); else res.failed.push(...spots.map(s => ({ id: s, error: d.error })));
      } else if (r.state === 'missing' || r.state === 'brain') {
        touched.push(...S.TRANSLATORS[r.type].overwrite(root, r.file, r).touched);
        res.done.push(...spots);
      } else {
        const a = applyRow(root, r, choice);
        touched.push(...a.touched);
        const ki = new Set(a.ki.map(h => id + '@' + h.key));
        for (const s of spots) (ki.has(s) ? res.ki : res.done).push(s);
      }
    } catch (e) { res.failed.push(...spots.map(s => ({ id: s, error: String(e && e.message || e).slice(0, 200) }))); }
  }
  if (guide) { const g = require('./agent-files').sync(root, { commit }); res.done.push(...Object.keys(want).filter(s => s.startsWith('guide:'))); res.files.push(...g.changed); }
  if (Object.keys(byRow).length) touched.push(...S.place(root, { commit }).touched);   // the other AIs get the new originals
  const files = [...new Set(touched)];
  if (files.length) require('./flows').saved(root, commit, files, 'trinity: ' + require('./i18n').commitMsg(root, 'aisync.take', { n: res.done.length }), false);
  res.files = [...new Set([...res.files, ...files.map(f => path.relative(root, f).split(path.sep).join('/'))])];
  writeJson(S.lastFile(root), { ...readJson(S.lastFile(root), {}), at: new Date().toISOString() });
  return res;
}

/** „Neu vergleichen“: when it was looked at last. */
function look(root) { writeJson(S.lastFile(root), { ...readJson(S.lastFile(root), {}), at: new Date().toISOString() }); return page(root); }
/** For the sign in the header: how many spots wait. */
const count = root => page(root).spots.length;

module.exports = { page, look, whole, apply, count };
