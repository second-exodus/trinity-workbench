'use strict';

/**
 * Setup ledger — trinity-memory/project/setup-state.json
 *
 * A log of which setup steps ran, when, how long they took and whether they
 * succeeded. Looking at files alone ("is there a CLAUDE.md?") can only tell
 * that *something* happened; it cannot tell an aborted run from one that never
 * began, nor which step failed.
 *
 * Steps log themselves from inside the scripts, not from a particular
 * front-end, so the assistant-driven setup (trinity-install) and the UI
 * (trinity.js ui) end up writing the same record.
 *
 * The ledger is a convenience record, not an authority on the project. If it
 * is deleted only the history is lost; doctor.js and progress() rebuild the
 * essentials by looking at the file system.
 */

const fs = require('node:fs');
const path = require('node:path');
const projectPaths = require('./paths');

const paths = (root) => projectPaths.paths(root);

const SCHEMA = '1.0';
const MAX_HISTORY = 50;

const STATUS = Object.freeze({ OK: 'ok', ERROR: 'error', SKIPPED: 'skipped', RUNNING: 'running' });

function isFolder(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

function isNonEmptyFolder(dir) {
  try { return fs.readdirSync(dir).length > 0; } catch { return false; }
}

const exists = (file) => fs.existsSync(file);

/**
 * The setup steps in the order they run.
 *
 *   optional   the step is nice to have; it never holds back "complete"
 *   catalogue  only owed when the project has a catalogue to work from
 *   perArea    repeated once per selected work area (`select:<area>`)
 *   evidence   checks the step's result on disk, regardless of the ledger
 *
 * The evidence probes exist because the ledger is not the only way things get
 * done: install-into.js calls bootstrap directly, people run scripts by hand,
 * and older projects predate the ledger. Reporting their finished work as
 * "open" would send people round in circles, so when the record and the disk
 * disagree, the disk is believed.
 */
const SETUP_STEPS = [
  { id: 'bootstrap', optional: false, evidence: (p) => !exists(p.appPackage) || isFolder(p.appModules) },
  { id: 'config',    optional: false, evidence: (p) => exists(p.projectConfigFile) },
  { id: 'init',      optional: false, evidence: (p) => isFolder(p.tasksDir) },
  { id: 'rulebook',  optional: false, evidence: (p) => exists(p.claudeMd) },
  { id: 'catalogue', optional: false, catalogue: true, evidence: (p) => exists(p.registryFile) },
  {
    id: 'select', optional: false, catalogue: true, perArea: true,
    evidence: (p, area) => areasListedIn(p).includes(area),
  },
  { id: 'resolve',   optional: false, catalogue: true, evidence: (p) => isNonEmptyFolder(p.sourcesDir) && isFolder(p.sourcesDir) },
  { id: 'apply',     optional: false, catalogue: true, evidence: (p) => exists(p.waManifest) },
  { id: 'sync',      optional: false, evidence: (p) => isNonEmptyFolder(p.claudeSkills) && isFolder(p.claudeSkills) },
  // Registering with the dashboard leaves no local trace; the ledger is the only witness.
  { id: 'register', optional: true, evidence: null }, // no probe possible
];

/** Strip an area suffix: 'select:testing/core' → 'select'. */
function stepIdWithoutArea(id) {
  const text = String(id);
  const colon = text.indexOf(':');
  return colon === -1 ? text : text.slice(0, colon);
}

function createEmptyLedger() {
  const blank = { schema: SCHEMA, updatedAt: null };
  blank.steps = {};
  blank.history = [];
  return blank;
}

function loadLedger(root) {
  let stored;
  try {
    stored = JSON.parse(fs.readFileSync(paths(root).ledgerFile, 'utf8'));
  } catch {
    return createEmptyLedger();
  }
  if (stored === null || typeof stored !== 'object') return createEmptyLedger();
  // Older or foreign schema versions are lifted to the current one.
  return Object.assign(createEmptyLedger(), stored, { schema: stored.schema === SCHEMA ? stored.schema : SCHEMA });
}

/** Persist atomically (write a sibling temp file, then rename over the original). */
function storeLedger(projectRoot, data) {
  const target = paths(projectRoot).ledgerFile;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staging = target + '.tmp';
  fs.writeFileSync(staging, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(staging, target);
  return data;
}

/** Copy only the optional fields that were actually given. */
function pickDefined(source, keys) {
  const picked = {};
  for (const key of keys) if (source[key] !== undefined) picked[key] = source[key];
  return picked;
}

/**
 * Store the result of a step. Examples: `record(dir, 'sync', 'ok')`, or with an
 * area suffix and a reason: `record(dir, 'select:testing/core', 'error', { detail: 'unknown area' })`.
 */
function recordStepStatus(projectRoot, id, status, extra = {}) {
  const book = loadLedger(projectRoot);
  const now = new Date().toISOString();

  book.steps[id] = Object.assign({ status, at: now }, pickDefined(extra, ['detail', 'durationMs', 'meta']));
  book.updatedAt = now;

  // A "running" marker is transient; history keeps final outcomes only.
  const settled = status !== STATUS.RUNNING;
  if (settled) {
    book.history.push(Object.assign({ id, status, at: now }, pickDefined(extra, ['detail'])));
    const overflow = book.history.length - MAX_HISTORY;
    if (overflow > 0) book.history = book.history.slice(overflow);
  }
  return storeLedger(projectRoot, book);
}

function recordOutcome(root, id, startedAt, error) {
  const elapsed = Date.now() - startedAt;
  if (error) recordStepStatus(root, id, STATUS.ERROR, { durationMs: elapsed, detail: error.message });
  else recordStepStatus(root, id, STATUS.OK, { durationMs: elapsed });
}

/** Run an async step: mark it running, then log ok or error with its duration. */
async function runStepOnce(projectRoot, id, work) {
  const t0 = Date.now();
  recordStepStatus(projectRoot, id, 'running');
  let value;
  try {
    value = await work();
  } catch (err) {
    recordOutcome(projectRoot, id, t0, err);
    throw err;
  }
  recordOutcome(projectRoot, id, t0, null);
  return value;
}

/** Synchronous counterpart for CLI scripts; output and return value pass through untouched. */
function runStepOnceSync(projectRoot, id, work) {
  const t0 = Date.now();
  let value;
  try {
    value = work();
  } catch (err) {
    recordOutcome(projectRoot, id, t0, err);
    throw err;
  }
  recordOutcome(projectRoot, id, t0, null);
  return value;
}

/** Expand SETUP_STEPS into the concrete steps this project owes. */
function owedSteps(root, p, areas) {
  const hasCatalogue = Boolean(require('./registry-source').registrySource(root)) || exists(p.registryFile);
  const list = [];
  for (const def of SETUP_STEPS) {
    if (def.catalogue && !hasCatalogue) continue; // nothing to load, pick or build
    if (!def.perArea) { list.push(Object.assign({}, def)); continue; }
    // With no area chosen yet the step still appears once, as open work.
    if (areas.length === 0) list.push(Object.assign({}, def));
    for (const area of areas) list.push(Object.assign({}, def, { id: `${def.id}:${area}`, area }));
  }
  return list;
}

/** Decide where one owed step belongs: 'done', 'failed' or 'open', plus the row to show. */
function classify(want, entry, p) {
  const status = entry ? entry.status : undefined;

  if (want.evidence) {
    // When a result can be checked, the check wins over the record. The ledger
    // is committed with trinity-memory/, while node_modules/, .claude/ and
    // .cache/ are not — a fresh clone would otherwise inherit "done" for work
    // that never happened on this machine.
    let onDisk;
    if (!want.perArea) onDisk = want.evidence(p);
    else onDisk = want.area ? want.evidence(p, want.area) : false;

    if (onDisk) {
      const settled = status === STATUS.SKIPPED ? STATUS.SKIPPED : STATUS.OK;
      return ['done', Object.assign({}, want, entry || {}, { status: settled, inferred: !entry })];
    }
    if (status === STATUS.ERROR) return ['failed', Object.assign({}, want, entry)];
    return ['open', Object.assign({}, want)];
  }

  // No probe possible: the ledger is all there is.
  if (status === STATUS.ERROR) return ['failed', Object.assign({}, want, entry)];
  if (status === STATUS.OK || status === STATUS.SKIPPED) return ['done', Object.assign({}, want, entry)];
  return ['open', Object.assign({}, want)];
}

/**
 * Summarise the setup: which steps are done, open or broken. `areas` (from
 * workbench.json) decides how many per-area steps are expected.
 *
 * A step counts as done when the ledger says ok/skipped or its evidence is on
 * disk (then marked `inferred` if the ledger is silent). It is failed only if
 * the ledger reports an error and the evidence is missing — a later fix beats
 * an old failure. Everything else is open.
 */
function setupProgress(projectRoot, areas = []) {
  const book = loadLedger(projectRoot);
  const p = paths(projectRoot);
  const expected = owedSteps(projectRoot, p, areas);

  const buckets = { done: [], open: [], failed: [] };
  for (const want of expected) {
    const [bucket, row] = classify(want, book.steps[want.id] || null, p);
    buckets[bucket].push(row);
  }

  const finished = new Set(buckets.done.map((row) => row.id));
  const mandatory = expected.filter((s) => !s.optional);
  const mandatoryDone = mandatory.filter((s) => finished.has(s.id)).length;

  return {
    ledger: book,
    expected,
    done: buckets.done,
    open: buckets.open,
    failed: buckets.failed,
    total: mandatory.length,
    doneCount: mandatoryDone,
    complete: buckets.failed.length === 0 && mandatoryDone === mandatory.length,
    // Anything recorded, or anything found on disk, means setup has begun.
    started: Object.keys(book.steps).length > 0 || buckets.done.length > 0,
    nextStep: buckets.open.find((s) => !s.optional) || null,
    lastRun: book.updatedAt,
  };
}

/** Area ids listed in workbench.json (`workAreas`, or the older `areas`). */
function areasListedIn(p) {
  let workbench;
  try {
    workbench = JSON.parse(fs.readFileSync(p.workbenchFile, 'utf8'));
  } catch {
    return [];
  }
  const raw = workbench.workAreas || workbench.areas || [];
  const ids = [];
  for (const item of raw) {
    const id = typeof item === 'string' ? item : item.id;
    if (id) ids.push(id);
  }
  return ids;
}

/** The disciplines the project chose — information the ledger itself does not hold. */
function ledgerSelectedAreas(projectRoot) {
  return areasListedIn(paths(projectRoot));
}

module.exports = {
  SCHEMA,
  SETUP_STEPS,
  STATUS,
  loadLedger,
  storeLedger,
  recordStepStatus,
  runStepOnce,
  runStepOnceSync,
  setupProgress,
  ledgerSelectedAreas,
  stepIdWithoutArea,
  createEmptyLedger,
};
