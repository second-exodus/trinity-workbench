/**
 * feedback-loop.js — turns repeatedly failing test files into fix tasks.
 *
 *   node trinity.js feedback-loop [--json <path>] [--threshold <n>] [--reset] [--dry]
 *
 *   --json <path>     Playwright JSON report (default: <testDir>/test-results/results.json)
 *   --threshold <n>   red runs in a row before a task is opened (default: 2)
 *   --reset           forget all counters, then stop
 *   --dry             report what would happen without writing anything
 *
 * Every spec file has a streak counter, kept in .trinity/failure-counts.json
 * (lib/feedback-state.js, gitignored): a red run adds one, a green run sets it
 * back to zero. Once a streak reaches the threshold the spec needs a fix task:
 *
 *   - if one is still open, it only gets a new line under "## Log";
 *   - otherwise a task is opened — with flows set up as a normal task
 *     "Fix: <spec>" of kind "fix" in the default flow, in older projects as
 *     tasks/planned/<date>_fix-<slug>.md.
 *
 * Typical triggers: by hand after `npx playwright test`, from an editor hook
 * (setup/hooks/feedback-schleife), or chained in an npm script after the test run.
 */

const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');

const projectRoot = require('./lib/project-root');

const ROOT = projectRoot.findProjectRoot();

function memoryDirOf(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'trinity.config.json'), 'utf8')).memoryDir ?? 'trinity-memory';
  } catch {
    return 'trinity-memory';
  }
}

const MEMORY    = path.join(ROOT, memoryDirOf(ROOT));
const TASK_ROOT = path.join(MEMORY, 'project', 'tasks');
const counters  = require('./lib/feedback-state').feedbackState(ROOT);

const projectCfgFile = path.join(MEMORY, 'project', 'config.json');
const projectCfg = fs.existsSync(projectCfgFile) ? JSON.parse(fs.readFileSync(projectCfgFile, 'utf8')) : {};

const LOG = '[feedback-loop]';
const HEAL_SKILL = 'trinity-self-heal-tests';
// names under which runs and new tasks reach the dashboard
const DASHBOARD = { skill: "trinity-feedback-loop", done: "feedback_loop_completed", created: "fix_task_created" };
const dateStamp = () => new Date().toISOString().slice(0, 10);
const shown = file => path.relative(ROOT, file);

// ── options ───────────────────────────────────────────────────────────────────

/** A flag's value: the next word, `true` when the flag stands alone, `fallback` when missing. */
function readOption(argv, flag, fallback) {
  const at = argv.indexOf(flag);
  if (at < 0) return fallback;
  const next = argv[at + 1];
  return next && !next.startsWith('--') ? next : true;
}

function parseOptions(argv) {
  const json = readOption(argv, '--json', null);
  return {
    reset: Boolean(readOption(argv, '--reset', false)),
    dry: Boolean(readOption(argv, '--dry', false)),
    threshold: parseInt(readOption(argv, '--threshold', '2'), 10),
    resultsFile: json
      ? path.resolve(json)
      : path.join(ROOT, projectCfg.testDir || 'e2e-tests', 'test-results', 'results.json'),
  };
}

const opts = parseOptions(process.argv.slice(2));

// ── reading the Playwright report ─────────────────────────────────────────────

const OK_STATES = new Set(['passed', 'skipped']);
const BAD_STATES = new Set(['failed', 'timedOut']);

function verdict(tests) {
  if (!tests || !tests.length) return 'unknown';
  const allOk = tests.every(t => (t.results || []).every(r => OK_STATES.has(r.status)));
  return allOk ? 'passed' : 'failed';
}

/** First line of the first error message among the failed attempts, or null. */
function firstError(tests) {
  if (!tests) return null;
  for (const attempt of tests.flatMap(t => t.results || [])) {
    if (!BAD_STATES.has(attempt.status)) continue;
    const message = attempt.error?.message || attempt.errors?.[0]?.message || '';
    const line = message.split('\n')[0];
    if (line) return line;
  }
  return null;
}

/** All specs of a suite tree, depth first, each with its file, title, verdict and error line. */
function collectSpecs(suites, list = []) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) {
      list.push({
        file: spec.file || suite.file,
        title: spec.title,
        status: verdict(spec.tests),
        errorSnippet: firstError(spec.tests),
      });
    }
    collectSpecs(suite.suites, list);
  }
  return list;
}

function loadSpecs() {
  if (!fs.existsSync(opts.resultsFile)) {
    console.error(`${LOG} no results.json at ${shown(opts.resultsFile)}`);
    console.error('  Is the json reporter switched on in playwright.config.ts?');
    process.exit(0); // nothing to evaluate is not a failure
  }
  return collectSpecs(JSON.parse(fs.readFileSync(opts.resultsFile, 'utf8')).suites || []);
}

// ── fix tasks ─────────────────────────────────────────────────────────────────

const FOLDERS_IGNORED_IN_SLUG = new Set(['uitests', 'apitests', 'tests']);

/** "uitests/auth/login.spec.ts" → "auth-login" (Playwright paths are relative to its config). */
function slugFor(specFile) {
  return specFile
    .replace(/\\/g, '/')
    .replace(/\.spec\.ts$/, '')
    .split('/')
    .filter(part => part && !FOLDERS_IGNORED_IN_SLUG.has(part))
    .join('-')
    .toLowerCase()
    .replace(/[&\s]+/g, '-')   // spaces and "&" become dashes …
    .replace(/-+/g, '-');      // … and runs of dashes collapse to one
}

// When flows are set up, fix tasks live in them; otherwise in the old planned/ folder.
function loadFlows() {
  try {
    const lib = require('./lib/flows');
    return lib.loadWorkflowConfig(ROOT).flows.length ? lib : null;
  } catch { return null; }
}
const flows = loadFlows();

// legacy folders whose tasks still count as open
const OPEN_BUCKETS = ['doing', 'planned'];

const taskTitle = specFile => `Fix: ${specFile}`;

/** An open fix task for this spec: in a flow (not in its last step) or as a legacy file. */
function openFixTask(specFile) {
  if (flows && specFile) {
    const workflow = flows.loadWorkflowConfig(ROOT);
    const finalStep = new Map(workflow.flows.map(f => [f.id, flows.stepFolderName(f.steps[f.steps.length - 1])]));
    const hit = flows.scanAllTasks(ROOT, workflow)
      .find(t => !t.legacy && t.title === taskTitle(specFile) && finalStep.get(t.flow) !== t.step);
    if (hit) return hit.file;
  }
  const suffix = `_fix-${slugFor(specFile)}.md`;
  const openFolders = OPEN_BUCKETS.map(b => path.join(TASK_ROOT, b)).filter(d => fs.existsSync(d));
  for (const dir of openFolders) {
    const name = fs.readdirSync(dir).find(f => f.endsWith(suffix));
    if (name) return path.join(dir, name);
  }
  return null;
}

function addLogLine(file, entry) {
  if (opts.dry) return;
  let text = fs.readFileSync(file, 'utf8').trimEnd();
  if (!/\n## Log\b/.test(text)) text += '\n\n## Log';
  fs.writeFileSync(file, `${text}\n- ${entry}\n`, 'utf8');
}

/** Body of a fix task from "## Idea" on; the legacy file puts frontmatter and a title in front. */
function taskSections(spec, streak, day) {
  const sections = [
    ['Idea', [
      `This spec has now failed ${streak} times in a row, so the feedback loop opened a task.`,
      'Recording the trigger keeps the fix from being handled like a one-off red test.',
    ]],
    ['Goal', [
      `Get the spec green again (${streak} red runs in a row). Use the self-heal-tests skill —`,
      'usually a selector has gone stale or a backend answer has changed.',
    ]],
    ['Spec', [
      `- Spec file: \`${spec.file}\``,
      ...(spec.title ? [`- Test: \`${spec.title}\``] : []),
    ]],
    ['Last error', [
      spec.errorSnippet ? ['```', spec.errorSnippet, '```'].join('\n') : '_(results.json carries no error details)_',
    ]],
    ['Steps', [
      `1. Run it locally with a trace: \`npx playwright test ${spec.file} --trace=on\``,
      '2. Run `trinity-self-heal-tests` — it checks the selectors against the live DOM',
      '3. Fix, see it pass, then move the task to `done/`',
    ]],
    ['Log', [`- ${day} created by feedback-loop (${streak}x red)`]],
  ];
  return sections.map(([heading, rows]) => [`## ${heading}`, ...rows].join('\n')).join('\n\n') + '\n';
}

function openFixTaskFor(spec, streak, day) {
  const legacyFile = path.join(TASK_ROOT, 'planned', `${day}_fix-${slugFor(spec.file)}.md`);
  const sections = taskSections(spec, streak, day);

  if (flows) {
    if (opts.dry) {
      console.log(`  WOULD CREATE a task "${taskTitle(spec.file)}" in the default flow`);
      return legacyFile;
    }
    return flows.addNewTask(ROOT, { title: taskTitle(spec.file), kind: 'fix', body: sections.trim() }).file;
  }
  if (opts.dry) {
    console.log(`  WOULD CREATE ${shown(legacyFile)}`);
    return legacyFile;
  }
  const frontmatter = [
    '---',
    `id: fix-${slugFor(spec.file)}`,
    'status: planned',
    `skill: ${HEAL_SKILL}`,
    'source: feedback-loop',
    '---',
  ].join('\n');
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
  fs.writeFileSync(legacyFile, `${frontmatter}\n# ${taskTitle(spec.file)}\n\n${sections}`, 'utf8');
  return legacyFile;
}

// ── one run ───────────────────────────────────────────────────────────────────

function readCounters() {
  try {
    return counters.load();
  } catch {
    console.error(`${LOG} failure-counts.json is unreadable — starting from zero`);
    const blank = { counts: {}, lastRunAt: null };
    return blank;
  }
}

/** Let background agents waiting on "test-red <n>" (T-AL6J) know which spec failed and its streak; never blocks the loop. */
function reportRedRun(specFile, testKey, streak) {
  try {
    const runs = require('./lib/agent-runs');
    runs.noteEvent(ROOT, 'test-red', { spec: specFile, test: testKey, count: streak });
  } catch { /* an agent hiccup must not stop the feedback loop */ }
}

function evaluate(state, specs, day) {
  const outcome = { passed: 0, failed: 0, created: [], appended: [], reset: [] };
  for (const spec of specs) {
    const key = spec.file;
    const before = state.counts[key] || 0;

    if (spec.status === 'passed') {
      outcome.passed += 1;
      if (before > 0) { state.counts[key] = 0; outcome.reset.push(key); }
      continue;
    }
    if (spec.status !== 'failed') continue; // no verdict — leave the counter alone

    outcome.failed += 1;
    const streak = before + 1;
    state.counts[key] = streak;
    if (!opts.dry) reportRedRun(spec.file, key, streak);
    if (streak < opts.threshold) continue;

    const existing = openFixTask(spec.file);
    if (existing) {
      addLogLine(existing, `${day} another failure (now ${streak}x red in a row)`);
      outcome.appended.push({ key, file: existing, count: streak });
    } else {
      outcome.created.push({ key, file: openFixTaskFor(spec, streak, day), count: streak });
    }
  }
  return outcome;
}

function printOutcome(o) {
  console.log(`${LOG} results: ${o.passed} passed, ${o.failed} failed (threshold ${opts.threshold})`);
  const groups = [
    [o.reset, 'reset counters', k => `    - ${k}`],
    [o.created, 'created fix-tasks', c => `    + ${shown(c.file)} (${c.count}x red)`],
    [o.appended, 'appended to existing', c => `    ~ ${shown(c.file)} (${c.count}x red)`],
  ];
  for (const [list, label, line] of groups) {
    if (!list.length) continue;
    console.log(`  ${label}: ${list.length}`);
    list.forEach(item => console.log(line(item)));
  }
  if (!o.created.length && !o.appended.length && !o.failed) console.log('  everything green — nothing to do');
}

function rebuildTaskboard() {
  try {
    const boardScript = path.join(__dirname, 'scan-coverage.js');
    childProcess.execSync(`node "${boardScript}"`, { stdio: 'inherit' });
  } catch (e) {
    console.error(`${LOG} scan-coverage.js failed:`, e.message);
  }
}

function notifyDashboard(o) {
  const dashboard = require('./dashboard-emit');
  const quiet = payload => dashboard.emit(payload).catch(() => {});
  quiet({
    skill: DASHBOARD.skill,
    eventType: DASHBOARD.done,
    summary: { feedbackLoop: { failedSpecs: o.failed, fixTasksCreated: o.created.length, threshold: opts.threshold } },
  });
  for (const c of o.created) {
    quiet({
      skill: DASHBOARD.skill,
      eventType: DASHBOARD.created,
      artifacts: [{ type: 'fix-task', path: shown(c.file).replace(/\\/g, '/') }],
    });
  }
}

function main() {
  if (opts.reset) {
    if (!opts.dry) counters.reset();
    console.log(`${LOG} State reset.`);
    process.exit(0);
  }

  const state = readCounters();
  const specs = loadSpecs();
  const outcome = evaluate(state, specs, dateStamp());

  state.lastRunAt = new Date().toISOString();   // key already exists, so its place in the JSON stays
  if (!opts.dry) counters.save(state);

  printOutcome(outcome);
  if (opts.dry) return;
  if (outcome.created.length) rebuildTaskboard();
  notifyDashboard(outcome);
}

main();
