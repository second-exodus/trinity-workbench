'use strict';

const os = require('node:os');
const RS = require('./agent-runner-serve');

/**
 * runner setup — this machine as a Runner of trinity-internal, asked step by step like config.cmd of an Azure DevOps
 * agent (Runner-Paket, step 1; design trinity-design/runner-seite, version 4; docs/agent-laeufe.md › Runner):
 *
 *   1. the internal's address (checked at /api/v1/about)
 *   2. the code an admin made in the internal (Runner › Runner anmelden)
 *   3. a name for this machine (default: its own name) and 4. its owner
 *   5. its keys as NAME=Wert into runner.env (only the names go to the internal)
 *   then: which of Claude Code / Codex it found, joining, and — when wished — as a service (lib/runner-service.js:
 *   again by itself with the computer or the sign-in, and after a crash), else starting right away in this window.
 *
 *   node trinity.js runner setup [<server>] [--code …] [--name …] [--owner …] [--mcp a,b] [--dir …] [--key NAME=Wert]…
 *                                [--again] [--service | --no-service] [--no-start] [--yes]
 *
 * Every flag answers its question. --yes takes the default for every question left and asks nothing (scripts, the
 * package's config without a terminal); what has no default (address, code) must then come as a flag. A wrong code
 * or a taken name asks again (the server keeps the code until a runner joined with it).
 *
 *   setup({ ask, say, t, opts }) → { ok, name, group, start } | { ok: false, error }
 *     ask(prompt) → the typed line (readline in the CLI, a list in the tests); say(line) prints; t the texts.
 */

// „no“ in the 13 languages of the texts (rsu.yn: J/n, O/n, S/n, E/h, Д/н …); anything else, or Enter, is the default
const NO = /^(n|h|н|いいえ|아니|否|不|لا|नहीं)/i;
const KEY = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/;
// a typed value in quotes is the value without them, as runner.env itself reads it
const keyOf = line => { const m = KEY.exec(line); if (!m) return null; const q = /^(['"])(.*)\1$/.exec(m[2]); const v = q ? q[2] : m[2]; return v ? [m[1], v] : null; };
const TRIES = 3;

// the suggested name: this machine's own, without its network domain (a router may add a long one), in the form the
// server takes (a–z, 0–9, hyphens, at most 63)
const machineName = (host = os.hostname()) => String(host).split('.')[0].toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'runner';

async function reachable(url) {
  try {
    const r = await fetch(url + '/api/v1/about', { signal: AbortSignal.timeout(10000) });
    const b = r.ok ? await r.json().catch(() => null) : null;
    return b && b.contract ? b : null;
  } catch { return null; }
}

async function setup({ ask, say = console.log, t, opts = {}, svc = require('./runner-service') }) {
  const auto = !!opts.yes;
  const q = async (text, def = '') => {
    if (auto) return def;
    const a = String((await ask(def ? `${text} [${def}]: ` : `${text}: `)) || '').trim();
    return a || def;
  };
  const confirm = async (text, def, given) => {
    if (given !== undefined) return !!given;
    if (auto) return def;
    const a = String((await ask(`${text} (${t(def ? 'rsu.yn' : 'rsu.ny')}): `)) || '').trim();
    return a ? !NO.test(a) : def;
  };
  const missing = what => { say(t('rsu.err.missing', { what })); return { ok: false, error: 'missing' }; };

  say(t('rsu.hello'));
  const was = RS.status();
  if (was.ok) {
    say(t('rsu.already', { name: was.name, group: was.group, url: was.url }));
    if (!(await confirm(t('rsu.again'), false, opts.again))) return { ok: true, name: was.name, group: was.group, start: await confirm(t('rsu.start'), true, opts.start), again: false };
    // the old runner leaves the internal too (its held run goes back into the queue), then this machine forgets it
    const conf = RS.readConf();
    await RS.call(conf, 'POST', '/runner/leave').catch(() => null);
    RS.leave();
  }

  // 1 · the address
  const normalize = require('./platform').normalizeUrl;
  let url = '', about = null;
  for (let i = 0; i < TRIES && !about; i++) {
    const given = i === 0 ? String(opts.server || '') : '';
    const raw = given || await q(t('rsu.server'), (was.ok && was.url) || '');
    if (!raw) return missing(t('rsu.server'));
    url = normalize(raw);
    about = url ? await reachable(url) : null;
    if (!about) { say(t('rsu.server.bad')); if (auto || given && i === TRIES - 1) return { ok: false, error: 'unreachable' }; }
  }
  if (!about) return { ok: false, error: 'unreachable' };
  say(t('rsu.server.ok', { name: about.name || url }));

  // 2 · the code, 3 · the name, 4 · the owner
  let code = String(opts.code || '') || await q(t('rsu.code'));
  if (!code) return missing(t('rsu.code'));
  let name = String(opts.name || '') || await q(t('rsu.name'), machineName());
  const owner = String(opts.owner || '') || await q(t('rsu.owner'));

  // 5 · the keys
  const have = Object.keys(RS.keys());
  if (have.length) say(t('rsu.keys.have', { names: have.join(', ') }));
  const add = {};
  for (const k of [].concat(opts.keys || [])) { const kv = keyOf(k); if (kv) add[kv[0]] = kv[1]; else say(t('rsu.key.bad')); }
  if (!auto) {
    for (;;) {
      const line = String((await ask(t('rsu.key') + ': ')) || '').trim();
      if (!line) break;
      const kv = keyOf(line);
      if (kv) add[kv[0]] = kv[1]; else say(t('rsu.key.bad'));
    }
  }
  if (Object.keys(add).length) { RS.setKeys(add); say(t('rsu.key.saved', { n: Object.keys(RS.keys()).length, file: RS.envFileOf() })); }

  // what it can run with
  const programs = RS.can({}).programs.map(p => (p === 'codex' ? 'Codex' : 'Claude Code'));
  say(programs.length ? t('rsu.programs', { list: programs.join(', ') }) : t('rsu.programs.none'));

  // joining: a wrong code or a taken name asks again
  let r = null;
  for (let i = 0; i < TRIES; i++) {
    r = await RS.join(url, code, { name, owner, mcp: opts.mcp || '', dir: opts.dir || '' });
    if (r.ok) break;
    if (r.error === 'code') { say(t('rsu.err.code')); if (auto) break; code = await q(t('rsu.code')); if (!code) break; continue; }
    if (r.error === 'name' || r.error === 'name-taken') { say(t('rsu.err.name')); if (auto) break; name = await q(t('rsu.name')); if (!name) break; continue; }
    say(r.error === 'unreachable' ? t('rsu.err.unreachable') : t('rsu.err.other', { error: r.error }));
    break;
  }
  if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'join' };
  say(t('rsu.joined', { name: r.name, group: r.group }));
  // as a service (lib/runner-service.js): it starts again by itself; asked by default, with --yes only on --service
  const k = svc.kind();
  if (await confirm(t('rsu.service.ask.' + k), !auto, opts.service)) {
    const s = svc.install();
    if (s.ok) {
      say(t('rsu.service.ok.' + k, { log: require('node:path').join(require('node:path').dirname(RS.confFile()), 'runner.log') }));
      if (k === 'systemd' && !s.boot) say(t('rsu.service.noboot', { user: os.userInfo().username }));
      if (k === 'autostart') svc.startWindow();
      return { ok: true, name: r.name, group: r.group, start: false, service: k, again: was.ok };
    }
    say(t('rsu.service.err', { error: s.error, cmd: (svc.startHint ? svc.startHint() : 'node trinity.js runner serve') }));
  }
  const start = await confirm(t('rsu.start'), true, opts.start);
  if (!start) say(t('rsu.later', { cmd: (svc.startHint ? svc.startHint() : 'node trinity.js runner serve') }));
  return { ok: true, name: r.name, group: r.group, start, service: '', again: was.ok };
}

module.exports = { setup, NO, machineName };
