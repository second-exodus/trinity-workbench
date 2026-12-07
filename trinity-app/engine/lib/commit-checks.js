'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawnSync } = require('node:child_process');
const MAX = 2 * 1024 * 1024;
const token = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[po]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|sk-(?:ant-)?[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{20,})/g;
const assignment = /(?<![\w.-])(?:[A-Z0-9_]*API_KEY|SECRET|PASSWORD|TOKEN)["']?\s*[=:]\s*(?:(["'])([^"']*)\1(?=\s*(?:$|[,;}]|\/\/|#))|([^\s"',;#]+))/gi;

const placeholder = v => !v || /^(?:<|\$\{|x{3,}$|changeme$|your[-_]|placeholder$|example$|redacted$)/i.test(v);
const envTemplate = file => /(?:^|[\\/])\.env\.(?:example|template|sample|dist)$/.test(file);
const envFile = file => /(?:^|\/)\.env[^/]*$|\.(?:ini|properties|cfg)$/i.test(file) && !envTemplate(file);
function secretValue(value, minimum) {
  if (/^[A-Z0-9_]+$/.test(value)) return false;
  if (value.length < minimum || /\s/.test(value) || placeholder(value) || /^(.)\1+$/.test(value)) return false;
  const pathValue = value.replace(/\\/g, '/');
  if (/^(?:[./]|[A-Za-z]:\/)/.test(pathValue) || value.includes('${') || /^[\w.-]+(?:\/[\w.-]+)+$/.test(pathValue)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try { const url = new URL(value); return !!(url.username || url.password); } catch { return false; }
  }
  return true;
}
function inspect(text, allow = true, file = '') {
  if (envTemplate(file)) return [];
  const found = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    if (allow && line.includes('secret-scan: allow')) return;
    token.lastIndex = 0;
    if (token.test(line)) found.push({ line: i + 1, kind: 'private key or token' });
    assignment.lastIndex = 0;
    for (const m of line.matchAll(assignment)) {
      const literal = !!m[1];
      const value = literal ? m[2] : envFile(file) ? m[3] : '';
      if (!literal && /[.()]/.test(value)) continue;
      if (secretValue(value, literal ? 12 : 8)) { found.push({ line: i + 1, kind: 'secret assignment' }); break; }
    }
  });
  return found;
}
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [redact(k), redact(v)]));
  if (typeof value !== 'string') return value;
  return value.split(/\r?\n/).map(l => inspect(l, false, '.env').length ? '[REDACTED]' : l).join('\n');
}
/** Changed index blobs plus added lines. All paths are repository-relative; env is inherited unchanged. */
function indexBlobs(root, env = process.env, parent = null) {
  const gitEnv = env.GIT_INDEX_FILE && !path.isAbsolute(env.GIT_INDEX_FILE)
    ? { ...env, GIT_INDEX_FILE: path.resolve(root, env.GIT_INDEX_FILE) } : env;
  const opts = { cwd: root, env: gitEnv, windowsHide: true, maxBuffer: 128 * 1024 * 1024 };
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], opts).toString().trim();
  const git = (args, input) => execFileSync('git', args, { ...opts, cwd: top, input });
  const diff = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames', '--diff-filter=ACMT', ...(parent ? [parent] : [])];
  const raw = git([...diff, '--raw', '--abbrev=64', '-z']).toString().split('\0');
  const changed = [];
  for (let i = 0; i < raw.length - 1; i += 2) {
    const m = /^:(\d+) (\d+) ([a-f0-9]+) ([a-f0-9]+) ([A-Z])$/.exec(raw[i]);
    if (!m) throw new Error('Cannot inspect unresolved index.');
    if (m[2] === '160000') { changed.push({ file: raw[i + 1], skipped: true, added: [] }); continue; }
    changed.push({ file: raw[i + 1], oid: m[4], changed: true, added: [] });
  }
  if (!changed.length) return [];
  // Index and size metadata are batched; blob contents use one cat-file --batch process.
  const entries = git(['ls-files', '--stage', '-z']).toString().split('\0').filter(Boolean).map(l => {
    const m = /^(\d+) ([a-f0-9]+) (\d)\t([\s\S]*)$/.exec(l);
    if (!m || m[3] !== '0') throw new Error('Unmerged index: resolve conflicts before committing.');
    return { file: m[4], oid: m[2], changed: false, added: [] };
  });
  const needed = new Set(['.secret-scan-ignore']);
  for (const b of changed) {
    if (!b.file.endsWith('.js')) continue;
    let dir = path.posix.dirname(b.file);
    while (true) { needed.add((dir === '.' ? '' : dir + '/') + 'package.json'); if (dir === '.') break; dir = path.posix.dirname(dir); }
  }
  const blobs = [...changed, ...entries.filter(e => needed.has(e.file) && !changed.some(b => b.file === e.file))];
  const candidates = blobs.filter(b => b.oid);
  const sizes = git(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], candidates.map(b => b.oid).join('\n') + '\n').toString().trim().split('\n');
  candidates.forEach((b, i) => {
    const m = /^[a-f0-9]+ blob (\d+)$/.exec(sizes[i]);
    if (!m) throw new Error('Cannot stat staged blob.');
    b.skipped = Number(m[1]) > MAX;
  });
  const requested = candidates.filter(b => !b.skipped);
  const output = git(['cat-file', '--batch'], requested.map(b => b.oid).join('\n') + '\n');
  let offset = 0;
  for (const b of requested) {
    const end = output.indexOf(10, offset);
    const header = output.subarray(offset, end).toString();
    const m = /^[a-f0-9]+ blob (\d+)$/.exec(header);
    if (!m) throw new Error('Cannot read staged blob.');
    const size = Number(m[1]), data = output.subarray(end + 1, end + 1 + size);
    b.skipped = size > MAX || data.includes(0);
    if (!b.skipped) b.text = data.toString('utf8');
    offset = end + size + 2;
  }
  // Bound pathspec command length on Windows; normal commits need one patch call.
  const patchEntries = changed.filter(b => !b.skipped);
  const chunks = []; let chunk = [], length = 0;
  for (const b of patchEntries) {
    if (chunk.length && length + b.file.length > 12000) { chunks.push(chunk); chunk = []; length = 0; }
    chunk.push(b); length += b.file.length + 32;
  }
  if (chunk.length) chunks.push(chunk);
  for (const group of chunks) {
    const patch = git([...diff, '-U0', '--no-color', '--no-prefix', '--', ...group.map(b => ':(top,literal)' + b.file)]).toString();
    // Raw entries and patch sections have identical Git ordering, even for quoted paths.
    let current = null, line = 0, inHunk = false, section = -1;
    for (const text of patch.split('\n')) {
      if (text.startsWith('diff --git ')) { current = group[++section]; inHunk = false; }
      else if (/^@@ /.test(text)) { const m = /\+(\d+)(?:,\d+)? @@/.exec(text); line = Number(m[1]); inHunk = true; }
      else if (inHunk && text.startsWith('+')) current.added.push({ line: line++, text: text.slice(1) });
      else if (inHunk && text.startsWith(' ')) line++;
    }
  }
  return blobs;
}
function scan(blobs) {
  const ignore = blobs.find(b => b.file === '.secret-scan-ignore');
  const patterns = (ignore?.text || '').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  const glob = require('./hook-run').glob;
  return blobs.flatMap(b => {
    if (envTemplate(b.file) || b.changed === false || patterns.some(p => glob(p).test(b.file))) return [];
    const hits = /(^|\/)\.env(?:\.(?!(?:example|template|sample|dist)$)[^/]+)?$/.test(b.file) ? [{ line: 1, kind: '.env file' }] : [];
    if (!b.skipped) {
      const added = b.added || String(b.text || '').split(/\r?\n/).map((text, i) => ({ text, line: i + 1 }));
      for (const l of added) for (const h of inspect(l.text, true, b.file)) hits.push({ ...h, line: l.line });
    }
    return hits.map(h => `${JSON.stringify(b.file)}:${h.line}: ${h.kind}`);
  });
}
function syntax(blobs) {
  const errors = [], checks = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trinity-check-'));
  try {
    for (const b of blobs) {
      if (b.skipped || b.changed === false) continue;
      const ext = path.extname(b.file).toLowerCase();
      if (ext === '.json') { try { JSON.parse(b.text); } catch { errors.push(`${JSON.stringify(b.file)}: invalid JSON`); } }
      if (['.js', '.mjs', '.cjs'].includes(ext)) {
        let checkExt = ext;
        if (ext === '.js') {
          let parent = path.posix.dirname(b.file);
          while (true) {
            const pkg = blobs.find(x => x.file === (parent === '.' ? '' : parent + '/') + 'package.json');
            if (pkg) { try { if (JSON.parse(pkg.text).type === 'module') checkExt = '.mjs'; } catch { /* JSON check reports this */ } break; }
            if (parent === '.') break;
            parent = path.posix.dirname(parent);
          }
        }
        const f = path.join(dir, 'staged-' + checks.length + checkExt);
        fs.writeFileSync(f, b.text);
        checks.push({ temp: f, file: b.file });
      }
    }
    if (checks.length) {
      // Parse all temporary blobs in one V8 process. Never execute or link staged code.
      const runner = `
        const fs = require('node:fs'), vm = require('vm'), Module = require('module');
        const files = JSON.parse(fs.readFileSync(0, 'utf8'));
        const failed = [];
        files.forEach((file, i) => {
          try {
            const text = fs.readFileSync(file, 'utf8').replace(/^\\uFEFF/, '');
            if (file.endsWith('.mjs')) new vm.SourceTextModule(text);
            else new vm.Script(Module.wrap(text.replace(/^#![^\\n]*/, '')));
          } catch { failed.push(i); }
        });
        process.stdout.write(JSON.stringify(failed));
      `;
      const result = spawnSync(process.execPath, ['--experimental-vm-modules', '-e', runner], {
        input: JSON.stringify(checks.map(c => c.temp)), encoding: 'utf8', windowsHide: true, timeout: 60000,
      });
      if (result.status !== 0) throw new Error('JavaScript syntax checks could not complete.');
      for (const i of JSON.parse(result.stdout)) errors.push(JSON.stringify(checks[i].file) + ': JavaScript syntax error');
    }
  } finally { fs.rmSync(dir, { force: true, recursive: true }); }
  return errors;
}
function message(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  if (/^(?:Merge\b|Revert\b|fixup! |squash! )/.test(lines[0])) return [];
  return !lines[0].trim() || [...lines[0]].length > 72 || (lines.slice(1).some(l => l.trim()) && lines[1] !== '')
    ? ['Commit message: use a nonempty first line of at most 72 characters and a blank second line before more text.'] : [];
}
const cache = new WeakMap();
function run(root, id, vars) {
  if (!['secret-scan', 'commit-checks', 'commit-message-check'].includes(id)) throw new Error('Unknown built-in commit check');
  if (id === 'commit-message-check') return message(vars.commit_text);
  let state = cache.get(vars);
  if (!state) { const blobs = indexBlobs(root); state = { blobs, secrets: scan(blobs), scanned: false }; cache.set(vars, state); }
  const errors = state.scanned ? [] : state.secrets;
  state.scanned = true;
  return id === 'commit-checks' ? [...errors, ...syntax(state.blobs)] : errors;
}
function guard(root, env, parent = null) {
  const sources = require('./hook-sources');
  if (!sources.find(root, 'git')?.on) return;
  const active = require('./hooks').list(root).some(h => h.on && ['secret-scan','commit-checks'].includes(h.id) && h.sources.includes('git'));
  if (!active) return;
  const errors = scan(indexBlobs(root, env, parent));
  if (errors.length) throw new Error(errors.join('\n'));
}
module.exports = { inspect, redact, indexBlobs, scan, syntax, message, run, guard };
