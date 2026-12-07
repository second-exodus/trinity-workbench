/**
 * coverage-gap.js — which documented module behaviour has no test file yet?
 *
 *   node trinity.js coverage-gap
 *
 * Sources
 *   - modules (Memory › Module): the requirement rows of a module's MODULE.md;
 *     older projects describe scenarios as checklist items under a "Scope"
 *     heading in <module>/spec.md instead
 *   - test files: every *.spec.ts below <testDir>/uitests/ and <testDir>/apitests/
 *     (testDir from project/config.json, default e2e-tests)
 *
 * How a test file gets attributed to a module
 *   1. explicitly, through `coveredBy` (one path/glob or a list) in the module
 *      file — this wins;
 *   2. otherwise by name: the first folder below uitests/ or apitests/,
 *      lower-cased with spaces and "&" turned into "-", equals the module folder.
 *
 * Every module gets a status: covered | partial | uncovered | no-spec | no-scenarios.
 * Test files nobody claims are listed as orphans; module folders with no
 * describing file at all as undocumented.
 *
 * Report: <memoryDir>/skill-output/trinity-coverage-gap/YYYY-MM-DD_coverage-gap.md,
 * plus a `coverage_gap_completed` event for the dashboard.
 */

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = require('./lib/project-root');
const moduleLib = require('./lib/modules');

const ROOT = projectRoot.findProjectRoot();

function readJsonOr(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

const MEMORY      = path.join(ROOT, readJsonOr(path.join(ROOT, 'trinity.config.json'), {}).memoryDir ?? 'trinity-memory');
const MODULE_ROOT = moduleLib.dir(ROOT);   // Memory › Module, or the configured folder
const REPORT_DIR  = path.join(MEMORY, 'skill-output', 'trinity-coverage-gap');

const projectCfgFile = path.join(MEMORY, 'project', 'config.json');
// a broken config.json should fail loudly, just as a missing one quietly means the default
const projectCfg = fs.existsSync(projectCfgFile) ? JSON.parse(fs.readFileSync(projectCfgFile, 'utf8')) : {};
const TEST_ROOT = path.join(ROOT, projectCfg.testDir || 'e2e-tests');

const TEST_KINDS = [
  { kind: 'ui',  base: path.join(TEST_ROOT, 'uitests') },
  { kind: 'api', base: path.join(TEST_ROOT, 'apitests') },
];
const SKIPPED_DIRS = new Set(['utils', 'node_modules']);
const DONE_WORDS = /^(ja|yes|x|true|erfüllt|done)$/i;

const ICON = { covered: '✅', partial: '⚠️', uncovered: '❌', 'no-spec': '❔', 'no-scenarios': '➖' };

// columns of the overview table in the report
const OVERVIEW_COLUMNS = ['Module', 'Status', 'Scenarios', 'Covered', 'Spec files'];
// how this run shows up on the dashboard
const DASHBOARD = { skill: "trinity-coverage-gap", event: "coverage_gap_completed" };

const slash = text => text.split('\\').join('/');
const slugify = name => name.toLowerCase().replace(/[&\s]+/g, '-').replace(/-+/g, '-');
const asList = v => (Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []));

// ── reading the modules ───────────────────────────────────────────────────────

/** Frontmatter of a spec.md, where `key:` followed by `- item` lines forms a list. */
function splitSpec(text) {
  if (!text.startsWith('---')) return { meta: {}, body: text };
  const close = text.indexOf('\n---', 3);
  if (close < 0) return { meta: {}, body: text };
  const meta = {};
  let listKey = null;
  for (const row of text.slice(3, close).split('\n')) {
    const item = /^\s*-\s+(.+?)\s*$/.exec(row);
    if (item && listKey) {
      (meta[listKey] = meta[listKey] || []).push(item[1]);
      continue;
    }
    const pair = /^\s*([A-Za-z0-9_-]+)\s*:\s*(.*)\s*$/.exec(row);
    if (pair) {
      listKey = pair[1];
      meta[listKey] = pair[2] === '' ? [] : pair[2];
    }
  }
  return { meta, body: text.slice(close + 4) };
}

/** Checklist items of every section whose heading mentions "scope". */
function scopeItems(body) {
  const items = [];
  let collecting = false;
  for (const row of body.split('\n')) {
    if (/^#{1,6}\s+/.test(row)) { collecting = /scope/i.test(row); continue; }
    if (!collecting) continue;
    const box = /^\s*-\s+\[( |x|X)\]\s+(.+?)\s*$/.exec(row);
    if (box) items.push({ done: box[1] !== ' ', text: box[2] });
  }
  return items;
}

/** Requirement rows of a MODULE.md: first cell is the text, last cell says whether it is met. */
function requirementsOf(file) {
  const parsed = moduleLib.parse(ROOT, fs.readFileSync(file, 'utf8'));
  const table = Object.entries(parsed.values).find(([key, val]) => key.startsWith('req') && Array.isArray(val));
  const rows = table ? table[1] : [];
  const scenarios = rows
    .filter(r => Array.isArray(r) && String(r[0] || '').trim())
    .map(r => ({ done: DONE_WORDS.test(String(r[r.length - 1] || '').trim()), text: String(r[0]).trim() }));
  return { scenarios, coveredBy: asList(parsed.values.coveredBy) };
}

function describeModule(slug) {
  const dir = path.join(MODULE_ROOT, slug);
  const moduleFile = path.join(dir, 'MODULE.md');
  const specFile = path.join(dir, 'spec.md');
  const hasModuleFile = fs.existsSync(moduleFile);
  const hasSpec = fs.existsSync(specFile);
  const result = {
    slug,
    dir,
    hasSpec,
    hasOverview: hasModuleFile || fs.existsSync(path.join(dir, 'overview.md')),
    scenarios: [],
    coveredBy: [],
  };

  if (hasModuleFile) {
    const fromModule = requirementsOf(moduleFile);
    result.coveredBy = fromModule.coveredBy;
    // requirements in MODULE.md count as the module's spec
    if (fromModule.scenarios.length) return { ...result, ...fromModule, hasSpec: true, hasOverview: true };
  }
  if (hasSpec) {
    const { meta, body } = splitSpec(fs.readFileSync(specFile, 'utf8'));
    result.scenarios = scopeItems(body);
    // an unusable value in spec.md leaves what MODULE.md said
    if (Array.isArray(meta.coveredBy) || asList(meta.coveredBy).length) result.coveredBy = asList(meta.coveredBy);
  }
  return result;
}

function moduleFolders() {
  if (!fs.existsSync(MODULE_ROOT)) return [];   // no modules documented yet
  return fs.readdirSync(MODULE_ROOT, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort();
}

// ── finding the tests ─────────────────────────────────────────────────────────

function specFilesIn(dir) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  const visit = folder => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) { if (!SKIPPED_DIRS.has(entry.name)) visit(full); }
      else if (entry.isFile() && entry.name.endsWith('.spec.ts')) found.push(full);
    }
  };
  visit(dir);
  return found;
}

/** Minimal glob: `*` stands for any run of characters within one path segment. */
function globToRegExp(pattern) {
  const escape = s => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const segments = pattern.split('/').map(seg => seg.split('*').map(escape).join('[^/]*'));
  return new RegExp(`^${segments.join('/')}$`);
}

function claimedBy(pattern, testFile) {
  const re = globToRegExp(pattern);
  return re.test(slash(path.relative(TEST_ROOT, testFile.abs))) || re.test(testFile.rel);
}

function statusOf(mod, hits) {
  if (!mod.hasSpec) return 'no-spec';
  const wanted = mod.scenarios.length;
  if (!wanted) return hits ? 'covered' : 'no-scenarios';
  if (!hits) return 'uncovered';
  return hits < wanted ? 'partial' : 'covered';
}

function analyse() {
  const testFiles = TEST_KINDS.flatMap(({ kind, base }) =>
    specFilesIn(base).map(abs => ({ kind, abs, rel: slash(path.relative(base, abs)) })));
  const claimed = new Set();

  const modules = moduleFolders().map(slug => {
    const mod = describeModule(slug);
    const matched = [];
    const take = tf => { matched.push(tf); claimed.add(tf.abs); };

    // explicit claims: one entry per pattern that names the file
    for (const pattern of mod.coveredBy) testFiles.filter(tf => claimedBy(pattern, tf)).forEach(take);
    // by name, for files not yet claimed by this module
    for (const tf of testFiles) {
      if (matched.some(m => m.abs === tf.abs)) continue;
      if (slugify(tf.rel.split('/')[0]) === slug) take(tf);
    }
    return { ...mod, matched, status: statusOf(mod, matched.length) };
  });

  return { testFiles, modules, orphans: testFiles.filter(tf => !claimed.has(tf.abs)) };
}

// ── the report ────────────────────────────────────────────────────────────────

const shownPath = tf => '`' + slash(path.relative(TEST_ROOT, tf.abs)) + '`';
const byStatus = (modules, ...wanted) => modules.filter(m => wanted.includes(m.status));

function gapDetails(m) {
  const out = [`### \`${m.slug}\` — ${ICON[m.status]} ${m.status}`, ''];
  if (!m.hasSpec) {
    out.push('- There is no `spec.md`, so what the module should do is open.');
    if (m.hasOverview) out.push('- An `overview.md` is there and can serve as a starting point.');
    return out.concat('');
  }
  if (!m.scenarios.length) return out.concat('- `spec.md` lists no scenarios under `## Scope`.', '');
  out.push(`- At least one test file is attributed for ${m.matched.length} of ${m.scenarios.length} scenarios.`);
  if (m.matched.length) out.push('- Test files attributed to it:', ...m.matched.map(tf => `  - ${shownPath(tf)}`));
  else out.push('- Scenarios on record (none of them covered):', ...m.scenarios.map(s => `  - [${s.done ? 'x' : ' '}] ${s.text}`));
  return out.concat('');
}

function renderReport({ testFiles, modules, orphans }, day) {
  const out = [
    '# Coverage Gap Report',
    `Generated: ${day}`,
    '',
    `Test directory: \`${path.relative(ROOT, TEST_ROOT)}\``,
    `Modules found: ${modules.length}`,
    `Spec files found: ${testFiles.length}`,
    `Orphan specs (no module mapping): ${orphans.length}`,
    '',
    '> **How files are attributed:** a module can name its test files with `coveredBy:`',
    '> (in the frontmatter of spec.md or in MODULE.md). Without that, the first folder',
    '> below `uitests/` or `apitests/` has to match the module folder name. Projects with',
    '> a different test layout should set `coveredBy:`.',
    '', '---', '',
    '## Overview', '',
    `| ${OVERVIEW_COLUMNS.join(' | ')} |`,
    '|--------|--------|-----------|---------|------------|',
  ];
  for (const m of modules) {
    const wanted = m.scenarios.length;
    const hits = m.matched.length;
    const covered = wanted ? Math.min(hits, wanted) : (hits ? '—' : 0);
    out.push(`| \`${m.slug}\` | ${ICON[m.status] || ''} ${m.status} | ${wanted} | ${covered} | ${hits} |`);
  }

  out.push('', '---', '', '## Modules with gaps', '');
  const gaps = byStatus(modules, 'uncovered', 'partial', 'no-spec');
  if (gaps.length) gaps.forEach(m => out.push(...gapDetails(m)));
  else out.push('_Nothing missing: every module has test files._', '');

  if (orphans.length) {
    out.push('---', '', '## Orphan specs (no module found)', '',
      'No documented module claims these test files. Add a module folder',
      'under `trinity-memory/modules/<slug>/`, or list them in `coveredBy:` of an',
      'existing module.', '',
      ...orphans.map(tf => `- ${shownPath(tf)}`), '');
  }

  const undocumented = modules.filter(m => !m.hasSpec && !m.hasOverview);
  if (undocumented.length) {
    out.push('---', '', '## Undocumented modules', '',
      'Module folders in `trinity-memory/modules/` that have neither a `spec.md` nor an `overview.md`:', '',
      ...undocumented.map(m => `- \`${m.slug}\``), '');
  }

  out.push('---', '', '## Recommended next steps', '');
  const uncovered = byStatus(modules, 'uncovered');
  const partial = byStatus(modules, 'partial');
  const noSpec = byStatus(modules, 'no-spec');
  if (uncovered.length) {
    out.push(`- ${uncovered.length} module(s) without any test file → plan one task each with \`skill: trinity-generate-tests\`:`,
      ...uncovered.map(m => `  - \`${m.slug}\``));
  }
  if (partial.length) out.push(`- ${partial.length} module(s) only partly covered → close the remaining gaps.`);
  if (noSpec.length) out.push(`- ${noSpec.length} module(s) without spec.md → settle the scope first, then write tests (\`trinity-analyze-project\`).`);
  if (!uncovered.length && !partial.length && !noSpec.length) out.push('- No gaps found.');
  out.push('');

  return { text: out.join('\n'), gaps, uncovered, partial, noSpec, undocumented };
}

function coveragePercent(modules) {
  let total = 0;
  let covered = 0;
  for (const m of modules) {
    total += m.scenarios.length;
    if (m.status === 'covered') covered += m.scenarios.length;
    else if (m.status === 'partial') covered += m.matched.length;
  }
  return total ? Math.round((covered / total) * 100) : null;
}

function main() {
  const analysis = analyse();
  const day = new Date().toISOString().slice(0, 10);
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const reportFile = path.join(REPORT_DIR, `${day}_coverage-gap.md`);
  const report = renderReport(analysis, day);
  fs.writeFileSync(reportFile, report.text, 'utf8');

  const shown = slash(path.relative(ROOT, reportFile));
  const tally = [
    ['Modules', analysis.modules.length],
    ['Specs', analysis.testFiles.length],
    ['Gaps', report.gaps.length],
    ['  uncovered', report.uncovered.length],
    ['  partial', report.partial.length],
    ['  no-spec', report.noSpec.length],
    ['Orphan specs', analysis.orphans.length],
    ['Undocumented', report.undocumented.length],
  ];
  console.log(`[coverage-gap] report written: ${path.relative(ROOT, reportFile)}`);
  for (const [label, n] of tally) console.log(`  ${(label + ':').padEnd(15)}${n}`);

  // tell the dashboard, without waiting for it and without failing on it
  const count = status => byStatus(analysis.modules, status).length;
  require('./dashboard-emit').emit({
    skill: DASHBOARD.skill,
    eventType: DASHBOARD.event,
    summary: {
      coverage: {
        covered: count('covered'),
        partial: count('partial'),
        uncovered: count('uncovered'),
        coveragePercent: coveragePercent(analysis.modules),
      },
    },
    artifacts: [{ type: 'coverage-gap-report', path: shown }],
  }).catch(() => {});
}

main();
