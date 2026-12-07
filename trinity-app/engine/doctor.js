#!/usr/bin/env node
'use strict';

/**
 * Trinity health check.
 *
 * Usage (through the launcher):
 *   node trinity.js doctor                   readable report, preflight and verify
 *   node trinity.js doctor --json            the full result as JSON (read by the workbench)
 *   node trinity.js doctor --preflight-only  only print the part that runs before setup
 *
 * The report has two parts:
 *   preflight  answers "is setup going to work here?" — runtime version, git, the engine
 *              folder, installed dependencies, write access, catalogue sign-in, dashboard.
 *              It exists so that predictable problems surface in seconds, not halfway in.
 *   verify     answers "did setup really leave its results behind?" — it inspects the files
 *              instead of relying on a zero exit code. Only asked once setup has started.
 *
 * Each finding is a plain object { id, label, level, ok, message, fix }:
 *   level 'block' → setup cannot succeed while this fails
 *   level 'warn'  → setup succeeds, but some feature will not
 * `fix` is only filled in for failed findings. The doctor reads, it never writes
 * (apart from a throwaway probe file to test write access).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const { findProjectRoot, paths, readProjectConfig } = require('./lib/paths.js');
const { forProject } = require('./lib/i18n.js');
const ledger = require('./lib/ledger.js');
const { credentialHelperConfigured } = require('./lib/git-remote.js');
const { registrySource } = require('./lib/registry-source');
const { parseFrontmatterText } = require('./lib/skill-frontmatter.js');
const { findMissingSkills } = require('./lib/agents.js');

/** Environment variables that may carry a token for the private catalogue. */
const TOKEN_VARS = Object.freeze(['AZURE_DEVOPS_TOKEN', 'GH_TOKEN']);

const OLDEST_NODE_MAJOR = 18;
const COMMAND_CACHE_TTL = 60 * 1000;
const PING_TIMEOUT_MS = 3000;

// Finding factory. `ns` is the i18n namespace ('doctor' or 'verify'); the label key is
// always `<ns>.<id>.label`, the default fix key `<ns>.<id>.fix`.
function findingsFor(t, ns) {
  return (id, level, passed, message, fixKey = `${ns}.${id}.fix`) => ({
    id,
    label: t(`${ns}.${id}.label`),
    level,
    ok: passed,
    message,
    fix: passed ? null : t(fixKey),
  });
}

// ── small probes ──────────────────────────────────────────────────────────────

// Looking a program up on PATH is slow on Windows (`where` costs a few hundred ms) and the
// workbench repeats the preflight on every state refresh, so each answer lives for a minute.
const lookups = new Map();

function onPath(program) {
  const cached = lookups.get(program);
  const now = Date.now();
  if (cached && now - cached.when < COMMAND_CACHE_TTL) return cached.found;

  const probe = process.platform === 'win32' ? `where ${program}` : `command -v ${program}`;
  let found = true;
  try { execSync(probe, { stdio: 'ignore' }); } catch { found = false; }
  lookups.set(program, { found, when: now });
  return found;
}

function folderAcceptsWrites(folder) {
  const scratch = path.join(folder, `.trinity-write-probe-${process.pid}`);
  try {
    fs.writeFileSync(scratch, '');
    fs.unlinkSync(scratch);
  } catch {
    return false;
  }
  return true;
}

// Any HTTP answer counts as "up" — only a network failure or the timeout counts as down.
async function answers(url) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PING_TIMEOUT_MS);
  try {
    await fetch(url, { method: 'GET', signal: abort.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function readJsonOrNull(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** A project uses a catalogue when a source is configured or one was loaded already. */
function catalogueInUse(root) {
  return Boolean(registrySource(root)) || fs.existsSync(paths(root).registryFile);
}

// ── checks before setup ──

function runtimeFindings(root, p, t) {
  const add = findingsFor(t, 'doctor');
  const list = [];

  const version = process.versions.node;
  const modern = Number.parseInt(version, 10) >= OLDEST_NODE_MAJOR;
  list.push(add('node', 'block', modern, t(modern ? 'doctor.node.ok' : 'doctor.node.fail', { version })));

  const gitFound = onPath('git');
  list.push(add('git', 'block', gitFound, t(gitFound ? 'doctor.git.ok' : 'doctor.git.fail')));

  const dir = path.relative(root, p.appDir).replace(/\\/g, '/') || p.config.appDir;
  const engineThere = fs.existsSync(p.scriptsDir);
  list.push(add('brain', 'block', engineThere, t(engineThere ? 'doctor.brain.ok' : 'doctor.brain.fail', { dir })));

  // without a package.json there is nothing to install, so missing node_modules is fine
  const installed = !fs.existsSync(p.appPackage) || fs.existsSync(p.appModules);
  list.push(add('deps', 'block', installed, t(installed ? 'doctor.deps.ok' : 'doctor.deps.fail')));

  const writable = folderAcceptsWrites(root);
  list.push(add('writable', 'block', writable, t(writable ? 'doctor.writable.ok' : 'doctor.writable.fail')));

  return list;
}

// Sign-in and catalogue state; only relevant when the project draws from a catalogue.
function catalogueFindings(root, p, t) {
  const add = findingsFor(t, 'doctor');

  // a token variable or a git credential helper (browser sign-in) both open the catalogue
  const envVar = TOKEN_VARS.find(name => String(process.env[name] || '').trim() !== '');
  const viaHelper = envVar ? false : credentialHelperConfigured();
  let signInText;
  if (envVar) signInText = t('doctor.token.ok', { var: envVar });
  else if (viaHelper) signInText = t('doctor.token.ok.signin');
  else signInText = t('doctor.token.fail');
  const signIn = add('token', 'block', Boolean(envVar) || viaHelper, signInText);

  const loaded = readJsonOrNull(p.registryFile);
  const catalogue = loaded
    ? add('catalogue', 'warn', true, t('doctor.catalogue.ok', { n: loaded.workAreas?.length ?? 0 }))
    : add('catalogue', 'warn', false, t('doctor.catalogue.warn'));

  return [signIn, catalogue];
}

async function dashboardFinding(root, t) {
  const url = String(readProjectConfig(root)?.dashboardUrl || '').trim();
  if (!url) {
    return {
      id: 'dashboard', label: t('doctor.dashboard.label'), level: 'warn',
      ok: true, skipped: true, message: t('doctor.dashboard.skip'), fix: null,
    };
  }
  const up = await answers(url);
  return findingsFor(t, 'doctor')('dashboard', 'warn', up,
    t(up ? 'doctor.dashboard.ok' : 'doctor.dashboard.warn', { url }));
}

async function preflight(rootArg, tArg) {
  const root = rootArg === undefined ? findProjectRoot() : rootArg;
  const t = tArg === undefined ? forProject(root) : tArg;
  const p = paths(root);
  const findings = runtimeFindings(root, p, t);
  if (catalogueInUse(root)) findings.push(...catalogueFindings(root, p, t));
  findings.push(await dashboardFinding(root, t));
  return findings;
}

// ── verify ────────────────────────────────────────────────────────────────────

function subfolders(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  } catch {
    return []; // missing or unreadable: no subfolders
  }
}

/**
 * Looks at every agent file under .claude/agents and lists the skills it preloads
 * (front matter `skills:`) that have no folder under .claude/skills.
 * Returns { n: number of agent files, missing: [{ agent, missing: [...] }] }.
 * Plugins can supply skills this check cannot see, hence only ever a warning.
 */
function agentSkillGaps(projectRoot) {
  const root = projectRoot;
  const base = paths(root).claudeDir;
  let agentFiles;
  try {
    agentFiles = fs.readdirSync(path.join(base, 'agents')).filter(name => name.endsWith('.md'));
  } catch {
    return { n: 0, missing: [] };
  }

  const byName = {};
  for (const file of agentFiles) {
    const text = fs.readFileSync(path.join(base, 'agents', file), 'utf8');
    const { meta } = parseFrontmatterText(text);
    const name = meta.name || path.basename(file, '.md');
    byName[name] = { name, meta: { 'uses-skills': meta.skills ?? [] } };
  }

  let present = [];
  try { present = fs.readdirSync(path.join(base, 'skills')); } catch { /* no skills folder */ }
  return { n: agentFiles.length, missing: findMissingSkills(byName, present) };
}

function agentsFinding(root, t) {
  const gaps = agentSkillGaps(root); // { n, missing }
  if (gaps.n === 0) return null;
  const clean = gaps.missing.length === 0;
  const message = clean
    ? t('verify.agents.ok', { n: gaps.n })
    : t('verify.agents.fail', {
      list: gaps.missing.map(({ agent, missing }) => `${agent} → ${missing.join(', ')}`).join('; '),
    });
  return findingsFor(t, 'verify')('agents', 'warn', clean, message);
}

function verify(rootArg, tArg) {
  const root = rootArg === undefined ? findProjectRoot() : rootArg;
  const t = tArg === undefined ? forProject(root) : tArg;
  const p = paths(root);
  const add = findingsFor(t, 'verify');
  const general = 'verify.fixAll';
  // the three file checks share their message pattern: verify.<id>.ok / .fail
  const exists = (id, level, there) => add(id, level, there, t(`verify.${id}.${there ? 'ok' : 'fail'}`), general);

  const findings = [
    exists('config', 'block', Boolean(readProjectConfig(root))),
    exists('memory', 'block', fs.existsSync(p.projectDir)),
    exists('rulebook', 'warn', fs.existsSync(p.claudeMd)),
  ];

  const skillCount = subfolders(path.join(p.claudeDir, 'skills')).length;
  findings.push(add('skills', 'block', skillCount > 0,
    skillCount > 0 ? t('verify.skills.ok', { n: skillCount }) : t('verify.skills.fail')));

  const agents = agentsFinding(root, t);
  if (agents) findings.push(agents);

  // work areas are picked from a catalogue; no catalogue, nothing to expect
  if (catalogueInUse(root)) {
    const chosen = ledger.ledgerSelectedAreas(root);
    const any = chosen.length > 0;
    findings.push(add('discipline', 'warn', any,
      any ? t('verify.discipline.ok', { areas: chosen.join(', ') }) : t('verify.discipline.fail'), general));
  }

  return findings;
}

// ── result ────────────────────────────────────────────────────────────────────

function summarise(allChecks) {
  const checks = allChecks;
  const failed = checks.filter(c => !c.ok);
  const blocking = failed.filter(c => c.level === 'block');
  const warnings = failed.filter(c => c.level === 'warn');
  return { ok: !blocking.length, blocking, warnings };
}

async function run(rootArg) {
  const root = rootArg === undefined ? findProjectRoot() : rootArg;
  const t = forProject(root); // language of that project
  const before = await preflight(root, t);
  const setupBegun = ledger.setupProgress(root, ledger.ledgerSelectedAreas(root)).started;
  const after = setupBegun ? verify(root, t) : [];
  return { root, lang: t.lang, preflight: before, verify: after, summary: summarise([...before, ...after]) };
}

// ── command line ──────────────────────────────────────────────────────────────

function marker(finding) {
  if (!finding.ok) return finding.level === 'block' ? '✗' : '!';
  return finding.skipped ? '·' : '✓';
}

function printFindings(heading, findings, t) {
  if (findings.length === 0) return;
  const lines = ['', heading, ''];
  for (const f of findings) {
    lines.push(`  ${marker(f)} ${f.label} — ${f.message}`);
    if (!f.ok && f.fix) lines.push(`      ${t('fix')}: ${f.fix.split('\n').join('\n      ')}\n`);
  }
  console.log(lines.join('\n'));
}

function closingLine(summary, t) {
  if (!summary.ok) return t('doctor.blocked', { n: summary.blocking.length });
  if (summary.warnings.length) return t('doctor.warned', { n: summary.warnings.length });
  return t('doctor.allGood');
}

async function main(argv = process.argv.slice(2)) {
  const result = await run(findProjectRoot());
  const t = forProject(result.root);
  const exitCode = result.summary.ok ? 0 : 1;

  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, undefined, 2));
    process.exit(exitCode);
  }

  printFindings(t('doctor.title'), result.preflight, t);
  if (!argv.includes('--preflight-only')) printFindings(t('verify.title'), result.verify, t);
  console.log(`\n  ${closingLine(result.summary, t)}\n`);
  process.exit(exitCode);
}

if (module === require.main) {
  main().catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { TOKEN_VARS, preflight, run, summarise, verify };
