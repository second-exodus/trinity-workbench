#!/usr/bin/env node
'use strict';
/**
 * company.js — Firma fragen, for the chat setup (skill trinity-install, Step 0.3); the workbench asks the same through
 * /api/setup/company and /api/setup/fetch (lib/setup-company.js).
 *
 * Usage:
 *   node trinity.js company --json                         does the company have this project already?
 *                                                        way: pull (fetch this clone up) · clone (choose a project) · none
 *   node trinity.js company --fetch <id> [--url <address>] [--switch] [--json]
 *                                                        fetch it from its repository instead of setting it up
 *   node trinity.js company --puzzles <area,area> [--community] [--json]
 *                                                        the shared puzzles that fit these areas (lib/setup-puzzles.js);
 *                                                        the community's only to show, nothing comes straight from there
 *   node trinity.js company --take <id,id> [--json]
 *                                                        take the company's into the project (as the setup run's step puzzles)
 *
 * Exit code 0 when the answer came (also way none), 1 when fetching or taking failed (the answer says why: error).
 */
const { findProjectRoot } = require('./lib/project-root.js');
const F = require('./lib/setup-company');
const { runScript } = require('./lib/orchestrate');

const ROOT = findProjectRoot(process.cwd());
const argv = process.argv.slice(2);
const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] || '' : ''; };
const asJson = argv.includes('--json');

(async () => {
  if (argv.includes('--fetch')) {
    const r = await F.holen(ROOT, { id: arg('--fetch'), url: arg('--url'), switch: argv.includes('--switch'), run: name => runScript(ROOT, name, []) });
    if (asJson) console.log(JSON.stringify(r));
    else for (const s of r.steps) console.log(`[firma] ${s.step}: ${s.state}${s.error ? ' (' + s.error + (s.detail ? ': ' + s.detail : '') + ')' : ''}`);
    process.exit(r.ok ? 0 : 1 /* failed steps give exit code 1 */);
  }
  const list = name => arg(name).split(',').map(s => s.trim()).filter(Boolean);
  if (argv.includes('--puzzles')) {
    const r = await require('./lib/setup-puzzles').matching(ROOT, list('--puzzles'), { community: argv.includes('--community') });
    if (asJson) console.log(JSON.stringify(r));
    else for (const [src, s] of Object.entries(r)) {
      if (!s.connected) { console.log(`[firma] ${src}: not connected`); continue; }
      for (const i of s.items) console.log(`[firma] ${src} ${i.fit === 'area' ? '●' : '○'} ${i.id} (${i.topic || (i.tags || []).join(' ')}) — ${i.description}`);
    }
    return;
  }
  if (argv.includes('--take')) {
    // only from trinity-internal: nothing straight from the community (AGENTS.md), the company approves it first
    const out = [];
    for (const id of list('--take')) {
      const r = await require('./lib/platform-take').take(ROOT, id, {}, { setup: true }).catch(e => ({ ok: false, error: e.message }));
      out.push({ id, ok: !!r.ok, ...(r.ok ? {} : { error: r.error || 'failed' }) });
    }
    if (asJson) console.log(JSON.stringify({ ok: out.every(x => x.ok), taken: out }));
    else for (const x of out) console.log(`[firma] ${x.id}: ${x.ok ? 'ok' : x.error}`);
    process.exit(out.every(x => x.ok) ? 0 : 1);
  }
  const r = await F.check(ROOT);
  if (asJson) console.log(JSON.stringify(r));
  else if (r.way === 'pull') console.log(`[firma] ${r.match.name} (${r.match.repo}) is a company project: node trinity.js company --fetch ${r.match.id}`);
  else if (r.way === 'clone') console.log(`[firma] ${r.projects.length} company projects to fetch: ${r.projects.map(p => p.id).join(', ')}`);
  else console.log(`[firma] nothing to fetch${r.error ? ' (' + r.error + ')' : ''}`);
})();
