'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const paths = require('./paths').paths;
const { projectDir } = require('./setup-detect');

/**
 * Setup v3, Projektbereiche and the packages that fit them (entwicklung/design/setup-ablauf.html, part 3).
 *
 *   list(root, lang)        Trinity's own areas (setup/areas.json, ~90 in 14 groups) plus, when a company
 *                           catalogue is loaded (.cache/registry/registry.json), its areas as one more group
 *   hints(root)             { areaId: 'package.json: vue' }: what in the project suggests an area
 *   offers(root, chosen)    the catalogue's packages for the chosen areas, grouped by area, with a level:
 *                           must (the company sets it, it cannot be left out) · should (preselected) · may
 *
 * A catalogue package fits an area when it names the area in "areas", or when its id is <group>/<area>
 * (testing/e2e) or <group>/… for a chosen area of that group. Packages that fit nothing chosen are left out.
 * The community's catalogue has the same format (lib/registry-source.js, kind community): offers from it once fetched.
 */

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const exists = f => { try { fs.accessSync(f); return true; } catch { return false; } };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function file(root) { return readJson(path.join(paths(root).setupDir, 'areas.json')) || { groups: [] }; }
function own(root) { return file(root).groups; }
const nameIn = (n, lang) => (n && typeof n === 'object' ? n[lang] || n.en || n.de || '' : String(n || ''));

function catalogue(root, kind = 'internal') {
  const reg = readJson(require('./registry-source').cacheFile(root, kind));
  return reg && Array.isArray(reg.workAreas) ? reg.workAreas : null;
}

/**
 * The areas to choose from: { domains: [{ id, name }], groups: [{ id, name, domain, source: 'trinity'|'internal', areas }],
 * catalogue, community } — domains are the big kinds of projects (software, media, …), every group names its own.
 * community: the community catalogue's areas Trinity does not know yet, for „Entdecken“ (null: none connected).
 */
function list(root, lang = 'en') {
  const f = file(root);
  const domains = (f.domains || []).map(d => ({ id: d.id, name: nameIn(d.name, lang) }));
  const groups = own(root).map(g => ({ id: g.id, name: nameIn(g.name, lang), domain: g.domain || 'software', source: 'trinity', areas: g.areas.map(a => ({ id: a.id, name: nameIn(a.name, lang) })) }));
  const known = new Set(groups.flatMap(g => g.areas.map(a => a.id)));
  // a catalogue's own areas: every package id names one (testing/e2e → e2e); the ones Trinity does not know yet
  const extraOf = cat => {
    const extra = [];
    for (const w of cat.filter(x => !x.always)) for (const a of Array.isArray(w.areas) ? w.areas : [String(w.id || '').split('/').pop()]) {
      if (a && !known.has(a) && !extra.some(x => x.id === a)) extra.push({ id: a, name: (w.displayName || a).split(' — ').pop() });
    }
    return extra;
  };
  const cat = catalogue(root);
  if (cat) {
    const extra = extraOf(cat);
    if (extra.length) groups.push({ id: 'internal', name: 'trinity-internal', domain: 'catalogue', source: 'internal', areas: extra });
  }
  const com = catalogue(root, 'community');
  return { domains, groups, catalogue: !!cat, community: com ? extraOf(com) : null };
}

// ── what the project already shows ──
function hints(root, lang = 'en') {
  const host = projectDir(root).dir;
  const pkg = readJson(path.join(host, 'package.json')) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const out = {};
  let exts = null;
  const extIn = ext => {
    if (!exts) { exts = new Set(); try { for (const n of fs.readdirSync(host)) exts.add(path.extname(n).slice(1).toLowerCase()); } catch { /* empty */ } }
    return exts.has(ext);
  };
  for (const g of own(root)) for (const a of g.areas) for (const h of a.hints || []) {
    if (out[a.id]) break;
    const [kind, what] = [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 1)];
    if (kind === 'dep' && deps[what]) out[a.id] = `package.json: ${what}`;
    else if (kind === 'file' && exists(path.join(host, what))) out[a.id] = what;
    else if (kind === 'dir' && isDir(path.join(host, what))) out[a.id] = what + '/';
    else if (kind === 'ext' && extIn(what)) out[a.id] = `*.${what}`;
  }
  return out;
}

const LEVELS = ['must', 'should', 'may'];

/** Packages for the chosen areas: { connected, groups: [{ area, offers: [{ id, name, description, skills, level }] }] } */
function offers(root, chosen = [], { source = 'internal' } = {}) {
  const cat = catalogue(root, source === 'community' ? 'community' : 'internal');
  if (!cat) return { connected: false, groups: [] };
  const groupOf = {};
  for (const g of own(root)) for (const a of g.areas) groupOf[a.id] = g.id;
  const pick = new Set(chosen);
  const byArea = new Map();
  for (const w of cat) {
    const id = String(w.id || ''), [theme, leaf] = id.includes('/') ? id.split('/') : ['', id];
    const named = Array.isArray(w.areas) ? w.areas : [];
    let area = named.find(a => pick.has(a)) || (pick.has(leaf) ? leaf : '') || [...pick].find(a => groupOf[a] && groupOf[a] === theme) || '';
    if (!area && (w.always || w.level === 'must')) area = '*';
    if (!area) continue;
    const level = LEVELS.includes(w.level) ? w.level : w.required ? 'must' : 'should';
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area).push({ id, name: (w.displayName || id).split(' — ').pop(), description: w.description || '', skills: (w.provides && w.provides.skills || []).length, skillIds: w.provides && w.provides.skills || [], level });
  }
  const order = ['*', ...chosen];
  return { connected: true, groups: [...byArea.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([area, xs]) => ({ area, offers: xs })) };
}

module.exports = { list, hints, offers, own };
