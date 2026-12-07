'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { paths, findProjectRoot, readProjectConfig } = require('./paths');
const { forProject, translator } = require('./i18n');
const { explain } = require('./explain');
const ledger = require('./ledger');

/**
 * The setup run, once, for every front-end.
 *
 * The UI and the assistant were each about to grow their own copy of "which steps,
 * in which order, and what counts as done" — and two copies of a sequence drift the
 * moment one of them gains a step. So the sequence lives here, and a front-end only
 * decides how to render the events it emits.
 *
 * Events (all carry a step id):
 *   step  { id, label, does, after, status: running|ok|skipped|error, error? }
 *   log   { id, chunk }                      raw script output, for the "show me" panel
 *   done  { ok, verify }
 *
 * Every step is idempotent. Re-running a finished setup must be boring, not destructive:
 * we skip what is already proven, keep what the user has edited, and never touch .env.
 */

const TOKEN_VARS = [
  'AZURE_DEVOPS_TOKEN',   // Azure DevOps
  'GH_TOKEN',             // GitHub CLI
];

/** Tokens live in memory for the life of the process. Never written to disk, never logged. */
const tokens = new Map();

function setToken(name, value) {
  if (!TOKEN_VARS.includes(name)) throw new Error(`unknown token var: ${name}`);
  tokens.set(name, value);
  // Also expose it in this process's env so anything that reads process.env directly
  // (doctor.js, sync checks, spawned code that inherits env) sees it right away. Still
  // never written to disk — process.env is memory, not .env.
  process.env[name] = value;
}

function tokenStatus() {
  return Object.fromEntries(TOKEN_VARS.map(v => [v, !!(tokens.get(v) || process.env[v])]));
}

function childEnv() {
  const env = { ...process.env };
  for (const [k, v] of tokens) env[k] = v;
  return env;
}

/** Run an engine script. Never rejects — a non-zero exit is data, not an exception. */
function runScript(root, scriptName, args, onLog) {
  return new Promise(settle => {
    const p = paths(root);
    const script = path.join(p.scriptsDir, `${scriptName}.js`);
    if (!fs.existsSync(script)) {   // nothing to run: report it like a failed run
      const msg = `script not found: ${scriptName}`;
      onLog?.(msg + '\n');
      return settle({ code: 127, output: msg });
    }
    const child = spawn(process.execPath, [script, ...args], { cwd: root, env: childEnv(), windowsHide: true });
    let output = '';
    const collect = buf => { const s = buf.toString(); output += s; onLog?.(s); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', err => settle({ code: 1, output: output + err.message }));
    child.on('close', code => settle({ code: code ?? 0, output }));
  });
}

/** render-template reads its vars from stdin — no temp file to clean up, no vars.json to leak. */
function renderTemplate(root, templatePath, outputPath, vars, onLog) {
  return new Promise(settle => {
    const p = paths(root);
    const script = path.join(p.scriptsDir, 'render-template.js');
    const child = spawn(process.execPath, [script, templatePath, outputPath], { cwd: root, env: childEnv(), windowsHide: true });
    let output = '';
    const collect = buf => { const s = buf.toString(); output += s; onLog?.(s); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', err => settle({ code: 1, output: output + err.message }));
    child.on('close', code => settle({ code: code ?? 0, output }));
    child.stdin.write(JSON.stringify(vars));
    child.stdin.end();
  });
}

/** The catalogue, as the UI wants it. */
async function loadCatalogue(root, { refresh = false, repo = null, kind = 'internal' } = {}, onLog) {
  const src = require('./registry-source');
  const file = src.cacheFile(root, kind);
  let log = '';
  const cap = c => { log += c; onLog?.(c); };

  // an address the person entered is kept in the project (no address is built in)
  if (repo) src.setSource(root, kind, repo);
  const { code } = await runScript(root, 'resolve-registry',
    [...(refresh || repo ? ['--refresh'] : []), ...(repo ? ['--repo', repo] : []), '--kind', kind === 'community' ? 'community' : 'internal'], cap);
  if (kind !== 'community') ledger.recordStepStatus(root, 'catalogue', code === 0 ? ledger.STATUS.OK : ledger.STATUS.ERROR,
    code !== 0 ? { detail: `exit code ${code}` } : {});

  if (code !== 0 || !fs.existsSync(file)) {
    return { ok: false, error: explain(log, { root }), log };
  }

  let reg;
  try { reg = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { ok: false, error: explain('registry.json unreadable', { root }), log }; }

  const disciplines = (reg.workAreas || []).map(w => ({
    id: w.id,
    displayName: w.displayName || w.id,
    description: w.description || '',
    version: w.latestVersion || null,
    skills: w.provides?.skills?.length ?? 0,
    extends: w.extends || null,
  }));
  return { ok: true, disciplines, log };
}

// ── the run ───────────────────────────────────────────────────────────────────

async function orchestrate(input, emit) {
  const root = input.targetRoot || findProjectRoot();
  // Where the project is, written first, everything after reads it (lib/pointers.js). Trinity is always one closed
  // folder inside the project (Setup v3): the project is the folder above, unless the setup was told otherwise
  // (Projektwurzel when the git repository starts further up) or an older install spread Trinity over it.
  {
    const sd = require('./setup-detect');
    const host = input.hostDir || (path.relative(root, sd.projectDir(root).dir).split(path.sep).join('/') || '.');
    require('./pointers').setHost(root, host);
  }
  const p = paths(root);
  // The front-end tells us which language the user is looking at; honour it over the
  // project default, so the events we emit match the UI they came from.
  const t = input.language ? translator(input.language) : forProject(root);

  if (!fs.existsSync(p.scriptsDir)) {
    emit('step', { id: 'brain', label: t('doctor.brain.label'), status: 'error',
      error: { cause: t('doctor.brain.fail', { dir: path.relative(root, p.appDir).replace(/\\/g, '/') || p.config.appDir }), fix: t('doctor.brain.fix') } });
    return emit('done', { ok: false });
  }

  const projectName        = (input.projectName || path.basename(p.host)).trim();
  const projectDescription = (input.projectDescription || '').trim();
  const aiAssistant        = (input.aiAssistant || 'claude-code').trim();
  // asked as a folder of the project; Trinity's files name it from Trinity's own folder ("../e2e-tests")
  const testDir            = path.relative(root, path.resolve(p.host, (input.testDir || 'e2e-tests').trim())).split(path.sep).join('/');
  const areas              = (input.areas || []).filter(Boolean);
  const language           = t.lang;
  const reg                = input.register || null;
  const dashboardUrl       = (reg?.dashboardUrl || '').trim();

  const proven = ledger.setupProgress(root, areas);
  const isDone = id => proven.done.some(e => e.id === id);

  let ok = true;

  /**
   * One step. `skipIfDone` lets an already-finished step report itself as skipped
   * instead of running again — that is what makes a re-run boring.
   */
  const step = async (id, { skipIfDone = false, run }) => {
    if (!ok) return;

    const base = ledger.stepIdWithoutArea(id);
    const area = id.includes(':') ? id.split(':')[1] : null;
    const meta = {
      id,
      label: area ? t(`step.${base}.label.area`, { area }) : t(`step.${base}.label`),
      does:  t(`step.${base}.does`),
      after: t(`step.${base}.after`),
    };

    if (skipIfDone && isDone(id)) {
      ledger.recordStepStatus(root, id, ledger.STATUS.SKIPPED);
      return emit('step', { ...meta, status: 'skipped' });
    }

    emit('step', { ...meta, status: 'running' });
    const started = Date.now();   // for the step's duration

    try {
      const { code, output } = await run(chunk => emit('log', { id, chunk }));
      const durationMs = Date.now() - started;

      if (code === 0) {
        ledger.recordStepStatus(root, id, ledger.STATUS.OK, { durationMs });
        return emit('step', { ...meta, status: 'ok' });
      }

      ok = false;
      const error = explain(output, { root, t });
      ledger.recordStepStatus(root, id, ledger.STATUS.ERROR, { durationMs, detail: error.cause });
      emit('step', { ...meta, status: 'error', error });
    } catch (err) {
      ok = false;
      const error = explain(err.message, { root, t });
      ledger.recordStepStatus(root, id, ledger.STATUS.ERROR, { detail: error.cause });
      emit('step', { ...meta, status: 'error', error });
    }
  };

  // 1. Your answers. Merge-safe: we add fields, we never wipe ones we did not ask about.
  await step('config', {
    run: async () => {
      const existing = readProjectConfig(root) || {};
      const merged = {
        ...existing,
        projectName,
        testDir: existing.testDir || testDir,
        dashboardUrl: dashboardUrl || existing.dashboardUrl || '',
        aiAssistant,
        // set once from the UI at the first setup; after that only Einstellungen › Assistent changes it
        language: existing.language || language,
      };
      fs.mkdirSync(path.dirname(p.projectConfigFile), { recursive: true });
      delete merged.projectDescription;   // the sentence lives in the project description (PROJECT.md)
      fs.writeFileSync(p.projectConfigFile, JSON.stringify(merged, null, 2) + '\n', 'utf8');
      // name and sentence: title and first field of the project description (Memory › Projekt); the long one next
      try { require('./project-docs').takeSentence(root, projectDescription, { name: projectName, long: input.projectLong || '' }); } catch { /* the description stays as it is */ }
      return { code: 0, output: 'config.json written' };
    },
  });

  // trinity-core (lib/core.js): the parts chosen on the slide „trinity-core“; from here on Trinity may write into the project
  await step('kern', {
    run: async () => {
      require('./core').choose(root, input.kern && typeof input.kern === 'object' ? input.kern : {});
      return { code: 0, output: 'trinity-core chosen' };
    },
  });
  // Puzzle-Regeln (lib/puzzle-rules.js): what the slide shows counts as chosen, before the pointers are written
  await step('rules', {
    run: async () => {
      require('./puzzle-rules').choose(root, input.puzzleRules && typeof input.puzzleRules === 'object' ? input.puzzleRules : {});
      return { code: 0, output: 'puzzle rules chosen' };
    },
  });

  // Setup v3: an empty folder may get its git repository here (never in a folder above)
  if (input.gitInit) {
    await step('git', {
      run: async log => {
        if (fs.existsSync(path.join(p.host, '.git'))) { log('git: already there\n'); return { code: 0, output: '' }; }
        return new Promise(settle => {
          const child = spawn('git', ['init', '-q'], { cwd: p.host });
          child.on('error', e => settle({ code: 1, output: e.message }));
          child.on('close', code => settle({ code: code ?? 0, output: code ? 'git init failed' : '' }));
        });
      },
    });
  }

  // Setup v3: what the project already has, linked where it is (map.json); the areas; the team entry
  if (input.map || input.projectAreas || input.team || input.assets) {
    await step('link', {
      run: async log => {
        if (input.map) { require('./puzzle-map').save(root, input.map); log('map.json written\n'); }
        if (Array.isArray(input.projectAreas)) {
          const cfgNow = readProjectConfig(root) || {};
          cfgNow.areas = input.projectAreas.filter(a => typeof a === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(a)).slice(0, 200);
          fs.writeFileSync(p.projectConfigFile, JSON.stringify(cfgNow, null, 2) + '\n', 'utf8');
        }
        // Setup-Vorlage: the team's asset rules (types, rules, hosts) as the template brings them (lib/setup-template.js)
        if (input.assets && typeof input.assets === 'object' && !Array.isArray(input.assets)) {
          const cfgNow = readProjectConfig(root) || {};
          cfgNow.assets = input.assets;
          fs.writeFileSync(p.projectConfigFile, JSON.stringify(cfgNow, null, 2) + '\n', 'utf8');
          log('assets: rules from the template\n');
        }
        if (input.team && (input.team.email || input.team.name)) log('team: ' + require('./setup-detect').joinTeam(root, input.team) + '\n');
        return { code: 0, output: '' };
      },
    });
  }

  // 2. Memory skeleton + taskboard.
  await step('init', { run: log => runScript(root, 'init-project', [], log) });

  // 3. Rulebook — only if missing. Re-rendering would throw away the user's edits.
  await step('rulebook', {
    run: async log => {
      if (fs.existsSync(p.claudeMd)) { log(t('step.rulebook.kept') + '\n'); return { code: 0, output: '' }; }
      if (!fs.existsSync(p.coreTemplate)) { log('core template missing — skipped.\n'); return { code: 0, output: '' }; }
      const r = await renderTemplate(root, p.coreTemplate, p.claudeMd, {
        PROJECT_NAME: projectName,
        PROJECT_DESCRIPTION: projectDescription,
        PRODUCT_REPO_NAME: projectName,
        TEST_DIR: testDir,
      }, log);
      // the flow init-project set up (Kanban) gets its part in the new CLAUDE.md
      try { require('./flows').updateInstructionFiles(root); } catch { /* the next flow change writes it */ }
      return r;
    },
  });

  // 4. Record each chosen discipline.
  for (const area of areas) {
    await step(`select:${area}`, {
      run: log => runScript(root, 'select-discipline', ['--area', area, '--assistant', aiAssistant], log),
    });
  }

  // 5. Download + deploy.
  if (areas.length) {
    await step('resolve', { run: log => runScript(root, 'resolve-workspaces', [], log) });
    await step('apply',   { run: log => runScript(root, 'apply-workspaces', [], log) });
  }
  // Setup-Vorlage (lib/setup-template.js): every part of the template into the brain and the memory, before the
  // skills are delivered, so its own skills, agents and hooks reach the AI systems in the same run
  if (input.vorlage && input.vorlage.token) {
    await step('vorlage', {
      run: async log => {
        const r = await require('./setup-template').take(root, String(input.vorlage.token));
        if (!r.ok) return { code: 1, output: 'vorlage: ' + (r.error || 'failed') + (r.paths ? ' ' + r.paths.join(', ') : '') };
        const n = (r.parts || []).filter(x => x.action !== 'skip').length;
        log(`vorlage: ${n} part(s)${r.commit ? ', commit ' + r.commit : ''}${r.conflicts ? ', conflicts: ' + r.conflicts.join(', ') : ''}\n`);
        return { code: 0, output: '' };
      },
    });
  }
  // Setup v3, „Passt zu deinen Bereichen“ (lib/setup-puzzles.js): the company's shared puzzles the person ticked, taken
  // before the skills are delivered; one that does not come in is said in the log and the others still come. Nothing
  // comes straight from the community (AGENTS.md): the setup only shows those, the company approves them first.
  const picks = input.puzzles && typeof input.puzzles === 'object' ? input.puzzles : {};
  const fromInternal = (Array.isArray(picks.internal) ? picks.internal : []).map(String).filter(Boolean);
  if (fromInternal.length) {
    await step('puzzles', {
      run: async log => {
        const failed = [];
        for (const id of fromInternal) {
          const r = await require('./platform-take').take(root, id, {}, { setup: true }).catch(e => ({ ok: false, error: e.message }));
          log(`puzzles: ${id} ${r.ok ? 'ok' : '— ' + (r.error || 'failed')}\n`);
          if (!r.ok) failed.push(id);
        }
        return { code: failed.length && failed.length === fromInternal.length ? 1 : 0, output: '' };
      },
    });
  }
  await step('sync', { run: log => runScript(root, 'sync-skills', [], log) });
  // the MCP files of every AI system that is on (.mcp.json, .vscode/mcp.json …) — the setup never wrote them before
  await step('mcp', {
    run: async log => {
      const r = require('./mcp').apply(root);
      log(`mcp: ${r.touched.length + r.local.length} file(s)\n`);
      return { code: 0, output: '' };
    },
  });

  try {
    const r = require('./areas-start').supplement(root);
    if (!r.ok) throw new Error(r.error);
  } catch (e) { emit('log', { id: 'sync', chunk: t('ar.start.warning', { error: e.message }) + '\n' }); }

  // Setup v3: the standards chosen per gap (make writes the template into the project, never over a file)
  if (input.basis && typeof input.basis === 'object') {
    await step('basis', {
      run: async log => {
        const r = require('./basis').apply(root, input.basis, { name: projectName, desc: projectDescription, lang: language });
        log(`basis: ${r.made.length} made${r.made.length ? ' (' + r.made.join(', ') + ')' : ''}\n`);
        return { code: 0, output: '' };
      },
    });
  }
  // Bestandsaufnahme of a full project (lib/stocktake.js): the report, docs linked on Memory › Projekt, the differences
  // decided on the slide (each a task for the AI), the ticked findings as tasks in the flow „Einzug“
  if (input.bestand && typeof input.bestand === 'object') {
    await step('bestand', {
      run: async log => {
        const b = require('./stocktake');
        b.run(root, { lang: language, write: true });
        const linked = b.referAll(root).filter(x => x.linked && x.linked.ok).length;
        for (const [topic, say] of Object.entries(input.bestand.picks || {})) { try { b.pick(root, topic, String(say), { lang: language }); } catch (e) { log('bestand: ' + e.message + '\n'); } }
        const r = b.tasks(root, Array.isArray(input.bestand.take) ? input.bestand.take.map(String) : [], { lang: language });
        b.run(root, { lang: language, write: true });
        log(`bestand: ${r.made.length} task(s), ${linked} doc(s) linked\n`);
        return { code: 0, output: '' };
      },
    });
  }
  // the mark that tells the next start "set up" (lib/setup-detect.js)
  if (ok) require('./setup-detect').markDone(root, { mode: input.mode === 'ki' ? 'ki' : 'manual' });

  // 6. Dashboard registration — optional, and a failure here must not fail the setup.
  if (ok && reg && dashboardUrl) {
    await step('register', {
      run: async log => {
        const payload = {
          id: projectName,
          name: projectName,
          displayName: reg.displayName?.trim() || projectName,
          description: projectDescription,
          repoRelativePath: reg.repoRelativePath?.trim() || projectName,
          azureDevOps: {
            organization: reg.azureDevOps?.organization?.trim() || '',
            project: reg.azureDevOps?.project?.trim() || '',
            repository: reg.azureDevOps?.repository?.trim() || projectName,
            pipelineIds: (reg.azureDevOps?.pipelineIds || '').split(',').map(x => x.trim()).filter(Boolean),
            tokenEnvVar: 'AZURE_DEVOPS_TOKEN',
          },
        };
        try {
          const res = await fetch(new URL('/api/project-registry', dashboardUrl).toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const body = await res.json().catch(() => ({}));
          // Already registered is the normal case on a re-run, not a failure.
          if (res.status === 409) { log('already registered — fine.\n'); return { code: 0, output: '' }; }
          if (!res.ok) return { code: 1, output: `dashboard ${res.status}: ${body.error || res.statusText}` };
          log(`registered: ${body.project?.id || projectName}\n`);
          return { code: 0, output: '' };
        } catch (e) {
          return { code: 1, output: `dashboard unreachable: ${e.message}` };
        }
      },
    });
  }

  // 7. Cross-check: did it actually land? Exit code 0 is a claim, not proof.
  const { verify } = require('../doctor.js');
  const checks = verify(root, t);
  emit('done', { ok, verify: checks, allLanded: checks.every(c => c.ok || c.level !== 'block') });
}

module.exports = {
  orchestrate, loadCatalogue, runScript, renderTemplate,
  setToken, tokenStatus, childEnv, TOKEN_VARS,
};
