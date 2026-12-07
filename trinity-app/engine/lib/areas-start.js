'use strict';

const fs = require('node:fs');
const path = require('node:path');
const A = require('./areas');
const { locations, readable } = require('./area-paths');
const { readProjectConfig } = require('./paths');
const I = require('./i18n');
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ledgerFile = root => path.join(A.dirOf(root), '.start.json');

// Fail closed on a damaged ledger: losing its history must never restore deleted areas.
function history(root) {
  const layout = locations(root, 'areas');
  const files = [ledgerFile(root), path.join(layout.legacy, '.start.json')].filter(file => fs.existsSync(file));
  try {
    return files.flatMap(file => {
      const ids = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !ID.test(id))) throw new Error();
      return ids;
    });
  } catch { throw new Error(I.forProject(root)('ar.start.historyError')); }
}

function definitions(root) {
  const lang = I.resolveLang(root), t = I.translator(lang);
  const shipped = require('../../setup/start-areas.json').map(a => ({ ...a, name: t(a.nameKey) }));
  const S = require('./setup-areas');
  const chosen = (readProjectConfig(root) || {}).areas || [];
  const setup = S.list(root, lang);
  const names = [...setup.groups.flatMap(g => g.areas), ...(setup.community || [])];
  const skills = require('./skills').list(root);
  const extra = [...new Set(Array.isArray(chosen) ? chosen : [])].filter(id => typeof id === 'string' && ID.test('setup-' + id)).map(id => {
    // Ask per area so packages naming several selected areas belong to each of them.
    const offers = ['internal', 'community'].flatMap(source => S.offers(root, [id], { source }).groups.filter(g => g.area === id).flatMap(g => g.offers));
    const packages = new Set(offers.map(o => o.id));
    const provided = new Set(offers.flatMap(o => o.skillIds));
    return { id: 'setup-' + id, name: (names.find(a => a.id === id) || {}).name || id,
      puzzles: skills.filter(s => s.area === id || packages.has(s.area) || provided.has(s.id)).map(s => ({ kind: 'skills', id: s.id })) };
  });
  return [...shipped, ...extra].filter(a => a.id !== 'basis' && ID.test(a.id));
}

function pending(root) {
  const seen = new Set(history(root));
  const layout = locations(root, 'areas');
  const has = id => seen.has(id) || fs.existsSync(readable(layout, id, A.FILE, 'BEREICH.md'));
  return definitions(root).filter(a => !has(a.id));
}

function supplement(root) {
  const seen = new Set(history(root)), inv = A.inventory(root), created = [], files = [];
  const layout = locations(root, 'areas');
  const remember = () => {
    fs.mkdirSync(A.dirOf(root), { recursive: true });
    const file = ledgerFile(root), temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify([...seen], null, 2) + '\n');
    fs.renameSync(temp, file);
    if (!files.includes(file)) files.push(file);
  };
  for (const a of definitions(root)) {
    if (seen.has(a.id)) continue;
    // Existing areas belong to the user; remember them too, even if removed later (also under the id before 2026-11-27)
    if (fs.existsSync(readable(layout, a.id, A.FILE, 'BEREICH.md'))) { seen.add(a.id); remember(); continue; }
    const puzzles = a.puzzles.filter(p => inv[p.kind] && inv[p.kind].has(p.id));
    const met = Object.fromEntries(Object.entries(a.met || {}).filter(([, ref]) => {
      const match = /^([a-z-]+)\/(.+)$/.exec(ref);
      return match && inv[match[1]] && inv[match[1]].has(match[2]);
    }));
    const r = A.save(root, a.id, { name: a.name, blueprint: a.blueprint || '', puzzles, met, arrange: true });
    if (!r.ok) return { ok: false, error: r.error, created, files };
    seen.add(a.id); remember();
    created.push(a.id);
    files.push(r.file, r.board);
  }
  return { ok: true, created, files };
}

// A broken history disables supplementation without hiding the existing areas.
function status(root) {
  try { return { startMissing: pending(root).length, startError: '' }; }
  catch (e) { return { startMissing: 0, startError: e.message }; }
}

module.exports = { pending, supplement, ledgerFile, status };
