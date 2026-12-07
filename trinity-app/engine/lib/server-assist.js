'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { forProject } = require('./i18n');

/**
 * Mit Trinity einrichten (task T-SV3E, design trinity-design/screens/anmeldung/server-mit-trinity.html, Fassung 2):
 * what an AI may do for „Server einrichten“ — in the workbench's mini chat and in any terminal, through the trinity MCP
 * (tool trinity_server), only for an admin of the connected trinity-internal. Nothing of it goes into the project:
 * the skill and the rule set come from setup/operations (the Install-Bench's suite) through the tool (do guide).
 *
 *   steps          the state of every step (GET /admin/setup) and the slide open in the workbench (engine/ui.js)
 *   guide          the skill „server-setup“ and the rule set „Betrieb“, as text for any AI
 *   prefill        fields of the OPEN slide (mail: host, port, security, user, from; backup: dir), shown green in the
 *                  workbench — never saved: the person checks and clicks „Speichern“ (decision F1)
 *   backup_check   where the backup goes, a second place, and whether it is on the same disk as the data
 *   mail_test      the test mail (after the person saved)
 *   settings       read; set only what is not secret (lib/server-mcp.js SETTABLE), in a terminal after the person's yes
 *   errors         errors and warnings of the last hours
 *
 * Secrets never pass: no field for a password, a key or a token — the AI points to the field of the slide.
 *
 * Where the open slide and the filled fields travel (1.65): with a running workbench (its note .cache/workbench.json)
 * over its routes and the live event server-prefill, as before; without one — trinity-internal in the browser, where the
 * server runs this module in the person's folder (lib/bridge.js) — through a small file in that folder
 * (.cache/server-setup.json): the page reports its slide and picks the fields up (engine/lib/platform-http.js).
 */
const FIELDS = { mail: ['host', 'port', 'security', 'user', 'from'], backup: ['dir'] };
const SECURITY = ['starttls', 'tls', 'none'];
const SECRET = /pass|pw\b|secret|key|token|geheim|schl/i;
const OPERATIONS = path.join(__dirname, '..', '..', 'setup', 'operations');

/** Her proposal for the fields of one slide, checked: { ok, fields } or { ok: false, error, field? }. */
function prefillOf(step, fields) {
  if (!FIELDS[step]) return { ok: false, error: 'step' };
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return { ok: false, error: 'empty' };
  const out = {};
  for (const [k, v] of Object.entries(fields)) { // one field at a time
    if (SECRET.test(k)) return { ok: false, error: 'secret', field: k };
    if (!FIELDS[step].includes(k)) return { ok: false, error: 'field', field: k };
    const s = String(v == null ? '' : v).trim().slice(0, 300);
    if (/[\r\n]/.test(s)) return { ok: false, error: 'field', field: k };
    if (k === 'port' && s && !/^\d{1,5}$/.test(s)) return { ok: false, error: 'field', field: k };
    if (k === 'security' && s && !SECURITY.includes(s)) return { ok: false, error: 'field', field: k };
    out[k] = s;
  }
  if (!Object.keys(out).length) return { ok: false, error: 'empty' };
  return { ok: true, fields: out };
}

/** The skill and the rule set of the Install-Bench's suite, without their frontmatter. */
function guide() {
  const body = f => { try { return fs.readFileSync(path.join(OPERATIONS, f), 'utf8').replace(/^---[\s\S]*?---\s*/, '').trim(); } catch { return ''; } };
  return { skill: body('skills/server-setup/SKILL.md'), rules: body('rules/operations/RULES.md') };
}

// the browser's channel (1.65): the open slide and her last proposal, in the person's folder of the bridge
const channelFile = root => path.join(root, '.cache', 'server-setup.json');
function channel(root) { try { return JSON.parse(fs.readFileSync(channelFile(root), 'utf8')) || {}; } catch { return {}; } }
function writeChannel(root, c) { fs.mkdirSync(path.dirname(channelFile(root)), { recursive: true }); fs.writeFileSync(channelFile(root), JSON.stringify(c) + '\n'); }
/** The page reports its open slide ('' when none). */
function whereSet(root, step) { const c = channel(root); c.where = /^[a-z]{0,20}$/.test(String(step || '')) ? String(step || '') : ''; if (!c.where) delete c.prefill; writeChannel(root, c); }
/** The page picks her last proposal up, once: { step, fields, n } or null. */
function prefillTake(root) { const c = channel(root); const p = c.prefill || null; if (p) { delete c.prefill; writeChannel(root, c); } return p; }
const hasWorkbench = root => fs.existsSync(path.join(root, '.cache', 'workbench.json'));

// the running workbench of this project (its note in .cache/workbench.json), for the open slide and the prefill
function workbench(root) {
  try { const w = JSON.parse(fs.readFileSync(path.join(root, '.cache', 'workbench.json'), 'utf8')); return { port: w.port, key: String(w.key || '') }; } catch { return { port: parseInt(process.env.TRINITY_UI_PORT || '3040', 10), key: '' }; }
}
function ask(root, method, route, body) {
  const { port, key } = workbench(root);
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : '';
    const req = http.request({ host: '127.0.0.1', port, path: route, method, timeout: 4000,
      headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...(key ? { 'x-trinity-key': key } : {}) } }, res => {
      let out = '';
      res.on('data', d => { out += d; });
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(out) }); } catch { resolve({ status: res.statusCode, body: null }); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0, body: null }));
    req.end(data || undefined);
  });
}
const openSlide = async root => {
  if (!hasWorkbench(root)) return String(channel(root).where || '');
  const r = await ask(root, 'GET', '/api/server-setup/where'); return r.status === 200 && r.body ? String(r.body.step || '') : null;
};
// her proposal without a running workbench: only into the open slide, kept until the page picks it up
function prefillFile(root, step, fields) {
  const c = channel(root);
  if ((c.where || '') !== step) return { status: 409, body: { open: c.where || '' } };
  c.prefill = { step, fields, n: ((c.prefill && c.prefill.n) || 0) + 1, at: new Date().toISOString() };
  writeChannel(root, c);
  return { status: 200, body: { ok: true } };
}

async function call(root, args = {}) {
  const t = forProject(root); // texts in the project's language
  const platform = require('./platform');
  const c = platform.connection(root);
  if (!c.url) return { error: t('pzai.server.none') };
  if (!c.person || c.person.role !== 'admin') return { error: t('pzai.server.admin') };
  const mcp = require('./server-mcp');
  switch (args.do || 'steps') {
    case 'steps': {
      const s = await platform.serverSetup(root);
      if (!s.ok) return { error: t('pzai.server.fail', { error: s.error }) };
      return { result: { steps: s.steps.map(x => ({ id: x.id, state: x.state, facts: x.facts || {} })), open: await openSlide(root) } };
    }
    case 'guide': return { result: guide() };
    case 'prefill': {
      const p = prefillOf(String(args.step || ''), args.fields);
      if (!p.ok) return { error: t('pzai.server.prefill.' + p.error, { field: p.field || '', steps: Object.keys(FIELDS).join(', '), fields: (FIELDS[args.step] || []).join(', ') }) };
      const r = hasWorkbench(root) ? await ask(root, 'POST', '/api/server-setup/prefill', { step: args.step, fields: p.fields }) : prefillFile(root, args.step, p.fields);
      if (r.status === 0) return { error: t('pzai.server.nowb') };
      if (r.status === 409) return { error: t('pzai.server.where', { step: String(args.step), open: (r.body && r.body.open) || '—' }) };
      if (r.status !== 200) return { error: t('pzai.server.fail', { error: String((r.body && r.body.error) || r.status) }) };
      return { result: { shown: true, saved: false, step: args.step, fields: Object.keys(p.fields) } };
    }
    case 'backup_check': {
      const s = await platform.serverSetup(root);
      if (!s.ok) return { error: t('pzai.server.fail', { error: s.error }) };
      const b = (s.steps.find(x => x.id === 'backup') || {});
      return { result: { state: b.state || '', ...(b.facts || {}) } };
    }
    case 'mail_test': return mcp.call(root, 'server_mail_test', { to: String(args.to || '') });
    case 'settings': return mcp.call(root, 'server_settings', { do: args.settings ? 'set' : 'read', settings: args.settings });
    case 'errors': return mcp.call(root, 'server_errors', { hours: args.hours });
    default: return { error: t('pzai.server.do', { known: 'steps, guide, prefill, backup_check, mail_test, settings, errors' }) };
  }
}

module.exports = { FIELDS, prefillOf, guide, call, whereSet, prefillTake };
