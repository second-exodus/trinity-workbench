'use strict';

const sd = require('./setup-detect');
const pm = require('./puzzle-map');
const areas = require('./setup-areas');
const basis = require('./basis');
const analyse = require('./setup-analyse');
const vorlage = require('./setup-template');

function readLarge(req, limit) {
  return new Promise((done, fail) => {
    const parts = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { fail(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { done(n ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (e) { fail(e); } });
    req.on('error', fail);
  });
}

/**
 * The routes of Setup v3 (engine/ui.js hands every /api/setup/… here). Docs: trinity-app/docs/setup.md
 *
 *   GET  /api/setup/detect             the state of the folder and the check list (setup-detect.js)
 *   GET  /api/setup/scan               what the file rules find, as a map with every kind (puzzle-map.js)
 *   GET  /api/setup/areas?lang=        Trinity's areas (+ the catalogue's), and what the project suggests
 *   POST /api/setup/offers             { areas, source: internal|community } → packages for these areas
 *   POST /api/setup/puzzles            { areas, community? } → the shared puzzles that fit them (setup-puzzles.js)
 *   POST /api/setup/basis              { areas, lang } → the standards that count, there or missing
 *   GET  /api/setup/stocktake?lang=      the Bestandsaufnahme of a full project, read only (lib/stocktake.js); the setup run decides
 *   GET  /api/setup/puzzle-rules       the Puzzle-Regeln with Trinity's proposals (lib/puzzle-rules.js), read only
 *   GET  /api/setup/ai                 the KI connections, their templates, and the assistants on this machine
 *   POST /api/setup/ai/add             { template } → a connection from a template (Copilot, Ollama …)
 *   POST /api/setup/analyse            { connection, scope, lang } → the live analysis as a stream (text/event-stream)
 *   GET  /api/setup/analysis           the last analysis and its proposal for „Verknüpfen“
 *   POST /api/setup/join               { name, email, role, areas } → your entry in the team list
 *   POST /api/setup/repair             write the configuration again from what is there
 *   GET  /api/setup/company              Firma fragen: does the company have this project already? (setup-company.js check)
 *   POST /api/setup/fetch              { id, url?, switch? } → fetch it from its repository instead of setting it up
 *
 * Setup-Vorlage (lib/setup-template.js, docs/setup-vorlage.md):
 *   GET  /api/setup/templates           the templates on trinity-internal
 *   POST /api/setup/template            { id } → one of them into .cache/templates: { token, item, answers, summary }
 *   POST /api/setup/template/file       { data: base64 } (up to 200 MB) → the same from a .trinity-template file
 *   POST /api/setup/template/export     { title, description, items, answers } → { ok, name, bytes } a file in .cache/templates
 *   GET  /api/setup/template/download?name=   that file, to save
 *
 * After the setup, Einstellungen › <Puzzle> › Ordner (puzzle-map.js; paths relative to the project folder):
 *   GET  /api/setup/map?kind=          one kind: Neues in, Gelesen aus, Teil in
 *   POST /api/setup/map/read           { kind, read: [paths] } → Gelesen aus, a commit
 *   POST /api/setup/map/plan           { kind, to } → what a new „Neues in“ touches (names in the old folder, clashes)
 *   POST /api/setup/map/write          { kind, to, take } → Neues in; take = mitnehmen, else liegen lassen; a commit
 */
async function handle(req, res, url, { root, json, readBody }) {
  const route = url.pathname.slice('/api/setup/'.length);
  const lang = url.searchParams.get('lang') || 'en';
  // a template file comes large (base64 in JSON): read here with its own limit, not with readBody's 1 MB
  if (req.method === 'POST' && route === 'template/file') {
    const raw = await readLarge(req, 280e6).catch(() => null);
    if (!raw) return json(res, 413, { ok: false, error: 'too-large' }), true;
    const r = await vorlage.load(root, { data: raw.data });
    return json(res, r.ok ? 200 : 400, r), true;
  }
  if (req.method === 'GET' && route === 'template/download') {
    const name = String(url.searchParams.get('name') || '');
    const file = require('node:path').join(vorlage.cacheDir(root), name);
    if (!/^[a-z0-9][a-z0-9-]*\.trinity-(?:template|vorlage)$/.test(name) || !require('node:fs').existsSync(file)) return json(res, 404, { error: 'missing' }), true;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` });
    require('node:fs').createReadStream(file).pipe(res);
    return true;
  }
  const body = req.method === 'POST' ? await readBody(req).catch(() => ({})) : {};

  if (req.method === 'GET' && route === 'templates') return json(res, 200, await vorlage.templates(root)), true;
  if (req.method === 'POST' && route === 'template') { const r = await vorlage.load(root, { id: String(body.id || '') }); return json(res, r.ok ? 200 : 400, r), true; }
  if (req.method === 'POST' && route === 'template/export') {
    const items = Array.isArray(body.items) ? body.items.filter(i => i && typeof i === 'object').map(i => ({ kind: String(i.kind || ''), name: String(i.name || '') })) : [];
    const r = await vorlage.exportFile(root, { title: body.title, description: body.description, topic: body.topic, items, answers: Array.isArray(body.answers) ? body.answers.map(String) : undefined });
    const { file, ...shown } = r;
    return json(res, r.ok ? 200 : 400, shown), true;
  }

  if (req.method === 'GET' && route === 'map') { const e = pm.entry(root, url.searchParams.get('kind') || ''); return json(res, e ? 200 : 404, e || { error: 'kind' }), true; }
  if (req.method === 'POST' && route === 'map/read') { const r = pm.setRead(root, String(body.kind || ''), body.read, { commit: true }); return json(res, r.ok ? 200 : 400, r), true; }
  if (req.method === 'POST' && route === 'map/plan') { const p = pm.planWrite(root, String(body.kind || ''), String(body.to || '')); return json(res, p.error ? 400 : 200, p.error ? p : { names: p.names, clash: p.clash }), true; }
  if (req.method === 'POST' && route === 'map/write') { const r = pm.setWrite(root, String(body.kind || ''), String(body.to || ''), { take: body.take === true, commit: true }); return json(res, r.ok ? 200 : 400, r), true; }
  if (req.method === 'GET' && route === 'detect') return json(res, 200, sd.detect(root, url.searchParams.get('fresh') ? { assistants: sd.assistants({ fresh: true }) } : {})), true;
  if (req.method === 'GET' && route === 'scan') { const s = pm.scan(root); return json(res, 200, { ...s, map: pm.fromScan(root, s), saved: pm.read(root) }), true; }
  if (req.method === 'GET' && route === 'areas') return json(res, 200, { ...areas.list(root, lang), hints: areas.hints(root, lang) }), true;
  if (req.method === 'POST' && route === 'puzzles') return json(res, 200, await require('./setup-puzzles').matching(root, Array.isArray(body.areas) ? body.areas.map(String) : [], { community: body.community === true })), true;
  if (req.method === 'POST' && route === 'offers') return json(res, 200, areas.offers(root, Array.isArray(body.areas) ? body.areas.map(String) : [], { source: body.source === 'community' ? 'community' : 'internal' })), true;
  if (req.method === 'GET' && route === 'stocktake') return json(res, 200, require('./stocktake').view(root, { lang })), true;
  if (req.method === 'GET' && route === 'puzzle-rules') return json(res, 200, { ok: true, ...require('./puzzle-rules').list(root) }), true;
  if (req.method === 'POST' && route === 'basis') return json(res, 200, { standards: basis.list(root, Array.isArray(body.areas) ? body.areas.map(String) : [], body.lang || lang) }), true;

  if (req.method === 'GET' && route === 'ai') {
    const ai = require('./ai');
    return json(res, 200, { ...ai.view(root), assistants: sd.assistants() }), true;
  }
  if (req.method === 'POST' && route === 'ai/add') {
    const ai = require('./ai');
    const tpl = ai.templates(root).find(x => x.template === String(body.template || ''));
    if (!tpl) return json(res, 400, { ok: false, error: 'template' }), true;
    const { template, install, ...conn } = tpl;
    const exists = ai.all(root).find(c => c.via === conn.via && (c.url || '') === (conn.url || '') && (c.command || '') === (conn.command || ''));
    if (exists) return json(res, 200, { ok: true, connection: exists, existed: true }), true;
    const r = ai.save(root, { ...conn, name: conn.name || template }, { commit: false });
    if (r.ok && r.connection) await ai.check(root, r.connection.id).catch(() => null);
    return json(res, r.ok ? 200 : 400, r), true;
  }
  if (req.method === 'POST' && route === 'analyse') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const ctrl = new AbortController();
    req.on('close', () => ctrl.abort());
    const send = e => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`); };
    try {
      await analyse.run(root, { connection: String(body.connection || ''), model: body.model, scope: body.scope === 'code' ? 'code' : 'names', lang: body.lang || lang, signal: ctrl.signal }, send);
    } catch (e) { send({ type: 'error', code: 'crash', detail: String(e.message || e).slice(0, 300) }); }
    res.end();
    return true;
  }
  if (req.method === 'GET' && route === 'analysis') {
    const fs = require('node:fs');
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(analyse.fileOf(root), 'utf8')); } catch { /* none yet */ }
    return json(res, 200, { analysis: saved, map: saved ? analyse.asMap(root, saved) : null }), true;
  }
  if (req.method === 'POST' && route === 'join') {
    const who = sd.whoAmI(sd.projectDir(root).dir);
    const file = sd.joinTeam(root, { name: String(body.name || who.name || ''), email: String(body.email || who.email || ''), role: String(body.role || ''), areas: Array.isArray(body.areas) ? body.areas.map(String) : [] });
    let committed = false;
    if (body.commit) { try { committed = !!require('./flows').commitChangedFiles(root, [require('node:path').join(root, file)], 'trinity: team', false).committed; } catch { /* stays local */ } }
    return json(res, 200, { ok: true, file, committed }), true;
  }
  if (req.method === 'POST' && route === 'repair') return json(res, 200, sd.repair(root)), true;
  if (req.method === 'GET' && route === 'company') return json(res, 200, await require('./setup-company').check(root)), true;
  if (req.method === 'POST' && route === 'fetch') {
    const { runScript } = require('./orchestrate');
    const r = await require('./setup-company').holen(root, { id: String(body.id || ''), url: String(body.url || ''), switch: body.switch === true, run: name => runScript(root, name, []) });
    return json(res, 200, r), true;
  }
  return false;
}

module.exports = { handle };
