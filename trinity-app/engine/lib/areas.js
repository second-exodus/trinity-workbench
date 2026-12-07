'use strict';

const fs   = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');

const { paths } = require('./paths.js');
const blueprints = require('./blueprints');
const { locations, itemIds, readable } = require('./area-paths');

/**
 * Bereiche (Thema B, T-PR53, design entwicklung/design/bereiche.html): the brain's puzzles by topic, across their kinds.
 * An area may follow a blueprint (lib/blueprints.js); it then says which puzzle meets which condition, and the page
 * shows how much of it is met. Areas are overviews: nothing here changes a puzzle — on and off stay where each kind
 * keeps its switch (lib/hooks.js, lib/core.js, …).
 *
 *   trinity-brain/areas/<id>/area.md
 *   ---
 *   name: Sicherheit
 *   description: Geheimnisse, Zugänge, gefährliche Befehle
 *   blueprint: security-software@1          optional; without @ the newest
 *   ---
 *   ## Puzzles
 *   - hooks: stop-dangerous-commands   kind: id (kinds below); a puzzle may stand in several areas
 *   ## Met by
 *   - secrets/secret-scan: hooks/geheimnisse-finden       condition key: kind/id
 *   - review/pentest: not needed · no public release      settled without a puzzle, with the reason
 *
 *
 *   list(root)              [{ id, name, description, blueprint, cover: { met, of, states }, puzzles, file }]
 *   one(root, id)           { …, puzzles: [{ kind, id, name, exists, on }], blueprint: { …, topics with each condition's
 *                           state: ok | aus | fehlt | nein | teil, by: [refs], reason } }
 *   board / saveBoard / arrange   board.json; arrange lays out what the puzzles say about each other
 *   save(root, id, input)   { name, description, blueprint, puzzles: [{ kind, id }], board, arrange, met: { key: 'kind/id' | null },
 *                           notNeeded: { key: reason | null } } — only the keys given change; never commits
 *   remove(root, id)
 */

const KINDS = ['hooks', 'skills', 'agents', 'rules', 'conventions', 'workflows', 'mcp'];
// what a blueprint's „needs“ may be met by
const NEED_KIND = { agent: ['agents', 'workflows'], skill: ['skills'], mcp: ['mcp'], hook: ['hooks'], 'git-hook': ['hooks'], rule: ['rules', 'conventions'], convention: ['conventions', 'rules'], workflow: ['workflows'], schedule: ['hooks', 'workflows'] };
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE = 'area.md';
const BOARD = 'board.json';
const LOCAL = './' + blueprints.FILE;
const DRAFT = 'blueprint-draft.md';
const dirOf = root => path.join(paths(root).brainDir, 'areas');
const readText = f => { try { return fs.readFileSync(f, 'utf8').replace(/^﻿/, ''); } catch { return null; } };

function parse(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const head = {}, puzzles = [], met = {}, notNeeded = {};
  let i = 0, part = '';
  if (lines[0] === '---') { for (i = 1; i < lines.length && lines[i] !== '---'; i++) { const m = /^([a-z]+):\s*(.*)$/.exec(lines[i]); if (m) head[m[1]] = m[2].trim(); } i++; }
  for (; i < lines.length; i++) {
    const l = lines[i]; let m;
    if ((m = /^##\s+(.+)$/.exec(l))) { part = m[1].trim().toLowerCase(); continue; }
    if (!(m = /^-\s+([^:]+):\s*(.+)$/.exec(l))) continue;
    const k = m[1].trim(), v = m[2].trim();
    if (part === 'puzzles' && KINDS.includes(k)) puzzles.push({ kind: k, id: v });
    else if (part === 'met by') {
      const nn = /^not needed\s*(?:·\s*(.*))?$/.exec(v);
      if (nn) notNeeded[k] = nn[1] || '';
      else { const r = /^([a-z-]+)\/(.+)$/.exec(v); if (r && KINDS.includes(r[1])) met[k] = r[1] + '/' + r[2]; }
    }
  }
  const bp = /^([a-z0-9-]+)(?:@(\d+))?$/.exec(head.blueprint || '');
  return { name: head.name || '', description: head.description || '', blueprint: head.blueprint === LOCAL ? LOCAL : bp ? bp[1] : '', blueprintVersion: bp && bp[2] ? Number(bp[2]) : 0, puzzles, met, notNeeded };
}

function render(a) {
  const out = ['---', 'name: ' + a.name];
  if (a.description) out.push('description: ' + a.description);
  if (a.blueprint) out.push('blueprint: ' + a.blueprint + (a.blueprintVersion ? '@' + a.blueprintVersion : ''));
  out.push('---', '', '## Puzzles');
  for (const p of a.puzzles) out.push('- ' + p.kind + ': ' + p.id);
  const keys = [...new Set([...Object.keys(a.met), ...Object.keys(a.notNeeded)])].sort();
  if (keys.length) {
    out.push('', '## Met by');
    for (const k of keys) out.push('- ' + k + ': ' + (k in a.notNeeded ? 'not needed' + (a.notNeeded[k] ? ' · ' + a.notNeeded[k] : '') : a.met[k]));
  }
  return out.join('\n') + '\n';
}

// every puzzle of the brain with whether it is on, once per call (the same lists the pages use)
function inventory(root) {
  const P = require('./puzzles'), kern = require('./core');
  const inv = {};
  for (const kind of KINDS) {
    let l = [];
    try { l = P.get(root, kind).puzzle.list(root); } catch { l = []; }
    inv[kind] = new Map(l.map(x => {
      const gitSourceOff = kind === 'hooks' && Array.isArray(x.sources) && x.sources.includes('git') && !require('./hook-sources').isOn(root, 'git');
      const on = kind === 'hooks' || kind === 'mcp' ? x.on !== false && !gitSourceOff
        : kind === 'rules' ? require('./rules').kernAllowed(root, x.id)
        : kind === 'agents' ? !x.off
        : kind === 'skills' ? (kernSkill(x.id) ? kern.isOn(root, 'skills:' + x.id) : true)
        : true;
      return [x.id, { kind, id: x.id, name: x.name || x.id, description: x.description || '', on, gitSourceOff, sw: hasSwitch(kind, x), git: kind === 'hooks' && Array.isArray(x.sources) && x.sources.includes('git') }];
    }));
  }
  return inv;
}
const look = (inv, ref) => { const m = /^([a-z-]+)\/(.+)$/.exec(String(ref || '')); return m && inv[m[1]] ? inv[m[1]].get(m[2]) || null : null; };

// one condition: what meets it and how far
function stateOf(root, c, a, inv, basisItems) {
  if (c.key in a.notNeeded) return { state: 'nein', reason: a.notNeeded[c.key], by: [] };
  let missingConfig = false;
  if (c.check && c.check.kind === 'config') {
    const keys = c.check.value.split('.');
    let value = require('./paths').readProjectConfig(root);
    for (const key of keys) value = value && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
    const ready = c.check.value === 'secrets.store' ? require('./secret-store').ready(root) : typeof value === 'string' && !!value.trim();
    missingConfig = !ready;
  }
  const ref = a.met[c.key];
  if (ref) {
    const p = look(inv, ref);
    if (!p) return { state: 'fehlt', by: [{ ref, missing: true }] };
    return { state: missingConfig ? 'fehlt' : p.on ? 'ok' : 'aus', ...(missingConfig ? { byCheck: true } : {}),
      gitSourceOff: p.gitSourceOff, by: [{ ref, kind: p.kind, id: p.id, name: p.name, on: p.on }] };
  }
  if (c.check && c.check.kind === 'standard') {
    const s = (basisItems || []).find(x => x.id === c.check.value);
    const map = { ok: 'ok', thin: 'teil', else: 'teil', missing: 'fehlt', no: 'nein' };
    return { state: s ? map[s.status] || 'fehlt' : 'fehlt', by: [], byCheck: true, ...(s && s.status === 'no' ? { reason: s.reason || '' } : {}) };
  }
  if (c.check && c.check.kind === 'file') {
    const host = require('./setup-detect').projectDir(root).dir;
    const there = fs.existsSync(path.join(host, c.check.value));
    return { state: there ? 'ok' : 'fehlt', by: [], byCheck: true };
  }
  if (c.check && c.check.kind === 'config') return { state: missingConfig ? 'fehlt' : 'ok', by: [], byCheck: true };
  return { state: 'fehlt', by: [] };
}
const counts = conds => {
  const states = { ok: 0, aus: 0, fehlt: 0, nein: 0, teil: 0 };
  for (const c of conds) states[c.state]++;
  return { met: states.ok + states.nein, of: conds.length, states };
};

function read(root, id, layout = locations(root, 'areas')) {
  if (!ID.test(String(id || ''))) return null;
  const file = readable(layout, id, FILE, 'BEREICH.md'), text = readText(file);
  if (text === null && id === 'basis') return { id, file, virtual: true, name: '', description: '', blueprint: 'basis', blueprintVersion: 0, puzzles: [], met: {}, notNeeded: {} };
  return text === null ? null : { id, file, ...parse(text) };
}
function idsOwn(root, layout = locations(root, 'areas')) {
  return itemIds(layout).filter(id => ID.test(id) && fs.existsSync(readable(layout, id, FILE, 'BEREICH.md')));
}

function stored(root) {
  const layout = locations(root, 'areas');
  return idsOwn(root, layout).map(id => read(root, id, layout)).filter(Boolean);
}

function blueprintOf(root, area) {
  return area.blueprint === LOCAL ? blueprints.inArea(path.join(path.dirname(area.file), blueprints.FILE))
    : area.blueprint ? blueprints.one(root, area.blueprint) : null;
}

function full(root, a, inv, basisItems) {
  const puzzles = a.puzzles.map(p => { const x = inv[p.kind] && inv[p.kind].get(p.id); return { kind: p.kind, id: p.id, name: x ? x.name : p.id, description: x ? x.description : '', exists: !!x, on: x ? x.on : false, sw: !!(x && x.sw) }; });
  // a puzzle that meets a condition belongs to the area too
  for (const ref of Object.values(a.met)) { const x = look(inv, ref); if (x && !puzzles.some(p => p.kind === x.kind && p.id === x.id)) puzzles.push({ kind: x.kind, id: x.id, name: x.name, description: x.description, exists: true, on: x.on, sw: x.sw, viaCondition: true }); }
  let bp = null;
  if (a.blueprint) {
    const b = blueprintOf(root, a);
    if (b) {
      const topics = b.topics.map(t => ({ ...t, conditions: t.conditions.map(c => ({ ...c, ...stateOf(root, c, a, inv, basisItems) })) }));
      const all = topics.flatMap(t => t.conditions);
      bp = { id: b.id, title: b.title, version: b.version, origin: b.origin, newer: a.blueprintVersion && b.version > a.blueprintVersion ? b.version : 0, topics: topics.map(t => ({ ...t, ...counts(t.conditions) })), ...counts(all) };
    } else bp = { id: a.blueprint, missing: true };
  }
  const rel = path.relative(root, a.file).split(path.sep).join('/');
  return { id: a.id, name: a.name || a.id, description: a.description, file: rel, ...(a.virtual ? { virtual: true } : {}), puzzles, on: puzzles.filter(p => p.on).length, blueprint: bp };
}

function context(root) {
  const inv = inventory(root);
  let basisItems = null;
  return { inv, basis: () => (basisItems = basisItems || require('./basis').check(root, {}).items) };
}

function list(root) {
  const ctx = context(root);
  const layout = locations(root, 'areas');
  const own = idsOwn(root, layout);
  const lang = require('./i18n').resolveLang(root);
  return (own.includes('basis') ? own : ['basis', ...own]).map(id => {
    const a = read(root, id, layout);
    const b = blueprintOf(root, a);
    const needsBasis = b && b.topics.some(t => t.conditions.some(c => c.check && c.check.kind === 'standard'));
    const f = full(root, a, ctx.inv, needsBasis ? ctx.basis() : null);
    return { id: f.id, name: f.name, description: f.description, file: f.file, ...(f.virtual ? { virtual: true } : {}), kinds: Object.fromEntries(KINDS.map(k => [k, f.puzzles.filter(p => p.kind === k).length]).filter(x => x[1])), puzzles: f.puzzles.length, on: f.on,
      board: boardView(root, board(root, id, layout), ctx.inv, lang), media: require('./area-media').list(root, id),
      blueprint: f.blueprint ? (f.blueprint.missing ? { id: f.blueprint.id, missing: true } : { id: f.blueprint.id, title: f.blueprint.title, version: f.blueprint.version, newer: f.blueprint.newer, met: f.blueprint.met, of: f.blueprint.of, states: f.blueprint.states }) : null };
  });
}

function one(root, id) {
  const a = read(root, id);
  if (!a) return null;
  const ctx = context(root);
  const lang = require('./i18n').resolveLang(root);
  const local = blueprints.inArea(path.join(path.dirname(a.file), blueprints.FILE));
  const blueprintDraft = readDraft(path.join(path.dirname(a.file), DRAFT)) || readDraft(path.join(path.dirname(a.file), blueprints.FILE));
  return { ...full(root, a, ctx.inv, ctx.basis()), secretStore: require('./secret-store').read(root), text: readText(a.file),
    localBlueprint: local, blueprintDraft, board: boardView(root, board(root, id), ctx.inv, lang), media: require('./area-media').list(root, id) };
}

const migrationWarnings = root => ['areas', 'blueprints'].flatMap(kind => locations(root, kind).warnings);
function readDraft(file) {
  const b = blueprints.inArea(file, { allowDraft: true });
  return b?.draft ? b.topics : null;
}

function designPath(file, draft) {
  const dir = path.dirname(file), blueprint = path.join(dir, blueprints.FILE);
  return draft && fs.existsSync(blueprint) && !readDraft(blueprint) ? path.join(dir, DRAFT) : blueprint;
}

function designBlueprint(id, name, input) {
  if (!input || !Array.isArray(input.topics) || typeof input.draft !== 'boolean') return { ok: false, error: 'design' };
  const line = (value, max) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '';
  const topics = input.topics.slice(0, 100).map(t => ({
    name: line(t?.name, 120), description: line(t?.description, 300),
    ...(t?.id && ID.test(t.id) ? { id: t.id } : {}),
    conditions: (Array.isArray(t?.conditions) ? t.conditions : []).slice(0, 100).map(c => ({
      text: line(c?.text, 300), needs: [...new Set((Array.isArray(c?.needs) ? c.needs : []).filter(n => blueprints.NEEDS.includes(n)))],
      ...(c?.id && ID.test(c.id) ? { id: c.id } : {}),
      ...(c?.check && ['file', 'config', 'standard'].includes(c.check.kind) ? { check: { kind: c.check.kind, value: line(c.check.value, 300) } } : {}),
    })),
  }));
  if (!input.draft && topics.some(t => !t.name || t.conditions.some(c => !c.text))) return { ok: false, error: 'design' };
  const text = blueprints.render({ id, title: line(name, 80), topics, draft: input.draft });
  const result = blueprints.parse(text, { allowDraft: input.draft });
  return result.ok ? { ok: true, text, blueprint: result.blueprint } : { ok: false, error: 'design', errors: result.errors };
}

/** Which puzzles may meet a condition (for „Puzzle wählen“): the brain's puzzles of the kinds its needs name. */
function candidates(root, need = []) {
  const inv = inventory(root);
  const kinds = [...new Set((need.length ? need : Object.keys(NEED_KIND)).flatMap(n => NEED_KIND[n] || []))];
  return kinds.flatMap(k => [...inv[k].values()].filter(p => need.includes('git-hook') && !need.includes('hook') && k === 'hooks' ? p.git : true));
}

function save(root, id, input = {}) {
  if (!ID.test(String(id || ''))) return { ok: false, error: 'id' };
  const now = read(root, id) || { name: '', description: '', blueprint: '', blueprintVersion: 0, puzzles: [], met: {}, notNeeded: {} };
  // Basis has no area.md of its own, but a board like every area (board.json in its folder): only that is saved
  if (now.virtual && (input.board !== undefined || input.arrange) && Object.keys(input).every(k => k === 'board' || k === 'arrange')) {
    const r = input.board !== undefined ? saveBoard(root, id, input.board) : { ok: true };
    if (r.ok === false) return r;
    if (input.arrange) arrange(root, id);
    return { ok: true, id, changed: [], board: boardFile(root, id) };
  }
  if (input.secretStore !== undefined && !require('./secret-store').clean(input.secretStore)) return { ok: false, error: 'secretStore' };
  const a = { name: now.name, description: now.description, blueprint: now.blueprint, blueprintVersion: now.blueprintVersion, puzzles: [...now.puzzles], met: { ...now.met }, notNeeded: { ...now.notNeeded } };
  if (typeof input.name === 'string') a.name = input.name.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!a.name) return { ok: false, error: 'name' };
  if (typeof input.description === 'string') a.description = input.description.trim().replace(/\s+/g, ' ').slice(0, 300);
  if (input.blueprint !== undefined) {
    if (!input.blueprint) { a.blueprint = ''; a.blueprintVersion = 0; }
    else if (input.blueprint === LOCAL && now.file && blueprints.inArea(path.join(path.dirname(now.file), blueprints.FILE))) { a.blueprint = LOCAL; a.blueprintVersion = 0; }
    else { const b = blueprints.one(root, input.blueprint); if (!b || b.errors) return { ok: false, error: 'blueprint' }; a.blueprint = b.id; a.blueprintVersion = b.origin === 'basis' ? 0 : b.version; }
  }
  const design = input.blueprintDesign === undefined ? null : designBlueprint(id, a.name, input.blueprintDesign);
  if (design && !design.ok) return design;
  if (design && !design.blueprint.draft) {
    if (now.blueprint === LOCAL) {
      const old = blueprintOf(root, now);
      const keys = new Set(design.blueprint.topics.flatMap(t => t.conditions.map(c => c.key)));
      for (const c of old?.topics.flatMap(t => t.conditions) || []) {
        if (!keys.has(c.key)) { delete a.met[c.key]; delete a.notNeeded[c.key]; }
      }
    }
    a.blueprint = LOCAL; a.blueprintVersion = 0;
  }
  // take the newer version of the blueprint (after the message „… hat eine neue Version geteilt“)
  if (input.takeVersion && a.blueprint) { const b = blueprints.one(root, a.blueprint); if (b && b.origin !== 'basis') a.blueprintVersion = b.version; }
  if (Array.isArray(input.puzzles)) {
    const bad = input.puzzles.find(p => !p || !KINDS.includes(p.kind) || !String(p.id || '').trim());
    if (bad) return { ok: false, error: 'puzzle' };
    a.puzzles = input.puzzles.map(p => ({ kind: p.kind, id: String(p.id).trim() }));
  }
  for (const [k, v] of Object.entries(input.met || {})) {
    if (v === null || v === '') { delete a.met[k]; continue; }
    if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(k) || !/^[a-z-]+\/[^\r\n]+$/.test(String(v)) || !KINDS.includes(String(v).split('/')[0])) return { ok: false, error: 'ref', key: k };
    a.met[k] = String(v); delete a.notNeeded[k];
  }
  for (const [k, v] of Object.entries(input.notNeeded || {})) {
    if (v === null) { delete a.notNeeded[k]; continue; }
    a.notNeeded[k] = String(v).trim().replace(/\s+/g, ' ').slice(0, 200); delete a.met[k];
  }
  const file = now.file || path.join(dirOf(root), id, FILE);
  const configResult = input.secretStore !== undefined ? require('./secret-store').save(root, input.secretStore) : null;
  mkdirp(path.dirname(file));
  const designFile = design && designPath(file, design.blueprint.draft);
  const draftFile = path.join(path.dirname(file), DRAFT);
  if (designFile) fs.writeFileSync(designFile, design.text);
  fs.writeFileSync(file, render(a));
  const changed = designFile ? [designFile] : [];
  if (designFile && !design.blueprint.draft && fs.existsSync(draftFile)) { fs.unlinkSync(draftFile); changed.push(draftFile); }
  // the board (step 3): given whole, or „arrange“ = lay out what the puzzles say about each other
  if (input.board !== undefined) saveBoard(root, id, input.board);
  if (input.arrange) arrange(root, id);
  return { ok: true, id, file, changed, ...(configResult ? { configFile: configResult.file } : {}), ...(input.board !== undefined || input.arrange ? { board: boardFile(root, id) } : {}) };
}

/**
 * The switch of a puzzle, as its own page has it (the area keeps none of its own): hooks and MCP servers their on,
 * agents Einstellungen › Agents „aus“, Trinity's skills trinity-core. Rules, conventions, workflows and own skills
 * have no switch: { ok: false, error: 'no-switch' }. Commits like the kind's own page does.
 */
function setOn(root, kind, id, on, { commit = true } = {}) {
  const inv = inventory(root);
  const p = inv[kind] && inv[kind].get(id);
  if (!p) return { ok: false, error: 'missing' };
  if (kind === 'hooks') return require('./hooks').setOn(root, id, !!on, { commit });
  if (kind === 'mcp') return require('./mcp').setOn(root, id, !!on, { commit });
  if (kind === 'rules' && kernRule(id)) { require('./core').set(root, 'rules:' + id, !!on); require('./rules').syncKern(root); require('./agent-files').syncRules(root); return { ok: true }; }
  if (kind === 'agents') {
    const R = require('./agent-roles'), off = R.settings(root).off.filter(x => x !== id);
    return R.setSettings(root, { off: on ? off : [...off, id] }, { commit });
  }
  if (kind === 'skills') {
    const s = require('./puzzles').get(root, 'skills').puzzle.list(root).find(x => x.id === id);
    if (s && kernSkill(id)) { require('./core').set(root, 'skills:' + id, !!on); return { ok: true }; }
  }
  return { ok: false, error: 'no-switch' };
}
// a skill has a switch only where trinity-core keeps one: Trinity's own skills (setup/core/SUITE.json); own and adopted ones are simply there
const kernSkill = id => require('./core').suite().parts.some(p => p.kind === 'skills' && p.name === id);
const kernRule = id => require('./core').suite().parts.some(p => p.kind === 'rules' && p.name === id);
const hasSwitch = (kind, p) => kind === 'hooks' || kind === 'mcp' || kind === 'agents' || (kind === 'skills' && !!p && kernSkill(p.id)) || (kind === 'rules' && !!p && kernRule(p.id));

function remove(root, id) {
  const a = ID.test(String(id || '')) ? read(root, id) : null;
  if (!a || a.virtual) return { ok: false, error: 'missing' };
  const layout = locations(root, 'areas');
  const dir = path.dirname(a.file);
  if (fs.existsSync(path.join(layout.legacy, id)) || fs.existsSync(path.join(dir, 'BEREICH.md')) || fs.existsSync(path.join(dir, 'brett.json'))) return { ok: false, error: 'conflict' };
  fs.rmSync(dir, { force: true, recursive: true });
  return { ok: true, dir };
}

// The board is an overview: lines are drawing, they change no puzzle.
//   { nodes: [{ id, kind: <puzzle kind> | trigger | result, ref?: 'kind/id', when?: event, text?, x, y }],
//     edges: [{ from, to, rel: loest-aus | startet | ergibt | nutzt | folgt }], notes: [{ id, x, y, text }], ink: [svg path d | { d, c, w }] }
const RELS = ['loest-aus', 'startet', 'ergibt', 'nutzt', 'folgt'];
const NID = /^[A-Za-z0-9_-]{1,40}$/;
const emptyBoard = () => ({ nodes: [], edges: [], notes: [], ink: [] });
const num = v => (Number.isFinite(+v) ? Math.max(-5000, Math.min(20000, Math.round(+v))) : 0);
function cleanBoard(b) {
  const x = b && typeof b === 'object' ? b : {};
  const nodes = (Array.isArray(x.nodes) ? x.nodes : []).slice(0, 300).filter(n => n && NID.test(String(n.id)) && (KINDS.includes(n.kind) || n.kind === 'trigger' || n.kind === 'result'))
    .map(n => ({ id: String(n.id), kind: n.kind, ...(KINDS.includes(n.kind) ? { ref: n.kind + '/' + String(n.ref || '').split('/').pop().slice(0, 80) } : {}),
      ...(n.kind === 'trigger' && n.when ? { when: String(n.when).slice(0, 40) } : {}), ...(n.text ? { text: String(n.text).slice(0, 120) } : {}), x: num(n.x), y: num(n.y) }));
  const ids = new Set(nodes.map(n => n.id));
  const edges = (Array.isArray(x.edges) ? x.edges : []).slice(0, 600).filter(e => e && ids.has(e.from) && ids.has(e.to) && e.from !== e.to && RELS.includes(e.rel)).map(e => ({ from: e.from, to: e.to, rel: e.rel }));
  const notes = (Array.isArray(x.notes) ? x.notes : []).slice(0, 100).filter(o => o && NID.test(String(o.id))).map(o => ({ id: String(o.id), x: num(o.x), y: num(o.y), text: String(o.text || '').slice(0, 500) }));
  // a stroke: its path, or { d, c, w } with a look colour (wire-1 … wire-5) and the width 2 or 4
  const PATH = d => /^[MLQCZ0-9 .,-]{1,20000}$/i.test(d), INKC = /^wire-[1-5]$/;
  const ink = (Array.isArray(x.ink) ? x.ink : []).slice(0, 200).map(s => {
    if (s && typeof s === 'object') {
      const d = String(s.d || ''), c = INKC.test(String(s.c)) ? String(s.c) : '', w = s.w === 4 ? 4 : 2;
      return PATH(d) ? (c || w !== 2 ? { d, c, w } : d) : null;
    }
    const d = String(s); return PATH(d) ? d : null;
  }).filter(Boolean);
  return { nodes, edges, notes, ink };
}
const boardFile = (root, id, layout = locations(root, 'areas')) => readable(layout, id, BOARD, 'brett.json');
function board(root, id, layout) {
  if (!ID.test(String(id || ''))) return emptyBoard();
  try { return cleanBoard(JSON.parse(fs.readFileSync(boardFile(root, id, layout), 'utf8'))); } catch { return emptyBoard(); }
}
function saveBoard(root, id, b) {
  const a = ID.test(String(id || '')) ? read(root, id) : null;
  if (!a) return { ok: false, error: 'missing' };   // Basis too: its board lies in areas/basis/board.json
  const file = boardFile(root, id);
  mkdirp(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(cleanBoard(b), null, 1) + '\n');
  return { ok: true, file };
}
// what the board shows of each card: the puzzle's name and switch, a trigger's words
function boardView(root, b, inv, lang) {
  const S = require('./hook-sources').SHARED;
  const label = w => (S[w] ? (lang === 'de' ? S[w].label[0] : S[w].label[1]) : w);
  return { ...b, nodes: b.nodes.map(n => {
    if (n.kind === 'trigger') return { ...n, label: n.text || label(n.when || '') };
    if (n.kind === 'result') return { ...n, label: n.text || '' };
    const p = look(inv, n.ref);
    return { ...n, label: p ? p.name : n.ref, exists: !!p, on: p ? p.on : false, sw: !!(p && p.sw) };
  }) };
}
/**
 * „Aus den Puzzles anordnen“: what the puzzles already say about each other, laid out in columns — triggers, hooks,
 * agents and workflows, then skills, rules, conventions and MCP servers. Places on the board stay; new cards and the
 * known lines come in. Nothing is changed in a puzzle.
 */
function arrange(root, id) {
  const a = read(root, id);
  if (!a) return { ok: false, error: 'missing' };
  const inv = inventory(root), P = require('./puzzles');
  const area = full(root, a, inv, null).puzzles.filter(p => p.exists);
  const b = board(root, id);
  const has = ref => b.nodes.find(n => n.ref === ref);
  const COL = { trigger: 0, hooks: 1, agents: 2, workflows: 2, skills: 3, rules: 3, conventions: 3, mcp: 3, result: 4 };
  const next = {}; for (const n of b.nodes) { const c = COL[n.kind]; next[c] = Math.max(next[c] || 0, n.y + 90); }
  let seq = b.nodes.length + 1;
  const freeId = () => { let i; do { i = 'n' + (seq++); } while (b.nodes.some(n => n.id === i)); return i; };
  const place = (kind, extra) => { const c = COL[kind]; const y = next[c] || 30; next[c] = y + 90; const n = { id: freeId(), kind, ...extra, x: 30 + c * 270, y }; b.nodes.push(n); return n; };
  const nodeOf = p => has(p.kind + '/' + p.id) || place(p.kind, { ref: p.kind + '/' + p.id });
  const link = (from, to, rel) => { if (!b.edges.some(e => e.from === from.id && e.to === to.id)) b.edges.push({ from: from.id, to: to.id, rel }); };
  for (const p of area) nodeOf(p);
  const inArea = (kind, pid) => area.find(p => p.kind === kind && p.id === pid);
  for (const p of area) {
    if (p.kind === 'hooks') {
      const h = P.get(root, 'hooks').puzzle.read(root, p.id) || {};
      const n = nodeOf(p);
      if (h.when) { const tr = b.nodes.find(x => x.kind === 'trigger' && x.when === h.when) || place('trigger', { when: h.when }); link(tr, n, 'loest-aus'); }
      if ((h.do || []).some(d => d.type === 'block')) { const r = b.nodes.find(x => x.kind === 'result' && x.text === 'stop') || place('result', { text: 'stop' }); link(n, r, 'ergibt'); }
    }
    if (p.kind === 'agents') {
      const g = P.get(root, 'agents').puzzle.read(root, p.id) || {};
      const n = nodeOf(p);
      for (const [field, kind, rel] of [['skills', 'skills', 'nutzt'], ['rules', 'rules', 'folgt'], ['conventions', 'conventions', 'folgt'], ['hooks', 'hooks', 'nutzt']])
        for (const x of g[field] || []) { const q = inArea(kind, (x && (x.id || x.name)) || x); if (q) link(n, nodeOf(q), rel); }
    }
    if (p.kind === 'workflows') {
      const w = P.get(root, 'workflows').puzzle.read(root, p.id) || {};
      const n = nodeOf(p);
      for (const s of w.steps || []) { const q = inArea('agents', (s && (s.agent || s.role)) || ''); if (q) link(n, nodeOf(q), 'startet'); }
    }
  }
  return saveBoard(root, id, b);
}

/** Every puzzle of the brain, for „Hinzufügen“ and „Puzzle wählen“: [{ kind, id, name, description, on, sw }]. */
const everything = root => Object.values(inventory(root)).flatMap(m => [...m.values()]);

module.exports = { parse, render, read, list, one, stored, save, remove, setOn, everything, board, saveBoard, arrange, RELS, candidates, inventory, dirOf, KINDS, NEED_KIND, FILE, BOARD, LOCAL, DRAFT, designBlueprint, designPath, migrationWarnings };
