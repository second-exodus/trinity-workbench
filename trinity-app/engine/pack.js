#!/usr/bin/env node
'use strict';

/**
 * pack.js
 * =======
 * Builds the drop-in package — a single zip that installs Trinity when its launcher is
 * double-clicked.
 *
 *   node trinity-app/engine/pack.js                                # current branch, run inside the Trinity repo
 *   node trinity-app/engine/pack.js --ref v1.2.0                   # pack a tag or another branch
 *   node trinity-app/engine/pack.js --out C:\drop                  # target folder for the zip (default dist/)
 *   node trinity-app/engine/pack.js --remote-url <release repo>    # origin that `git pull` in the box will use
 *   node trinity-app/engine/pack.js --version 2026.11.25.5         # name of this version in the release repo ("Trinity 2026.11.25.5")
 *   node trinity-app/engine/pack.js --sign                         # sign Trinity.exe (signtool, see signExe)
 *   node trinity-app/engine/pack.js --check                        # build and check the box only: no npm, no zip
 *   node trinity-app/engine/pack.js --box <dir>                    # write the checked box to a folder (no git/npm/zip)
 *
 * Why not just clone: this repository is where Trinity is DEVELOPED and carries our own
 * brain, memory and notes. Pulling from it would drag all of that into every project. The
 * box is therefore built from scratch: the tree of the commit is exported, the paths listed
 * in lib/ship.js DEV_ONLY are dropped (each project's setup creates its own brain and
 * memory), and a brand-new git repository with exactly one commit is created whose origin is
 * the release repo from --remote-url — never this repo. lib/ship.js then searches all text
 * files for personal names, e-mail and company addresses or local paths; any hit aborts.
 *
 * Given --remote-url, that one commit is not an orphan: lib/ship.js commitBox puts it on top of the release repo's
 * main, so the tip there becomes its parent and `git pull` inside a box of the previous version picks it up.
 * Publishing is then nothing more than pushing that commit to the release repo's main (fast-forward, never forced),
 * plus the tag and a release carrying the zip.
 *
 * Inside the zip:
 *   .trinity/           the cleaned Trinity incl. node_modules (no npm or network needed for
 *                       dependencies during setup)
 *   runtime/node.exe    Windows only: the Node running this build, so the target machine
 *                       needs no Node of its own (dropin.js copies it beside the workbench)
 *   Trinity-Setup.cmd   the Windows launcher
 *   trinity-setup.sh    the macOS / Linux launcher
 *
 * On Windows a Trinity.exe is written beside the zip as well: the same zip glued onto a small
 * self-extracting program (setup/dropin/TrinityExe.cs, compiled with the csc.exe that .NET
 * Framework 4 puts on every Windows). Drop it into a project folder, double-click, done.
 *
 * Only COMMITTED content at --ref is packed; local edits are ignored. Push the commit too,
 * otherwise a later `git pull` inside the box finds nothing that matches.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { execFileSync } = childProcess;
const { zipDir } = require('./lib/zip.js');
const { removeUrlCredentials } = require('./lib/git-remote.js');
const dropin = require('./dropin');
const ship = require('./lib/ship');

const REPO = path.resolve(__dirname, '../..');

function readOptions(args) {
  const valueOf = (name) => {
    const at = args.indexOf(name);
    return at < 0 ? null : args[at + 1];
  };
  return {
    ref: valueOf('--ref'),
    out: valueOf('--out'),
    remote: valueOf('--remote-url'),
    version: valueOf('--version'),
    box: valueOf('--box'),
    check: args.includes('--check'),
    sign: args.includes('--sign'),
  };
}
const opts = readOptions(process.argv.slice(2));

/** Run git in the repository and return its trimmed stdout. */
function git(args, extra = {}) {
  const out = execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...extra });
  return out.trim();
}

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
const line = (text) => console.log(`  ${text}`);
const RULE = '──────────────────────────────────────────────';

/** The files of a commit's tree into dir — listed by ls-tree, read in one `git cat-file --batch` (no tar needed). */
function exportTree(tree, dir) {
  const list = execFileSync('git', ['ls-tree', '-r', '-z', '--full-tree', tree], { cwd: REPO, maxBuffer: 64 << 20 }).toString('utf8').split('\0').filter(Boolean)
    .map(l => { const [meta, name] = l.split('\t'); const [mode, type, sha] = meta.split(' '); return { mode, type, sha, name }; })
    .filter(e => e.type === 'blob');
  const out = execFileSync('git', ['cat-file', '--batch'], { cwd: REPO, input: list.map(e => e.sha).join('\n') + '\n', maxBuffer: 1 << 30 });
  let at = 0;
  for (const e of list) {
    const nl = out.indexOf(10, at), size = Number(out.slice(at, nl).toString().split(' ')[2]);
    const file = path.join(dir, e.name);
    fs.mkdirSync(path.dirname(file), { recursive: true }); // the tree arrives flat, folders first
    fs.writeFileSync(file, out.subarray(nl + 1, nl + 1 + size), e.mode === '100755' ? { mode: 0o755 } : undefined);
    at = nl + 1 + size + 1;
  }
}

/**
 * Trinity.exe: compile setup/dropin/TrinityExe.cs with the csc.exe of .NET Framework 4 (part of every Windows), then
 * put the zip right behind the program: [program][TRINZIP1][zip length, 8 bytes][zip]. The program finds its own end
 * from its PE headers, so signing afterwards (the signature goes to the very end) leaves the zip where it is.
 */
function buildExe(tpl, zipFile, out, stage) {
  const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET');
  const csc = ['Framework64', 'Framework'].map(d => path.join(fw, d, 'v4.0.30319', 'csc.exe')).find(f => fs.existsSync(f));
  if (!csc) { console.log('  ! no csc.exe (.NET Framework 4) — Trinity.exe left out, the zip is complete'); return null; }
  const stub = path.join(stage, 'TrinityExe.exe');
  execFileSync(csc, ['/nologo', '/target:exe', '/optimize+', '/platform:anycpu', '/r:System.IO.Compression.dll', `/out:${stub}`, path.join(tpl, 'TrinityExe.cs')],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  const program = fs.readFileSync(stub);
  if (programEnd(program) !== program.length) throw new Error('TrinityExe.exe: its sections do not end at the end of the file');
  const zip = fs.readFileSync(zipFile);
  const head = Buffer.alloc(16);
  head.write('TRINZIP1', 0, 'ascii');
  head.writeBigInt64LE(BigInt(zip.length), 8);
  fs.writeFileSync(out, Buffer.concat([program, head, zip]));
  return out;
}

/** Where a PE program ends: the furthest section (the same reading as TrinityExe.cs ProgramEnd). */
function programEnd(buf) {
  const pe = buf.readInt32LE(0x3C);
  const sections = buf.readUInt16LE(pe + 6), optional = buf.readUInt16LE(pe + 20);
  let end = 0;
  for (let i = 0; i < sections; i++) {
    const at = pe + 24 + optional + i * 40;
    end = Math.max(end, buf.readUInt32LE(at + 20) + buf.readUInt32LE(at + 16));
  }
  return end;
}

/**
 * --sign: sign Trinity.exe with signtool (Windows SDK) and the code-signing certificate from the certificate store.
 * Which certificate: TRINITY_SIGN_THUMBPRINT (else signtool picks the best one, /a); time stamp server:
 * TRINITY_SIGN_TIMESTAMP (without one the signature ends with the certificate).
 */
function signExe(file) {
  const kits = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  let tool = 'signtool';
  try { execFileSync('where', ['signtool'], { stdio: 'ignore' }); } catch {
    const found = fs.existsSync(kits) && fs.readdirSync(kits).filter(v => /^10\./.test(v)).sort().reverse()
      .map(v => path.join(kits, v, 'x64', 'signtool.exe')).find(f => fs.existsSync(f));
    if (!found) throw new Error('--sign: no signtool.exe (Windows SDK) found');
    tool = found;
  }
  const thumb = process.env.TRINITY_SIGN_THUMBPRINT, stamp = process.env.TRINITY_SIGN_TIMESTAMP;
  execFileSync(tool, ['sign', '/fd', 'SHA256', ...(thumb ? ['/sha1', thumb] : ['/a']), ...(stamp ? ['/tr', stamp, '/td', 'SHA256'] : []), file],
    { stdio: ['ignore', 'inherit', 'inherit'] });
}

/** Is the commit reachable from any remote branch or tag? */
function isPublished(sha) {
  const has = args => { try { return git(args) !== ''; } catch { return false; } };
  return has(['branch', '-r', '--contains', sha]) || has(['tag', '--contains', sha]);
}

/** Step 1 + 2: export the commit, drop development-only paths, scan for anything personal. */
function buildCleanBox(box, ref, sha) {
  fs.mkdirSync(box, { recursive: true });
  const inRepo = path.relative(git(['rev-parse', '--show-toplevel']), REPO).split(path.sep).join('/');
  exportTree(inRepo ? `${ref}:${inRepo}` : ref, box);
  ship.strip(box);
  line(`✓ .trinity/ — ${ref} @ ${sha}, without ${ship.DEV_ONLY.join(', ')}`);

  const findings = ship.scan(box, REPO);
  if (findings.length > 0) {
    findings.slice(0, 40).forEach((f) => line(`✗ ${f.file}:${f.line}  ${f.what}`));
    throw new Error(`${findings.length} hit(s) of ours in the package — remove them and pack again`);
  }
  line('✓ checked: no names, e-mails, company addresses or local paths');
}

/**
 * Step 3: the box becomes the next version of the release repo. lib/ship.js commitBox makes the release repo's main
 * the parent of the new commit, so a box of the version before can simply pull this one.
 */
function commitBox(box, version, sha, remote) {
  const made = ship.commitBox(box, { remote, message: `Trinity ${version} (${sha})` });
  const short = (id) => id.slice(0, 8);
  if (made.parent) line(`✓ git: commit ${short(made.commit)} follows ${short(made.parent)} on the release repo's main, origin → ${remote}`);
  else if (remote) line(`! could not read the release repo's main (empty or unreachable): a single commit without history, origin → ${remote} — boxes of the last version will not be able to pull it`);
  else line('✓ git: a single commit, no origin');
}

/** Step 4: production dependencies, so the setup does not need npm. */
function installDependencies(box) {
  const app = path.join(box, 'trinity-app');
  if (!fs.existsSync(path.join(app, 'package.json'))) return;
  const verb = fs.existsSync(path.join(app, 'package-lock.json')) ? 'ci' : 'install';
  childProcess.execSync(`npm ${verb} --omit=dev --no-audit --no-fund`, { cwd: app, stdio: ['ignore', 'ignore', 'inherit'] });
  line('✓ node_modules/ included');
}

/** Step 5: on Windows the running node.exe rides along. */
function bundleNode(stage) {
  const onWindows = process.platform === 'win32';
  if (!onWindows) {
    line('! not on Windows: no Node inside, the machine needs its own');
    return;
  }
  const runtime = path.join(stage, 'runtime');
  fs.mkdirSync(runtime, { recursive: true });
  fs.copyFileSync(process.execPath, path.join(runtime, 'node.exe'));
  line(`✓ runtime/node.exe — Node ${process.version}`);
}

/**
 * Step 6: the two launchers, with the release repo filled in (they clone from it when no
 * .trinity/ is present). Line endings follow the platform of each script; in a .cmd a "%"
 * must be doubled, otherwise e.g. "%20" reads as parameter %2 and a "0".
 */
function writeLaunchers(templates, stage, remote) {
  const variants = {
    'Trinity-Setup.cmd': { eol: '\r\n', url: remote.split('%').join('%%') },
    'trinity-setup.sh': { eol: '\n', url: remote },
  };
  for (const [file, { eol, url }] of Object.entries(variants)) {
    const source = fs.readFileSync(path.join(templates, file), 'utf8');
    const lines = source.replace(/\r\n/g, '\n').replace(/\{\{TRINITY_URL\}\}/g, () => url).split('\n');
    fs.writeFileSync(path.join(stage, file), lines.join(eol));
  }
  line(`✓ ${Object.keys(variants).join(', ')}`);
}

function main() {
  const ref = opts.ref || git(['rev-parse', '--abbrev-ref', 'HEAD']);
  // Updates come from the release repo — never from this development repository.
  const remote = opts.remote ? removeUrlCredentials(opts.remote) : '';
  const sha = git(['rev-parse', '--short', ref]); // short commit id, shown and stamped into the box
  const outDir = path.resolve(opts.out || path.join(REPO, 'dist'));
  // how the version is named in the release repo's history; no --version means the ref is used ("Trinity 813dbb9e")
  const version = opts.version || ref;

  console.log(`\nTrinity pack: ${ref} at ${sha}\n`);
  if (git(['status', '--porcelain']) !== '') line('! uncommitted changes are NOT in the package (it is built from the commit)');
  if (!opts.check) {
    if (!isPublished(sha)) line(`! ${sha} is not on the remote yet — it is packed all the same (the box is built from the commit)`);
    if (!remote) line('! no --remote-url: the box has no origin, updates come as a new zip');
  }

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-pack-stage-'));
  const box = path.join(stage, '.trinity'); // the folder that later sits in the project
  try {
    buildCleanBox(box, ref, sha);
    if (opts.check) return;
    if (opts.box) {
      const into = path.resolve(opts.box);
      fs.cpSync(box, into, { recursive: true });
      line(`✓ box → ${into}`);
      return;
    }

    commitBox(box, version, sha, remote);
    installDependencies(box);
    bundleNode(stage);
    const templates = path.join(box, 'trinity-app', 'setup', 'dropin');
    writeLaunchers(templates, stage, remote);

    const stamp = new Date().toISOString().slice(0, 10);
    const zipFile = path.join(outDir, `trinity-dropin-${stamp}-${sha}.zip`);
    const packed = zipDir(stage, zipFile, { modes: { 'trinity-setup.sh': 0o755 } });
    line(`✓ ${packed.entries} entries, ${mb(packed.bytes)} MB`);

    // Windows only: Trinity.exe, the zip as one self-extracting file.
    const exe = process.platform === 'win32' ? buildExe(templates, zipFile, path.join(outDir, 'Trinity.exe'), stage) : null;
    if (exe) {
      line(`✓ Trinity.exe, ${mb(fs.statSync(exe).size)} MB`);
      if (opts.sign) {
        signExe(exe);
        line('✓ Trinity.exe signed');
      } else {
        line('! Trinity.exe is not signed (--sign): company PCs with Defender ASR block it');
      }
    }

    const results = [zipFile, ...(exe ? [exe] : [])];
    console.log(`\n${RULE}`);
    results.forEach((f) => console.log(`✅ ${f}`));
    console.log(exe
      ? '   Put Trinity.exe into a project folder and double-click it (or unpack the zip, double-click Trinity-Setup.cmd).'
      : '   Unpack into a project folder, double-click Trinity-Setup.cmd.');
    console.log(`${RULE}\n`);
  } finally {
    try { dropin.rmForce(stage); } catch { line(`(could not remove the temp folder ${stage})`); }
  }
}

function runOrExit() {
  try {
    main();
  } catch (problem) {
    const reason = problem.stderr ? String(problem.stderr).trim() : problem.message;
    console.error(`\n✗ ${reason}`);
    process.exitCode = 1;
  }
}

runOrExit();
