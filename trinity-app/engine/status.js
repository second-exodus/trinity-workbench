#!/usr/bin/env node
'use strict';

/**
 * Project status, read from the setup ledger.
 *
 * Usage (through the launcher):
 *   node trinity.js status          readable overview
 *   node trinity.js status --json   the same as JSON (the setup skill reads this)
 *
 * The answer comes from what setup recorded (trinity-memory/project/setup-state.json),
 * not from guessing at files on disk. Whatever the state, the output closes with exactly
 * one suggested next step.
 */

const ledger = require('./lib/ledger.js');
const { forProject } = require('./lib/i18n.js');
const { readProjectConfig, findProjectRoot } = require('./lib/paths');

/** Human label of a ledger entry; per-area steps carry the area name in their label. */
function stepLabel(t, entry) {
  const key = `step.${ledger.stepIdWithoutArea(entry.id)}.label`;
  if (!entry.area) return t(key);
  return t(`${key}.area`, { area: entry.area });
}

function formatTime(iso, t) {
  if (!iso) {
    return t('never');
  }
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return t('unknown');
  return when.toLocaleString();
}

// Picks the headline and the one next action for the current progress.
function verdict(progress, t) {
  if (!progress.started) {
    return { headline: t('status.notSetUp'), next: t('status.notSetUp.next') };
  }
  const [firstFailure] = progress.failed;
  if (firstFailure) {
    return { headline: t('status.broken', { step: stepLabel(t, firstFailure) }), next: t('verify.fixAll') };
  }
  if (progress.complete) {
    return { headline: t('status.done'), next: t('status.done.next') };
  }
  const headline = t('status.partial', { done: progress.doneCount, total: progress.total });
  const next = progress.nextStep
    ? t('status.partial.next', { step: stepLabel(t, progress.nextStep) })
    : t('status.done.next');
  return { headline, next };
}

function build(root, t) {
  const projectRoot = root === undefined ? findProjectRoot() : root;
  const translate = t === undefined ? forProject(projectRoot) : t;
  const chosenAreas = ledger.ledgerSelectedAreas(projectRoot);
  const state = ledger.setupProgress(projectRoot, chosenAreas);
  return {
    root: projectRoot,
    lang: translate.lang,
    t: translate,
    cfg: readProjectConfig(projectRoot) || {},
    areas: chosenAreas,
    progress: state,
    ...verdict(state, translate),
  };
}

function asJson(state) {
  const { t, progress: p, ...plain } = state;
  const label = e => stepLabel(t, e);
  const counters = {};
  for (const field of ['complete', 'started', 'doneCount', 'total']) counters[field] = p[field];
  return Object.assign(plain, counters, {
    done: p.done.map(e => ({ id: e.id, label: label(e), at: e.at })),
    open: p.open.map(e => ({ id: e.id, label: label(e) })),
    failed: p.failed.map(e => ({ id: e.id, label: label(e), detail: e.detail })),
    lastRun: p.lastRun,
  });
}

function asText(state) {
  const { t, progress, cfg, areas } = state;
  const out = ['', t('status.title'), ''];

  const facts = [
    [cfg.projectName, () => `${t('status.project')}: ${cfg.projectName}`],
    [areas.length, () => `${t('status.installed')}: ${areas.join(', ')}`],
    [progress.lastRun, () => `${t('status.lastRun')}: ${formatTime(progress.lastRun, t)}`],
  ];
  for (const [present, line] of facts) if (present) out.push(`  ${line()}`);
  out.push('', `  ${state.headline}`, '');

  const groups = [
    ['status.heading.done', progress.done, e => `✓ ${stepLabel(t, e)}`],
    ['status.heading.failed', progress.failed, e => `✗ ${stepLabel(t, e)}${e.detail ? ` — ${e.detail}` : ''}`],
    ['status.heading.open', progress.open, e => `○ ${stepLabel(t, e)}`],
  ];
  for (const [heading, entries, render] of groups) {
    if (!entries.length) continue;
    out.push(`  ${t(heading)}`, ...entries.map(e => `    ${render(e)}`), '');
  }

  out.push(`  👉 ${state.next}`, '');
  if (progress.failed.length) out.push(`  ${t('status.hint.doctor')}`, '');
  return out.join('\n');
}

function main() {
  const state = build(findProjectRoot());
  if (process.argv.includes('--json')) console.log(JSON.stringify(asJson(state), null, 2));
  else console.log(asText(state));
}

module.exports = { stepLabel, build };

if (module === require.main) {
  main();
}
