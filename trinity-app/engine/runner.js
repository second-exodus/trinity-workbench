#!/usr/bin/env node
'use strict';
/**
 * runner.js — this machine as a Runner of the internal (task T-AL6J S7; lib/agent-runner-serve.js, docs/agent-laeufe.md).
 *
 *   node trinity.js runner setup [<server>] [--code …] [--name …] [--owner …] [--key NAME=Wert]… [--yes]
 *                               asks step by step like config.cmd of an Azure DevOps agent, joins, starts on request
 *                               (lib/runner-setup.js)
 *   node trinity.js runner service install|remove|status   as a service: again by itself after a restart or crash
 *                               (lib/runner-service.js: Windows Autostart window, macOS launchd, Linux systemd)
 *   node trinity.js runner join <server> --code ABC-123 [--name team-rechner-01] [--owner "Server im Büro"]
 *                               [--mcp mail,azure-devops] [--dir <folder for the clones>]
 *   node trinity.js runner serve [--once]    take runs from the queue until stopped (--once: one look, one run)
 *   node trinity.js runner status            who it is and what it can
 *   node trinity.js runner leave             forget the key here
 *
 * Its keys: one NAME=value per line in ~/.trinity/runner.env (TRINITY_HOME). Only the names go to the internal.
 */
const path = require('node:path');
// the Node that runs the runner first on the PATH: its runs and a project's hooks call `node`, and the Runner-Paket
// brings its own (engine/pack-runner.js) — however it was started: config, run, the service or the Autostart window
const nodeDir = path.dirname(process.execPath);
if (!String(process.env.PATH || '').split(path.delimiter).includes(nodeDir)) process.env.PATH = nodeDir + path.delimiter + (process.env.PATH || '');
const R = require('./lib/agent-runner-serve');

const [, , ...args] = process.argv;
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] || '' : ''; };
const flags = new Set(['--code', '--name', '--owner', '--mcp', '--dir', '--server', '--key']);
const all = name => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
const plain = args.filter((a, i) => !a.startsWith('--') && !flags.has(args[i - 1]));
const [cmd, server] = plain;
const out = o => console.log(JSON.stringify(o, null, 2));

(async () => {
  if (cmd === 'setup') {
    const rl = require('node:readline').createInterface({ input: process.stdin, output: process.stdout });
    let ended = false;
    rl.on('close', () => { ended = true; });
    const ask = prompt => (ended ? Promise.resolve('') : new Promise(ok => rl.question(prompt, ok)));
    let t;
    try { t = require('./lib/i18n').forProject(process.cwd()); } catch { t = require('./lib/i18n').translator(); }
    const r = await require('./lib/runner-setup').setup({ ask, t, opts: {
      server: opt('--server') || server || '', code: opt('--code'), name: opt('--name'), owner: opt('--owner'), mcp: opt('--mcp'), dir: opt('--dir'),
      keys: all('--key'), yes: args.includes('--yes'), ...(args.includes('--again') ? { again: true } : {}), ...(args.includes('--no-start') ? { start: false } : {}),
      ...(args.includes('--service') ? { service: true } : args.includes('--no-service') ? { service: false } : {}),
    } });
    rl.close();
    if (!r.ok) process.exit(1);
    if (!r.start) return;
    const s = await R.serve();
    if (!s.ok) { console.error(s.error === 'running' ? t('rsu.err.running', { pid: s.pid }) : s.error); process.exit(1); }
    return;
  }
  // the runner as a service (lib/runner-service.js): install · remove · status
  if (cmd === 'service') {
    const SVC = require('./lib/runner-service');
    let t;
    try { t = require('./lib/i18n').forProject(process.cwd()); } catch { t = require('./lib/i18n').translator(); }
    const what = plain[1] || 'status';
    if (what === 'install') {
      if (!R.status().ok) { console.error(t('rsu.service.notjoined')); process.exit(1); }
      const s = SVC.install();
      if (!s.ok) { console.error(t('rsu.service.err', { error: s.error, cmd: SVC.startHint() })); process.exit(1); }
      console.log(t('rsu.service.ok.' + s.kind, { log: require('node:path').join(require('node:path').dirname(R.confFile()), 'runner.log') }));
      if (s.kind === 'systemd' && !s.boot) console.log(t('rsu.service.noboot', { user: require('node:os').userInfo().username }));
      if (s.kind === 'autostart') SVC.startWindow();
      return;
    }
    if (what === 'remove') { SVC.remove(); console.log(t('rsu.service.removed', { cmd: SVC.startHint() })); return; }
    out(SVC.state());
    return;
  }
  if (cmd === 'join') {
    if (!server || !opt('--code')) { console.error('node trinity.js runner join <server> --code <code> [--name …] [--mcp a,b]'); process.exit(2); }
    const r = await R.join(server, opt('--code'), { name: opt('--name'), owner: opt('--owner'), mcp: opt('--mcp'), dir: opt('--dir') });
    if (!r.ok) { console.error('Nicht angemeldet: ' + r.error); process.exit(1); }
    console.log(`Angemeldet als Runner ${r.name} in Gruppe ${r.group}. Schlüssel in ${R.envFileOf()} (NAME=Wert). Starten: node trinity.js runner serve`);
    return;
  }
  if (cmd === 'serve') {
    const r = await R.serve({ once: args.includes('--once') });
    if (!r.ok) { console.error(r.error === 'not-joined' ? 'Noch kein Runner: node trinity.js runner join <server> --code <code>' : r.error); process.exit(1); }
    if (args.includes('--once')) out(r);
    return;
  }
  if (cmd === 'status') { out(R.status()); return; }
  if (cmd === 'leave') { out(R.leave()); return; }
  console.log('node trinity.js runner setup | service install|remove|status | join <server> --code <code> | serve [--once] | status | leave');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
