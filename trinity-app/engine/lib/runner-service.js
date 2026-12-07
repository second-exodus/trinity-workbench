'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

/**
 * The runner as a service (Runner-Paket, step 2; docs/agent-laeufe.md › Runner): it starts again by itself — with
 * the computer or the person's sign-in, and after a crash — without a workbench and without a terminal left open.
 *
 *   Windows  a visible, minimized window „Trinity Runner“ from the Autostart folder, at sign-in. Never hidden and no
 *            service program of our own: Defender reported a hidden start (conhost --headless) as a malware pattern,
 *            and ASR blocks an unsigned exe on company PCs (T-AS7D, docs/autostart.md). A real Windows service before
 *            anyone signs in needs a signed service program — open.
 *   macOS    a LaunchAgent ~/Library/LaunchAgents/com.trinity.runner.plist: at sign-in, again after a crash
 *            (KeepAlive when it did not end well), its output in ~/.trinity/runner.log.
 *   Linux    a systemd user service ~/.config/systemd/user/trinity-runner.service, Restart=on-failure. With lingering
 *            (loginctl enable-linger) it starts at boot before anyone signs in, else at sign-in.
 *
 *   install({ run }) → { ok, kind, file, boot? } · remove({ run }) → { ok } · state({ run }) → { ok, kind, installed, file }
 *   run(cmd, args) → { status, stdout } — spawnSync; the tests pass their own and look at the files.
 * It runs `<this node> <engine/runner.js> serve` of this Trinity: moving the folder needs install again.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const script = () => path.join(__dirname, '..', 'runner.js');
const LABEL = 'com.trinity.runner';
const UNIT = 'trinity-runner.service';
const kind = (p = process.platform) => (p === 'win32' ? 'autostart' : p === 'darwin' ? 'launchd' : 'systemd');
const shortcut = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Trinity Runner.lnk');
const plistFile = () => path.join(os.homedir(), 'Library', 'LaunchAgents', LABEL + '.plist');
const unitFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user', UNIT);
const fileOf = (p = process.platform) => ({ autostart: shortcut, launchd: plistFile, systemd: unitFile })[kind(p)]();
const sh = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, ...opts }); return { status: r.error ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '' }; };

// the environment the runner needs when it is not started from a terminal: its home (when set) and the PATH, so it
// finds git, claude and codex as it does here
const envOf = () => ({ ...(process.env.TRINITY_HOME ? { TRINITY_HOME: process.env.TRINITY_HOME } : {}), PATH: process.env.PATH || '' });
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// systemd: a word of ExecStart= or Environment= with spaces, quotes or backslashes goes in double quotes, those two
// escaped; % is doubled. WorkingDirectory= takes no quotes: the path as it is, spaces too (systemd-analyze verify)
const unitWord = s => { const v = String(s).replace(/%/g, '%%'); return /[\s"'\\]/.test(v) ? '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"' : v; };

function plist() {
  const env = Object.entries(envOf()).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(process.execPath)}</string><string>${xml(script())}</string><string>serve</string></array>
  <key>WorkingDirectory</key><string>${xml(home())}</string>
  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(path.join(home(), 'runner.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(path.join(home(), 'runner.log'))}</string>
</dict>
</plist>
`;
}

function unit() {
  const env = Object.entries(envOf()).map(([k, v]) => `Environment=${unitWord(k + '=' + v)}`).join('\n');
  return `[Unit]
Description=Trinity Runner: takes agent runs from trinity-internal
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${[process.execPath, script(), 'serve'].map(unitWord).join(' ')}
WorkingDirectory=${home().replace(/%/g, '%%')}
${env}
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
`;
}

function install({ run = sh, platform = process.platform } = {}) {
  const k = kind(platform), file = fileOf(platform);
  fs.mkdirSync(home(), { recursive: true });
  if (k === 'autostart') {
    // the values go in through the environment: no quoting of paths inside the PowerShell text
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:TR_LNK); $s.TargetPath = $env:TR_NODE; $s.Arguments = $env:TR_ARGS; $s.WorkingDirectory = $env:TR_DIR; $s.WindowStyle = 7; $s.Description = "Trinity Runner"; $s.Save()'],
    { stdio: 'ignore', env: { ...process.env, TR_LNK: file, TR_NODE: process.execPath, TR_ARGS: `"${script()}" serve`, TR_DIR: home() } });
    return r.status === 0 && fs.existsSync(file) ? { ok: true, kind: k, file, boot: false } : { ok: false, kind: k, error: 'autostart' };
  }
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  if (k === 'launchd') {
    fs.writeFileSync(file, plist());
    const uid = String(process.getuid ? process.getuid() : '');
    run('launchctl', ['bootout', `gui/${uid}/${LABEL}`]);   // an older one first (fails quietly when there is none)
    const r = run('launchctl', ['bootstrap', `gui/${uid}`, file]);
    return r.status === 0 ? { ok: true, kind: k, file, boot: false } : { ok: false, kind: k, file, error: 'launchctl' };
  }
  fs.writeFileSync(file, unit());
  if (run('systemctl', ['--user', 'daemon-reload']).status !== 0) return { ok: false, kind: k, file, error: 'systemctl' };
  const r = run('systemctl', ['--user', 'enable', '--now', UNIT]);
  if (r.status !== 0) return { ok: false, kind: k, file, error: 'systemctl' };
  // at boot without a sign-in only with lingering; many systems let a person switch it on for themselves
  const user = os.userInfo().username;
  const boot = run('loginctl', ['--no-ask-password', 'enable-linger', user]).status === 0;
  return { ok: true, kind: k, file, boot };
}

function remove({ run = sh, platform = process.platform } = {}) {
  const k = kind(platform), file = fileOf(platform);
  if (k === 'launchd') run('launchctl', ['bootout', `gui/${String(process.getuid ? process.getuid() : '')}/${LABEL}`]);
  if (k === 'systemd') run('systemctl', ['--user', 'disable', '--now', UNIT]);
  try { fs.rmSync(file, { force: true }); } catch { /* not there */ }
  if (k === 'systemd') run('systemctl', ['--user', 'daemon-reload']);
  return { ok: true, kind: k };
}

function state({ platform = process.platform } = {}) {
  const file = fileOf(platform);
  return { ok: true, kind: kind(platform), installed: fs.existsSync(file), file };
}

/** How to start it by hand: run.cmd / run.sh of a Runner-Paket (engine/pack-runner.js), else the command in Trinity. */
function startHint() {
  const box = path.join(__dirname, '..', '..', '..');
  const run = path.join(box, process.platform === 'win32' ? 'run.cmd' : 'run.sh');
  return fs.existsSync(run) && fs.existsSync(path.join(box, 'app', 'engine', 'runner.js')) ? run : 'node trinity.js runner serve';
}

/** Windows: start the Autostart's window now (visible, minimized), so it need not wait for the next sign-in. */
function startWindow() {
  if (process.platform !== 'win32') return;
  spawn('cmd.exe', ['/c', 'start', '"Trinity Runner"', '/min', process.execPath, script(), 'serve'], { cwd: home(), detached: true, stdio: 'ignore' }).unref();
}

module.exports = { install, remove, state, startWindow, startHint, kind, fileOf, shortcut, plist, unit, LABEL, UNIT };
