#!/usr/bin/env node
'use strict';
/**
 * pack-runner.js — the Runner-Paket (step 3; design trinity-design/runner-seite, version 4; docs/agent-laeufe.md ›
 * Runner): one package per system, like the agent of Azure DevOps — unpack, config (asks everything, as a service on
 * request) or run. Node is inside; the machine needs nothing but Claude Code or Codex.
 *
 *   node trinity-app/engine/pack-runner.js                          every target, Node from nodejs.org (checked)
 *   node trinity-app/engine/pack-runner.js --targets linux-x64,win-x64
 *   node trinity-app/engine/pack-runner.js --local                  only this system, with the Node that runs this
 *   node trinity-app/engine/pack-runner.js --node v22.16.0 --ref HEAD --out dist/runner
 *   node trinity-app/engine/pack-runner.js --local --box <dir>      the package as a folder, no archive (to try it)
 *
 * A package (the archive's root, unpacked into a folder of its own as in Azure DevOps):
 *   node/                node.exe (Windows) or bin/node, with Node's LICENSE
 *   app/                 Trinity's program part from the commit --ref (uncommitted changes are not in it): engine
 *                        without its tests, setup, locales, plattform-vertrag, package.json; node_modules with its
 *                        dependency (tweetnacl) from this checkout. No ui, no docs, nothing of the
 *                        development; lib/ship.js scans every text file (names, e-mails, local paths) — a hit stops it
 *   config.cmd · config.sh    node trinity.js runner setup: the questions, then as a service or in this window
 *   run.cmd · run.sh          runner serve in this window
 *   README.txt · VERSION.txt
 * engine/runner.js puts its own Node first on the PATH, so the runs and a project's hooks find `node` too.
 * Archives: Windows .zip (lib/zip.js), macOS and Linux .tar.gz (keeps the executable bits); SHA256SUMS.txt beside them.
 * Node comes from TRINITY_NODE_DIST (default https://nodejs.org/dist), checked against its SHASUMS256.txt, and is
 * kept in ~/.cache/trinity-runner-node.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const { zipDir } = require('./lib/zip.js');
const { entries: unzipEntries } = require('./lib/unzip');
const ship = require('./lib/ship');

const APP = path.resolve(__dirname, '..');            // trinity-app
const ROOT = path.resolve(APP, '..');                  // the folder with LICENSE and .ship-guard.json
const TARGETS = {
  'win-x64': { os: 'win', node: 'win-x64' }, 'win-arm64': { os: 'win', node: 'win-arm64' },
  'darwin-arm64': { os: 'darwin', node: 'darwin-arm64' }, 'darwin-x64': { os: 'darwin', node: 'darwin-x64' },
  'linux-x64': { os: 'linux', node: 'linux-x64' }, 'linux-arm64': { os: 'linux', node: 'linux-arm64' },
};
const APP_PARTS = ['engine', 'setup', 'locales', 'plattform-vertrag', 'package.json'];
const DEPS = ['tweetnacl'];   // what engine/ requires from npm (lib/sealed-box.js); semver only the tests
const DIST = () => (process.env.TRINITY_NODE_DIST || 'https://nodejs.org/dist').replace(/\/+$/, '');
const CACHE = () => process.env.TRINITY_NODE_CACHE || path.join(os.homedir(), '.cache', 'trinity-runner-node');
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const hereTarget = () => `${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;
const git = (args, opts = {}) => execFileSync('git', args, { cwd: APP, maxBuffer: 1 << 30, ...opts });

const SCRIPTS = {
  'config.cmd': '@echo off\r\nrem Trinity Runner: set this computer up as a runner (see README.txt)\r\nsetlocal\r\n"%~dp0node\\node.exe" "%~dp0app\\engine\\runner.js" setup %*\r\necho.\r\npause\r\n',
  'run.cmd': '@echo off\r\nrem Trinity Runner: take runs in this window until it is closed\r\nsetlocal\r\ntitle Trinity Runner\r\n"%~dp0node\\node.exe" "%~dp0app\\engine\\runner.js" serve %*\r\n',
  'config.sh': '#!/bin/sh\n# Trinity Runner: set this computer up as a runner (see README.txt)\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec "$DIR/node/bin/node" "$DIR/app/engine/runner.js" setup "$@"\n',
  'run.sh': '#!/bin/sh\n# Trinity Runner: take runs in this window until it is stopped (Ctrl+C)\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec "$DIR/node/bin/node" "$DIR/app/engine/runner.js" serve "$@"\n',
};
const README = (win) => {
  const config = win ? 'config.cmd' : './config.sh', run = win ? 'run.cmd' : './run.sh';
  return `Trinity Runner

Ein Runner ist ein Rechner des Teams, der Agent-Läufe aus trinity-internal ausführt, auch wenn keine Workbench offen ist.

1. Vorher: Claude Code oder Codex auf diesem Rechner installieren und darin anmelden.
2. Einrichten: ${config}
   Es fragt nach der Adresse des internal, dem Code, einem Namen, dem Besitzer, den Schlüsseln und ob der Runner
   als Dienst laufen soll. Den Code erzeugt ein Admin im internal unter Runner › Runner anmelden.
3. Ohne Dienst starten: ${run}

Den Ordner nach dem Einrichten nicht verschieben: Der Dienst startet den Runner aus diesem Ordner.
Die Schlüssel liegen in ~/.trinity/runner.env, zum internal gehen nur ihre Namen. Node ist dabei (Ordner node, mit
seiner Lizenz).

---

A runner is a team computer that carries out agent runs from trinity-internal, even when no Workbench is open.

1. First: install Claude Code or Codex on this computer and sign in there.
2. Set up: ${config}
   It asks for the internal's address, the code, a name, the owner, the keys and whether the runner should run as a
   service. An admin makes the code in the internal under Runners › Sign up a runner.
3. Start without a service: ${run}

Don't move this folder after setting up: the service starts the runner from here.
Keys live in ~/.trinity/runner.env; only their names go to the internal. Node is included (folder node, with its
licence).
`;
};

/** Node for a target from the dist, checked against SHASUMS256.txt, kept in the cache → { file, data, base }. */
async function nodeArchive(target, version) {
  const t = TARGETS[target];
  const base = `node-${version}-${t.node}`;
  const file = `${base}.${t.os === 'win' ? 'zip' : 'tar.gz'}`;
  const sumsRes = await fetch(`${DIST()}/${version}/SHASUMS256.txt`);
  if (!sumsRes.ok) throw new Error(`SHASUMS256.txt for Node ${version}: HTTP ${sumsRes.status}`);
  const line = (await sumsRes.text()).split(/\r?\n/).find(l => l.trim().split(/\s+/)[1] === file) || '';
  const want = line.trim().split(/\s+/)[0];
  if (!/^[0-9a-f]{64}$/.test(want)) throw new Error(`no checksum for ${file}`);
  const cached = path.join(CACHE(), file);
  let data = fs.existsSync(cached) ? fs.readFileSync(cached) : null;
  if (!data || sha256(data) !== want) {
    const r = await fetch(`${DIST()}/${version}/${file}`);
    if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
    data = Buffer.from(await r.arrayBuffer());
    if (sha256(data) !== want) throw new Error(`${file}: checksum does not match SHASUMS256.txt`);
    fs.mkdirSync(CACHE(), { recursive: true });
    fs.writeFileSync(cached, data);
  }
  return { file, data, base };
}

/** node/ in the box: from the dist archive, or (local) the Node that runs this script. */
async function putNode(box, target, version, local) {
  const win = TARGETS[target].os === 'win';
  const dir = path.join(box, 'node');
  const exe = win ? path.join(dir, 'node.exe') : path.join(dir, 'bin', 'node');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  if (local) {
    fs.copyFileSync(process.execPath, exe);
    const lic = [path.join(path.dirname(process.execPath), 'LICENSE'), path.join(path.dirname(process.execPath), '..', 'LICENSE')].find(f => fs.existsSync(f));
    if (lic) fs.copyFileSync(lic, path.join(dir, 'LICENSE'));
    else fs.writeFileSync(path.join(dir, 'LICENSE'), `Node.js ${process.version}: MIT licence and the licences of its parts, https://github.com/nodejs/node/blob/${process.version}/LICENSE\n`);
  } else {
    const { file, data, base } = await nodeArchive(target, version);
    if (win) {
      const want = { [`${base}/node.exe`]: exe, [`${base}/LICENSE`]: path.join(dir, 'LICENSE') };
      for (const e of unzipEntries(data, { maxBytes: 512 * 1024 * 1024 })) if (want[e.name]) fs.writeFileSync(want[e.name], e.data);
    } else {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-node-'));
      try {
        const arc = path.join(tmp, file);
        fs.writeFileSync(arc, data);
        const r = spawnSync('tar', ['-xzf', arc, '-C', tmp, `${base}/bin/node`, `${base}/LICENSE`], { stdio: ['ignore', 'pipe', 'pipe'] });
        if (r.status !== 0) throw new Error(`tar: ${String(r.stderr || '').trim()}`);
        fs.copyFileSync(path.join(tmp, base, 'bin', 'node'), exe);
        fs.copyFileSync(path.join(tmp, base, 'LICENSE'), path.join(dir, 'LICENSE'));
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    }
    if (!fs.existsSync(exe)) throw new Error(`${file}: no node in it`);
  }
  if (!win) fs.chmodSync(exe, 0o755);
}

/** app/ in the box: the parts of trinity-app at --ref (git archive), the dependencies, LICENSE. */
function putApp(box, ref) {
  const app = path.join(box, 'app');
  fs.mkdirSync(app, { recursive: true });
  const prefix = git(['rev-parse', '--show-prefix'], { encoding: 'utf8' }).trim().replace(/\/$/, '');   // trinity/trinity-app
  const top = git(['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const tar = git(['archive', '--format=tar', `${ref}:${prefix}`, ...APP_PARTS], { cwd: top });   // pathspecs from the top
  const r = spawnSync('tar', ['-x', '-C', app], { input: tar, stdio: ['pipe', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`tar: ${String(r.stderr || '').trim()}`);
  fs.rmSync(path.join(app, 'engine', 'test'), { recursive: true, force: true });
  const parent = prefix.split('/').slice(0, -1).join('/');
  for (const f of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
    try { fs.writeFileSync(path.join(box, f === 'LICENSE' ? 'LICENSE.txt' : f), git(['show', `${ref}:${parent ? parent + '/' : ''}${f}`], { cwd: top, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { /* not in that commit */ }
  }
  for (const dep of DEPS) {
    const from = path.dirname(require.resolve(`${dep}/package.json`, { paths: [APP] }));
    fs.cpSync(fs.realpathSync(from), path.join(app, 'node_modules', dep), { recursive: true, dereference: true });
  }
  return git(['rev-parse', '--short', ref], { encoding: 'utf8' }).trim();
}

/** The box of one target (a folder); throws on a ship.js hit. */
async function build(box, { target, ref = 'HEAD', version = process.version, local = false } = {}) {
  if (!TARGETS[target]) throw new Error(`unknown target ${target} (${Object.keys(TARGETS).join(', ')})`);
  const win = TARGETS[target].os === 'win';
  fs.rmSync(box, { recursive: true, force: true });
  fs.mkdirSync(box, { recursive: true });
  const commit = putApp(box, ref);
  for (const name of win ? ['config.cmd', 'run.cmd'] : ['config.sh', 'run.sh']) {
    fs.writeFileSync(path.join(box, name), SCRIPTS[name]);
    if (!win) fs.chmodSync(path.join(box, name), 0o755);
  }
  fs.writeFileSync(path.join(box, 'README.txt'), win ? README(true).replace(/\n/g, '\r\n') : README(false));
  fs.writeFileSync(path.join(box, 'VERSION.txt'), `trinity ${commit}\nnode ${local ? process.version : version}\ntarget ${target}\n`);
  const hits = ship.scan(box, ROOT);
  if (hits.length) throw new Error('ship: ' + hits.slice(0, 10).map(h => `${h.file}:${h.line} ${h.what}`).join('; '));
  await putNode(box, target, version, local);
  return { box, commit };
}

/** The archive of a box: .zip for Windows, .tar.gz else → its path. */
function archive(box, outDir, target) {
  fs.mkdirSync(outDir, { recursive: true });
  if (TARGETS[target].os === 'win') {
    const out = path.join(outDir, `trinity-runner-${target}.zip`);
    zipDir(box, out);
    return out;
  }
  const out = path.join(outDir, `trinity-runner-${target}.tar.gz`);
  const r = spawnSync('tar', ['-czf', out, '-C', box, '.'], { stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`tar: ${String(r.stderr || '').trim()}`);
  return out;
}

async function main(argv) {
  const val = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
  const local = argv.includes('--local');
  const targets = local ? [hereTarget()] : (val('--targets') || Object.keys(TARGETS).join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const ref = val('--ref') || 'HEAD';
  const version = val('--node') || process.version;
  if (val('--box')) {
    if (targets.length !== 1) throw new Error('--box takes one target (--local or --targets <one>)');
    const r = await build(path.resolve(val('--box')), { target: targets[0], ref, version, local });
    console.log(`Runner-Paket als Ordner: ${r.box} (trinity ${r.commit}, ${targets[0]})`);
    return;
  }
  const outDir = path.resolve(val('--out') || path.join(ROOT, 'dist', 'runner'));
  const sums = [];
  for (const target of targets) {
    const box = fs.mkdtempSync(path.join(os.tmpdir(), `trinity-runner-${target}-`));
    try {
      await build(box, { target, ref, version, local });
      const out = archive(box, outDir, target);
      sums.push(`${sha256(fs.readFileSync(out))}  ${path.basename(out)}`);
      console.log(`${path.basename(out)}  ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
    } finally { fs.rmSync(box, { recursive: true, force: true }); }
  }
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
  console.log(`In ${outDir}, Prüfsummen in SHA256SUMS.txt.`);
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e.message || e); process.exit(1); });

module.exports = { build, archive, nodeArchive, TARGETS, SCRIPTS, hereTarget };
