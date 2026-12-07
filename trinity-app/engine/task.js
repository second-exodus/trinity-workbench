#!/usr/bin/env node
'use strict';

/**
 * Tasks and flows on the command line. The assistant creates and moves tasks only through
 * these commands, which keeps every id unique and every status change one commit.
 *
 *   task new "<title>" [--flow <flow>] [--kind <kind>] [--parent T-XXXX] [--iteration <sprint>] [--links T-AAAA,T-BBBB] [--no-commit] [--push]
 *        [--body "<text>" | --file <file.md> | --file -]   text below the heading (- reads stdin); with no title given,
 *                                                       the text's first "# heading" becomes the title
 *        --kind has to be one of the project's task types (otherwise it stops and names them); --label keeps an
 *        unknown one as a bare label; --set field=value (repeatable) fills fields of the type, checked like task set;
 *        --step <number|name> puts it into that step of its flow instead of the first one
 *   task move <id> <step> [--no-commit] [--push]     step as "4", "4-review", "Review" or "<flow>/<step>"
 *   task move <id> --to <repo>                        hand it to the board of another company repo (whole folder, same
 *                                                      step when there is one, number kept when free; removed here)
 *   task repos [--json] [--set <repo>=<folder>] [--unset <repo>]   the company's repos (place.yaml) and where they are
 *                                                      on this machine (lib/siblings.js, entry in ~/.trinity/repos.json)
 *   task delete <id> [--yes]                           not committed yet: removed right away; known to git: only with --yes
 *   task set <id> field=value [field=value …]         parent/iteration/links or any field of its kind; empty value removes it
 *   task rename <id> "<new title>"                     the title in the head (quoted where needed) and in the heading
 *   task kind <id> <kind> [field=value …]              switch to another task type (like task set … kind=…): its fields
 *                                                      and sections are added, nothing the task already has is lost
 *   task list [--json] [--flow <flow>] [--parent T-XXXX] [--iteration <sprint>]
 *   task tree [<id>]                                   tasks below tasks, with status and sprint
 *   task iterations [--json]                           releases and sprints (trinity-memory/project/iterations.json)
 *   task find <id>                                     path of the task's task.md
 *   task check                                         ids unique, parents/sprints/links exist, no loops (exit 1 otherwise);
 *                                                      an empty required field of its type only warns (exit stays 0)
 *   task flows [--json]                                flows with their steps and folders
 *   task flows --init [--review] [--sync] [--no-commit]   no flow yet: set up Kanban as the default flow (--review adds
 *                                                      the step „Prüfen“ before „Erledigt“); CLAUDE.md & co. only with --sync
 *   task flows --add-step "<name>" [--after "<step>"] [--flow <flow>]   one more step; the steps after it are
 *                                                      renumbered and their tasks move with them
 *   task fetch <source> | --due                        pull tasks from a source (Azure DevOps, SonarQube)
 *   task import <TASKBOARD.md> [--flow <flow>] [--map "Buckets=open,Log=skip"] [--apply] [--no-commit] [--push]
 *                                                      tasks from a board kept by hand in Markdown (tables below status
 *                                                      headings); preview first, never twice (lib/board-import.js), file untouched
 *   task import <tasks.json> [--flow <flow>] [--apply] [--no-commit] [--push]
 *                                                      a batch in one process and one commit: [{ key, title, body, kind, step,
 *                                                      parent ("@key" = another item), links, iteration, set: { field: value }, source }]
 *   task migrate [--flow <flow>] [--apply] [--sync] [--no-commit] [--push]   bring planned/doing/done and tasks outside
 *                                                      any flow into a flow (preview unless --apply); CLAUDE.md & co. only with --sync
 *   task sync                                          renew the flow section in CLAUDE.md and the other instruction files
 *   task commit [-m "…"] [--push]                      commit just the tasks, workflow.json, iterations.json and taskboard.md
 *   task summary [start|end]                           one line for the session hooks
 *   task phase <id> [done|next|back|<phase>]           Phasen: show, report the phase done (checked), or set one
 *                                                      (the older fertig, weiter, zurueck still work)
 *   task modus <id>                                    the job of the current Modus (typed into its waiting console)
 *
 * Every command is run as: node trinity.js task …
 */

const fs = require('node:fs');
const path = require('node:path');
const findProjectRoot = require('./lib/paths').findProjectRoot;
const flows = require('./lib/flows.js');

const ROOT = findProjectRoot(), [command, ...argv] = process.argv.slice(2);

// ─── arguments ──────────────────────────────────────────────────────────────────────────────

const OPTIONS_WITH_VALUE = new Set(['-m', '--add-step', '--after', '--flow', '--kind', '--parent', '--iteration', '--links', '--body', '--file', '--map', '--to', '--set', '--unset', '--step']);
const has = name => argv.includes(name);
const valueOf = name => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1]; };
/** All values of an option that may be given several times (--set a=1 --set b=2). */
const valuesOf = name => argv.reduce((acc, a, i) => (a === name && i + 1 < argv.length ? [...acc, argv[i + 1]] : acc), []);
const words = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && OPTIONS_WITH_VALUE.has(argv[i - 1])));
const commitOpts = () => ({ commit: !has('--no-commit'), push: has('--push') });

const translate = () => require('./lib/i18n').forProject(ROOT);
const hierarchy = () => require('./lib/hierarchy');
const kinds = () => require('./lib/kinds');

const usage = rest => fail('usage: node trinity.js task ' + rest);

function fail(message) {
  console.error('✗ ' + message);
  process.exit(1);
}

/** How the commit went, one line (nothing when nothing was committed). */
function reportCommit(r) {
  let line = null;
  if (r.error === 'staged') line = '  i nicht committet: im Git sind schon andere Änderungen vorgemerkt';
  else if (r.error === 'push') line = `  i committet, aber Push ging nicht (${r.detail}). Später selbst pushen.`;
  else if (r.committed) line = '  ✓ committet' + (r.pushed ? ' und gepusht' : '');
  else if (r.held) line = '  i nicht committet: diese Art Änderung committet Trinity hier nicht von selbst (Einstellungen › Git)';
  if (line) console.log(line);
}

const asyncCommand = fn => fn().catch(e => fail(e.message));

/** A path from the command line: relative to where it was typed (the launcher passes that on), else to the project. */
function typedPath(p) {
  const fromCaller = path.resolve(process.env.TRINITY_CALLER_CWD || process.cwd(), p);
  return fs.existsSync(fromCaller) ? fromCaller : path.resolve(ROOT, p);
}

/** "a=1", "b=" … → { a: '1', b: '' }; anything without a name before "=" stops with `bad(pair)`. */
function pairsToObject(pairs, bad) {
  const result = {};
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq < 1) fail(bad(pair));
    result[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return result;
}

/**
 * Title and body of a new task. --body is the text, --file names a file (relative to where the command was typed)
 * or "-" for stdin. A missing title is taken from the text's first "# heading"; a leading heading equal to the title
 * is dropped from the body, because createTask writes the heading itself.
 */
function titleAndBody(title, bodyText, bodyFile) {
  if (bodyText !== undefined && bodyFile !== undefined) fail('Entweder --body oder --file, nicht beides.');
  let text = bodyText === undefined ? '' : String(bodyText);
  if (bodyFile !== undefined) {
    try { text = fs.readFileSync(bodyFile === '-' ? 0 : typedPath(bodyFile), 'utf8'); } catch (e) { fail(`Text nicht lesbar (${bodyFile}): ${e.code || e.message}`); }
  }
  text = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const heading = text.match(/^\s*# (.+)\n?/);
  let name = String(title);
  if (!name.trim() && heading) name = heading[1].trim();
  if (heading && heading[1].trim() === name.trim()) text = text.slice(heading[0].length);
  return { title: name, body: text.replace(/^\n+/, '').replace(/\s+$/, '') };
}

// ─── commands ───────────────────────────────────────────────────────────────────────────────

function cmdNew() {
  const { title, body } = titleAndBody(words.join(' '), valueOf('--body'), valueOf('--file'));
  const kind = valueOf('--kind');
  // an unknown type silently became a bare label before, without its fields and sections
  if (kind && !kinds().lookupTaskType(ROOT, kind) && !has('--label')) {
    fail(`Eine Sorte „${kind}“ gibt es nicht. Vorhanden: ${kinds().loadAllTaskTypes(ROOT).map(k => k.id).join(', ')}. Als bloße Bezeichnung: --label`);
  }
  // --set: parent, iteration and links are hierarchy, everything else a field of the type (checked by createTask)
  const set = pairsToObject(valuesOf('--set'), p => `--set „${p}“: feld=wert`);
  const links = {};
  for (const field of ['parent', 'iteration', 'links']) {
    if (Object.prototype.hasOwnProperty.call(set, field)) { links[field] = set[field]; delete set[field]; }
    else if (valueOf('--' + field)) links[field] = valueOf('--' + field);
  }
  const created = flows.addNewTask(ROOT, {
    title,
    body,
    flow: valueOf('--flow'),
    kind: kind || '',
    ...links,
    set,
    at: valueOf('--step') || 'first',
    ...commitOpts(),
  });
  const below = created.fields.parent ? `  (unter ${created.fields.parent})` : '';
  console.log(`✓ ${created.id} „${created.title}“ → ${created.rel}${below}`);
  reportCommit(created);
}

function problemText(problem) {
  const H = hierarchy();
  if (H.FIELDS.includes(problem.field) || problem.code === 'kind-unknown') return H.message(ROOT, problem);
  const t = translate();
  if (problem.code === 'unknown') return t('pzai.t.nofield', { field: problem.field });
  return t('pzai.t.badvalue', { field: problem.field, type: t('ftype.' + problem.code), values: (problem.values || []).join(' | ') });
}

function cmdSet() {
  const [id, ...assignments] = words;
  if (!id || !assignments.length) usage('set <nummer> feld=wert [feld=wert …]');
  applyFields(id, assignments);
}

/** task kind <id> <kind> [field=value …] is task set <id> kind=<kind> [field=value …]. */
function cmdKind() {
  const [id, kind, ...rest] = words;
  if (!id || !kind || kind.includes('=')) usage('kind <nummer> <sorte> [feld=wert …]');
  applyFields(id, ['kind=' + kind, ...rest]);
}

function applyFields(id, assignments) {
  const given = pairsToObject(assignments, a => `„${a}“: feld=wert`);
  // every problem is shown before anything is written
  const problems = flows.planFields(ROOT, id, given).problems.map(problemText);
  if (problems.length) fail(problems.join('\n✗ '));
  const r = flows.setTaskFields(ROOT, id, given, commitOpts());
  if (r.changed) console.log(`✓ ${r.task.id}: ` + Object.entries(r.values).map(([k, v]) => `${k}=${v || '–'}`).join(', '));
  else console.log(`= ${r.task.id} unverändert`);
  reportCommit(r);
}

function cmdRename() {
  const [id, ...title] = words;
  if (!id || !title.length) usage('rename <nummer> "Neuer Titel"');
  const r = flows.renameTask(ROOT, id, title.join(' '), commitOpts());
  if (r.changed) console.log(`✓ ${r.id}: „${r.before}“ → „${r.title}“`);
  else console.log(`= ${r.id} heißt schon so`);
  reportCommit(r);
}

function cmdTree() {
  const H = hierarchy(), cfg = flows.loadWorkflowConfig(ROOT);
  const start = words[0] || '';
  const rows = H.tree(flows.scanAllTasks(ROOT, cfg), { rootId: start });
  if (!rows.length) {
    if (start) fail(`Keine Aufgabe ${start} gefunden.`);
    console.log('Keine Aufgaben.');
    return;
  }
  for (const { depth, task } of rows) {
    const mark = H.isDone(task, cfg) ? '✓' : '○';
    const kind = task.kind ? task.kind + ': ' : '';
    const sprint = task.fields.iteration ? `  [${task.fields.iteration}]` : '';
    console.log(`${'  '.repeat(depth)}${mark} ${task.id}  ${kind}${task.title}  · ${task.stepName || 'ohne Ablauf'}${sprint}`);
  }
}

function cmdIterations() {
  const H = hierarchy();
  const data = H.readIterations(ROOT);
  if (has('--json')) { console.log(JSON.stringify(data, null, 2)); return; }
  if (!data.releases.length) { console.log(`Noch keine Iterationen (${path.relative(ROOT, H.file(ROOT))}).`); return; }
  const running = H.current(ROOT, undefined, data);
  const perSprint = new Map();
  for (const t of flows.scanAllTasks(ROOT)) {
    const sprint = t.fields.iteration;
    if (sprint) perSprint.set(sprint, (perSprint.get(sprint) || 0) + 1);
  }
  for (const release of data.releases) {
    console.log(release.name || '(ohne Release)');
    for (const s of release.sprints) {
      const mark = running && running.id === s.id ? '●' : s.closed ? '✓' : '○';
      console.log(`  ${mark} ${s.id.padEnd(14)} ${s.name.padEnd(14)} ${s.start || '?'} – ${s.end || '?'}  ${perSprint.get(s.id) || 0} Aufgaben`);
    }
  }
}

/** task move <id> --to <repo>: the copy lands there first, then the task goes here; each side commits by itself. */
function moveToRepo(id) {
  if (!id) usage('move <nummer> --to <repo>');
  const r = require('./lib/task-repos').moveTo(ROOT, id, valueOf('--to'), commitOpts());
  console.log(`✓ ${r.id} → ${r.to}${r.step ? ` (${r.step})` : ''}: ${r.file}`);
  if (r.repointed.length) console.log(`  i ${r.repointed.join(', ')} ${r.repointed.length === 1 ? 'zeigt' : 'zeigen'} jetzt auf ${r.to}`);
  const there = r.there;
  if (there.committed) console.log(`  ✓ in ${r.repo} committet`);
  else if (there.error === 'staged') console.log(`  i in ${r.repo} nicht committet: dort sind schon andere Änderungen vorgemerkt`);
  else if (there.held) console.log(`  i in ${r.repo} nicht committet: diese Art Änderung committet Trinity dort nicht von selbst`);
  reportCommit(r.here);
}

function cmdMove() {
  const [id, step] = words;
  if (valueOf('--to')) { moveToRepo(id); return; }
  if (!id || !step) usage('move <nummer> <schritt>');
  const t = flows.moveTaskToStep(ROOT, id, step, commitOpts());
  const where = `${t.stepN}. ${t.stepName}`;
  if (t.moved) console.log(`✓ ${t.id} → ${t.flowName} › ${where}`);
  else console.log(`= ${t.id} steht schon in ${t.stepName}`);
  // a step that starts the kind's workflow (TYPE.md start-at): the AI that moved the task reads its job here
  if (t.auftrag) console.log(t.auftrag.text);
  reportCommit(t);
}

function cmdList() {
  const flow = valueOf('--flow');
  const parent = valueOf('--parent');
  const sprint = valueOf('--iteration');
  const shown = flows.scanAllTasks(ROOT).filter(t => (!flow || t.flow === flows.toTaskSlug(flow))
    && (!parent || String(t.fields.parent || '').toUpperCase() === parent.toUpperCase())
    && (!sprint || String(t.fields.iteration || '') === flows.toTaskSlug(sprint)));
  if (has('--json')) {
    console.log(JSON.stringify(shown.map(({ dir, file, ...rest }) => rest), null, 2));
    return;
  }
  if (!shown.length) { console.log('Keine Aufgaben.'); return; }
  for (const t of shown) {
    const where = t.flowName ? `${t.flowName} › ${t.stepName}` : 'ohne Ablauf';
    console.log(`${(t.id || '–').padEnd(7)} ${where.padEnd(32)} ${t.title}`);
  }
}

function cmdFind() {
  console.log(flows.lookupTaskById(ROOT, words[0]).rel);
}

function cmdCheck() {
  const all = flows.scanAllTasks(ROOT);
  const doubled = flows.findDuplicateTaskIds(all);
  doubled.forEach(d => console.error(`✗ ${d.id} gibt es mehrfach: ${d.where.join(', ')}`));
  // parent, sprint and links each exist, form no loop and are allowed for the kind (lib/hierarchy.js)
  const H = hierarchy();
  const broken = H.checkAll(ROOT, all);
  broken.forEach(p => console.error(`✗ ${p.task}: ${H.message(ROOT, p)}`));
  // an empty required field (fields: frage! …) is only a warning, with the command that fills it
  const missing = flows.missingRequired(ROOT, all);
  for (const m of missing.slice(0, 30)) {
    const ref = m.task.id || m.task.key;
    console.log(`! ${ref} (${m.kind}): Pflichtfeld leer: ${m.fields.join(', ')} → node trinity.js task set ${ref} ${m.fields.map(f => `${f}="…"`).join(' ')}`);
  }
  if (missing.length > 30) console.log(`! … und ${missing.length - 30} weitere`);
  if (doubled.length || broken.length) process.exit(1);
  console.log('✓ keine Nummer kommt doppelt vor');
  if (all.some(t => H.FIELDS.some(f => t.fields[f]))) console.log('✓ jede Verknüpfung passt (übergeordnet, Iteration, Verweise)');
  if (missing.length) console.log(`! ${missing.length} ${missing.length === 1 ? 'Aufgabe hat' : 'Aufgaben haben'} ein leeres Pflichtfeld (Warnung, kein Fehler)`);
}

function cmdMigrate() {
  const apply = has('--apply');
  const flow = valueOf('--flow');
  // as with task flows --init, the instruction files change only with --sync (--no-sync states the default)
  const sync = has('--sync') && !has('--no-sync');
  const plan = apply
    ? flows.migrateLegacyTasks(ROOT, { flow, ...commitOpts(), instructions: sync })
    : flows.previewTaskMigration(ROOT, { flow });
  if (!plan.moves.length) { console.log('= keine Aufgaben mehr in planned/ doing/ done/ oder ohne Ablauf'); return; }
  console.log(`${apply ? '✓' : 'Vorschau:'} ${plan.moves.length} Aufgaben → Ablauf „${plan.flow.name}“${plan.flow.create ? ' (wird angelegt)' : ''}`);
  for (const move of plan.moves) {
    const from = (move.loose ? 'ohne Ablauf' : move.bucket).padEnd(11), to = move.step.padEnd(12);
    console.log(`  ${move.id}  ${from} → ${to} ${move.title}`);
  }
  if (!apply) { console.log('\nÜbernehmen mit: node trinity.js task migrate --apply'); return; }
  reportCommit(plan);
  if (!sync && plan.flow.create) console.log(SYNC_HINT);
}

const SYNC_HINT = '  i CLAUDE.md & co. unverändert. Den Abschnitt „Aufgaben und Abläufe“ schreiben: node trinity.js task sync';

function cmdFetch() {
  // one source by name, or --due: every source whose time has come (for a scheduler or git hook)
  const sources = require('./lib/sources.js');
  const opts = { push: has('--push') };
  asyncCommand(async () => {
    let results;
    if (has('--due')) results = await sources.syncDueSources(ROOT, 'tick', opts);
    else results = [await sources.syncSource(ROOT, words[0] || usage('fetch <quelle> | --due'), opts)];
    if (!results.length) console.log('= nichts fällig');
    for (const r of results) {
      if (r.error) { console.log(`✗ ${r.source}: ${r.error}`); continue; }
      console.log(`✓ ${r.source}: ${r.created.length} neu, ${r.done.length} erledigt`);
      reportCommit(r);
    }
  });
}

/** --map "part of a heading=open|doing|done|skip, …" → { heading: status } */
function headingMap(text) {
  const map = {};
  for (const pair of String(text || '').split(',').map(x => x.trim()).filter(Boolean)) {
    const eq = pair.lastIndexOf('=');
    const status = eq > 0 ? pair.slice(eq + 1).trim() : '';
    if (!['open', 'doing', 'done', 'skip'].includes(status)) fail(`--map „${pair}“: Überschrift=open|doing|done|skip`);
    map[pair.slice(0, eq).trim()] = status;
  }
  return map;
}

/** A JSON batch: everything is checked first, then one commit (lib/board-import.js planJson/applyJson). */
function importJson(BI, file, apply) {
  const j = apply
    ? BI.applyJson(ROOT, typedPath(file), { flow: valueOf('--flow'), ...commitOpts() })
    : BI.planJson(ROOT, typedPath(file), { flow: valueOf('--flow') });
  const fresh = j.items.filter(it => !it.exists && !it.dup);
  const known = j.items.filter(it => it.exists).length;
  const flowNote = j.flow && j.flow.create ? ` · Ablauf „${j.flow.name}“ ${apply ? 'angelegt' : 'wird angelegt'}` : '';
  console.log(`${apply ? '✓' : 'Vorschau:'} ${j.file}: ${apply ? j.created.length + ' angelegt' : fresh.length + ' neu'} · schon da: ${known}${flowNote}`);
  if (apply) { if (j.created.length) reportCommit(j); return; }
  for (const it of j.items) {
    const state = it.problems.length ? '✗        ' : it.exists ? '= ' + it.exists.padEnd(7) : it.dup ? '× doppelt' : '+ neu    ';
    console.log(`  ${state} ${(it.step || 'ohne Ablauf').padEnd(12)} ${(it.kind || '').padEnd(12)} ${it.title}`);
    it.problems.forEach(p => console.log(`      ✗ ${p}`));
  }
  if (j.problems) { console.log(`\n✗ ${j.problems} Probleme — so legt --apply nichts an.`); process.exit(1); }
  if (fresh.length) console.log(`\nAnlegen mit: node trinity.js task import ${file} --apply`);
}

/** A Markdown board: tables below status headings, preview unless --apply. */
function importBoard(BI, file, apply) {
  const map = headingMap(valueOf('--map'));
  const r = apply
    ? BI.apply(ROOT, typedPath(file), { flow: valueOf('--flow'), map, ...commitOpts() })
    : BI.plan(ROOT, typedPath(file), { flow: valueOf('--flow'), map });
  const fresh = r.items.filter(it => !it.exists && !it.dup);
  const target = { open: 'erster Schritt', doing: 'zweiter Schritt', done: 'letzter Schritt' };
  const created = r.flow.create ? (apply && fresh.length ? ' (angelegt)' : ' (wird angelegt)') : '';
  console.log(`${apply ? '✓' : 'Vorschau:'} ${r.file} → Ablauf „${r.flow.name}“${created}`);
  for (const s of r.sections) {
    if (s.status !== 'skip') { console.log(`  ✓ ${s.heading} → ${target[s.status]}: ${s.rows}`); continue; }
    const why = s.noTitle ? 'keine Spalte Titel' : `${s.rows} Zeilen, kein Status erkannt (--map "${s.heading}=open")`;
    console.log(`  – ${s.heading || '(ohne Überschrift)'}: ${why}`);
  }
  const K = kinds();
  const strange = [...new Set(r.items.map(it => it.type).filter(x => x && !K.lookupTaskType(ROOT, x)))];
  if (strange.length) console.log(`  i Typ ${strange.join(', ')}: keine Sorte dieses Projekts, bleibt bloße Bezeichnung (Sorten: ${K.loadAllTaskTypes(ROOT).map(k => k.id).join(', ')})`);
  const dups = r.items.filter(it => it.dup).length;
  console.log(`${apply ? 'Neu angelegt' : 'Neu'}: ${apply ? r.created.length : fresh.length} · schon da: ${r.items.filter(it => it.exists).length}${dups ? ` · doppelt in der Datei: ${dups}` : ''}`);
  if (apply) { if (r.created.length) reportCommit(r); return; }
  for (const it of r.items) {
    const state = it.exists ? '= ' + it.exists.padEnd(7) : it.dup ? '× doppelt' : '+ neu    ';
    const title = it.title.length > 90 ? it.title.slice(0, 89) + '…' : it.title;
    console.log(`  ${state} ${it.step.padEnd(12)} ${(it.type || '').padEnd(6)} ${title}`);
  }
  if (!fresh.length) return;
  const flowArg = valueOf('--flow') ? ' --flow ' + valueOf('--flow') : '';
  const mapArg = valueOf('--map') ? ` --map "${valueOf('--map')}"` : '';
  console.log(`\nÜbernehmen mit: node trinity.js task import ${file} --apply${flowArg}${mapArg}`);
}

function cmdImport() {
  const file = words[0];
  if (!file) usage('import <TASKBOARD.md> [--flow <ablauf>] [--map "Überschrift=open|doing|done|skip"] [--apply]');
  const BI = require('./lib/board-import');
  if (/\.json$/i.test(file)) importJson(BI, file, has('--apply'));
  else importBoard(BI, file, has('--apply'));
}

function cmdRepos() {
  // the company's repos this project knows (place.yaml siblings/elsewhere, lib/siblings.js) and where they are here
  const S = require('./lib/siblings');
  const assign = valueOf('--set') || valueOf('--unset');
  if (assign) {
    const [name, ...rest] = String(assign).split('=');
    const dir = valueOf('--set') ? typedPath(rest.join('=')) : '';
    const r = S.setPath(name, dir, ROOT);
    if (!r.ok) {
      const reasons = {
        missing: `Ordner gibt es nicht: ${dir}`,
        self: 'Das ist dieses Projekt selbst.',
        other: `${dir} ist nicht das Repo ${name} (seine trinity-memory/place.yaml nennt ein anderes oder keins).`,
      };
      fail(reasons[r.error] || '--set <repo>=<ordner>');
    }
    console.log(`✓ ${name} → ${dir || '(kein Eintrag)'}  (${r.file}, nur auf diesem Rechner)`);
    return;
  }
  const repos = S.list(ROOT);
  if (has('--json')) { console.log(JSON.stringify(repos, null, 2)); return; }
  if (!repos.length) { console.log('Keine Nachbar-Repos bekannt (trinity-memory/place.yaml → siblings).'); return; }
  for (const x of repos) {
    const mark = x.workbench ? '●' : x.dir ? '◐' : '○';
    const where = x.dir ? (x.workbench ? 'Board da' : 'ohne Workbench') + (x.via === 'mapping' ? ', zugeordnet' : '') : 'nicht auf diesem Rechner';
    console.log(`${mark} ${x.name.padEnd(26)} ${where}  ${x.about}`);
  }
  console.log('\nZuordnen: node trinity.js task repos --set <repo>=<ordner>');
}

function cmdDelete() {
  // never committed: gone right away; known to git: only with --yes (git keeps it, the commit says how to restore)
  const [id] = words;
  if (!id) usage('delete <nummer> [--yes]');
  const archive = require('./lib/task-archive');
  let task = null;
  try { task = flows.lookupTaskById(ROOT, id); } catch { /* perhaps archived */ }
  const archived = task ? null : archive.list(ROOT).find(x => x.id === String(id).toUpperCase());
  if (!task && !archived) fail(`Keine Aufgabe ${id} gefunden (auch nicht im Archiv).`);
  let where;
  if (task) where = path.dirname(task.file) !== task.dir ? task.file : task.dir;
  else where = path.join(ROOT, path.dirname(archived.rel));
  let inGit = false;
  try {
    inGit = require('node:child_process').execFileSync('git', ['ls-files', '--', where], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== '';
  } catch { /* not a git repo */ }
  const label = task ? `${task.id} „${task.title}“` : `${archived.id} „${archived.title}“`;
  if (inGit && !has('--yes')) {
    console.log(`? ${label} ist in Git (${path.relative(ROOT, where).split(path.sep).join('/')}). Löschen mit: node trinity.js task delete ${id} --yes`);
    console.log('  Git behält den Verlauf; statt Löschen geht auch Archivieren (Aufgaben › Archiv).');
    process.exit(1);
  }
  const r = archive.remove(ROOT, id, { commit: inGit && !has('--no-commit') });
  if (!r.ok) fail(r.detail || r.error);
  console.log(`✓ ${label} gelöscht${inGit ? '' : ' (war nie committet)'}`);
  if (inGit) reportCommit(r);
}

function cmdCommit() {
  // after work with --no-commit (a batch, edits to task.md): the board's own files only, nothing else
  const r = flows.commitBoard(ROOT, { message: valueOf('-m') || '', push: has('--push') });
  if (!r.files.length) { console.log('= keine Änderungen an Aufgaben'); return; }
  if (r.error === 'staged') fail('Nicht committet: im Git sind schon andere Änderungen vorgemerkt (git diff --cached).');
  console.log(r.committed ? `✓ ${r.files.length} Dateien committet${r.pushed ? ' und gepusht' : ''}` : '= nichts committet');
  if (r.error === 'push') console.log(`  i Push ging nicht (${r.detail}). Später selbst pushen.`);
  if (r.held) reportCommit(r);
}

function cmdSync() {
  const written = flows.updateInstructionFiles(ROOT);
  if (!written.length) { console.log('= Anleitung für die KI ist aktuell'); return; }
  console.log('✓ Anleitung für die KI erneuert: ' + written.map(f => path.relative(ROOT, f)).join(', '));
}

function cmdSummary() {
  // runs inside session hooks: prints quietly, never fails
  try {
    // the AI reads this, so it is in the work language
    const s = flows.workflowOverview(ROOT), t = translate();
    const atEnd = words[0] === 'end';
    if (s.duplicates.length) console.log(t('sumai.dup', { ids: s.duplicates.map(d => d.id).join(', ') }));
    if (atEnd) {
      console.log(t('sumai.end', { list: s.parts.length ? s.parts.join(' · ') : t('sumai.none') }));
      return;
    }
    if (s.parts.length) console.log(t('sumai.start', { list: s.parts.join(' · ') }));
    // jobs started by moves in the workbench (lib/jobs.js) are handed over exactly once
    for (const job of require('./lib/jobs').take(ROOT)) console.log(job.text);
  } catch { /* a hook must never break the session */ }
}

function printJob(id) {
  const job = require('./lib/phases').job(ROOT, id);
  if (job) console.log('\n' + job);
}

function showPhases(id) {
  const st = require('./lib/phases').state(ROOT, id);
  st.phases.forEach((phase, i) => {
    const mark = i < st.at ? '✓' : i === st.at ? '●' : '○';
    const mode = phase.agent ? '  · Modus ' + phase.agent : '';
    const check = st.checks[phase.id];
    const open = check && check.state === 'offen' ? '  · offen: ' + check.text : '';
    console.log(`${mark} ${phase.title}${mode}${open}`);
  });
  if (st.at >= st.phases.length) console.log('✓ alle Phasen fertig');
  printJob(id);
}

function reportPhaseDone(id) {
  asyncCommand(async () => {
    // prefer the running workbench: it can type the next job into a waiting console
    const actions = require('./lib/trinity-actions');
    let r = await actions.post(actions.workbenchPort(ROOT), '/api/tasks/phase', { id, do: 'fertig', by: 'ki' }, { timeout: 200000 });
    if (!r || r.ok === undefined) r = await require('./lib/phases').done(ROOT, id, { by: 'ki' });
    const t = translate();
    switch (r.result) {
      case 'ungeprueft': console.log(r.selfCheck || t('phase.cli.unchecked')); break;
      case 'offen':
      case 'wartet': console.log(t('phase.cli.open', { phase: r.phase, fehlt: r.fehlt || '' }) + (r.result === 'wartet' ? ' ' + t('phase.cli.waits') : '')); break;
      case 'erfuellt': console.log(t('phase.cli.fulfilled', { id })); break;
      default: console.log(t('phase.cli.next', { phase: r.phase, by: r.by || '-' }));
    }
    if (r.job) console.log('\n' + r.job);
  });
}

// The AI is told done / next / back since 2026-11-27 (docs/sprache.md C2); the phases keep the German words until C3.
const PHASE_WORDS = { done: 'fertig', next: 'weiter', back: 'zurueck' };

function cmdPhase() {
  const [id, said] = words;
  const target = PHASE_WORDS[said] || said;
  if (!id) usage('phase <id> [done | next | back | <phase>]');
  if (!target) { showPhases(id); return; }
  const P = require('./lib/phases');
  if (kinds().taskTypeSlug(target) === P.DONE) { reportPhaseDone(id); return; }
  const r = P.setPhase(ROOT, id, target, { commit: !has('--no-commit'), by: 'ki' });
  if (!r.ok) fail(`Keine Phase „${said}“. Phasen: ${(r.phases || []).join(', ')}, done, next, back`);
  console.log(r.changed ? `✓ ${id} → Phase ${r.phase}` : `= ${id} ist schon in Phase ${r.phase}`);
  printJob(id);
}

function cmdModus() {
  const [id] = words;
  if (!id) usage('modus <nummer>');
  // typed into the task's waiting console when the workbench runs, printed otherwise
  asyncCommand(async () => {
    const actions = require('./lib/trinity-actions');
    const r = await actions.post(actions.workbenchPort(ROOT), '/api/tasks/mode', { id });
    if (!(r && r.ok)) { console.log(require('./lib/phases').job(ROOT, id)); return; }
    const sent = r.sent ? `✓ in Konsole ${r.console}` : '';
    const job = r.job ? (r.sent ? '\n' : '') + r.job : '';
    console.log(sent + job);
  });
}

/** task flows --init: the Kanban flow as default; CLAUDE.md & co. only when asked (a project may keep them by hand). */
function initFlows() {
  const r = flows.initFlows(ROOT, { ...commitOpts(), force: true, instructions: has('--sync'), review: has('--review') });
  if (r.created) {
    const first = r.config.flows[0];
    console.log(`✓ Ablauf „${first.name}“ eingerichtet (Standard): ${first.steps.map(x => x.name).join(' → ')}`);
    reportCommit(r);
    if (!has('--sync')) console.log(SYNC_HINT);
  } else {
    console.log(`= Abläufe sind schon eingerichtet: ${r.config.flows.map(f => f.name).join(', ')}`);
  }
  const outside = r.loose + r.legacy;
  if (!outside) return;
  const old = r.legacy ? ` (${r.legacy} im alten planned/ doing/ done/)` : '';
  console.log(`  i ${outside} Aufgaben stehen noch in keinem Ablauf${old}. Ansehen: node trinity.js task migrate · übernehmen: node trinity.js task migrate --apply`);
}

/** task flows --add-step: the name „Prüfen“ (or the work language's word for it) brings its what/when along. */
function addStep() {
  const name = valueOf('--add-step');
  const review = flows.reviewStep(ROOT);
  const isReview = [review.name, 'Prüfen', 'Review'].some(x => x.toLowerCase() === name.toLowerCase());
  const r = flows.addStep(ROOT, {
    flow: valueOf('--flow'), name, after: valueOf('--after'),
    ...(isReview ? { what: review.what, when: review.when } : {}),
    ...commitOpts(), instructions: has('--sync'),
  });
  const flow = r.config.flows.find(x => x.steps.some(s => s.name === name));
  const renamed = r.renamed.length ? `  (${r.renamed.length} Ordner umbenannt)` : '';
  console.log(`✓ ${flow.name}: ${flow.steps.map(x => x.name).join(' → ')}${renamed}`);
  reportCommit(r);
}

function cmdFlows() {
  if (has('--init')) { initFlows(); return; }
  if (valueOf('--add-step')) { addStep(); return; }
  const config = flows.loadWorkflowConfig(ROOT);
  if (has('--json')) { console.log(JSON.stringify(config, null, 2)); return; }
  if (!config.flows.length) {
    console.log('Noch keine Abläufe eingerichtet (trinity-memory/project/workflow.json). Den Kanban-Ablauf einrichten: node trinity.js task flows --init');
    return;
  }
  const fallback = flows.selectWorkflowFlow(config);
  for (const flow of config.flows) {
    const isDefault = fallback && fallback.id === flow.id ? ' (Standard)' : '';
    console.log(`${flow.on ? '●' : '○'} ${flow.name}${isDefault}  tasks/${flow.id}/`);
    for (const step of flow.steps) console.log(`    ${flows.stepFolderName(step).padEnd(22)} ${step.when}`);
  }
}

/** The usage text: the header comment of this file. */
function printUsage() {
  const source = fs.readFileSync(__filename, 'utf8').split('\n');
  const from = source.findIndex(l => l.startsWith('/**')) + 1;
  const to = source.findIndex((l, i) => i > from && l.startsWith(' */'));
  console.log(source.slice(from, to).map(l => l.replace(/^ \* ?/, '')).join('\n'));
}

const COMMANDS = {
  new: cmdNew, set: cmdSet, kind: cmdKind, rename: cmdRename, tree: cmdTree, iterations: cmdIterations,
  move: cmdMove, list: cmdList, find: cmdFind, check: cmdCheck, migrate: cmdMigrate, fetch: cmdFetch,
  import: cmdImport, repos: cmdRepos, delete: cmdDelete, commit: cmdCommit, sync: cmdSync,
  summary: cmdSummary, phase: cmdPhase, modus: cmdModus, flows: cmdFlows,
};

const run = Object.prototype.hasOwnProperty.call(COMMANDS, command) ? COMMANDS[command] : null;
if (!run) {
  printUsage();
  process.exit(command ? 2 : 0);
}
try {
  run();
} catch (e) {
  fail(e.message);
}
