'use strict';

const { forProject: textsFor } = require('./i18n');
const puzzles = require('./puzzles');
const actions = require('./trinity-actions');
const internal = require('./trinity-internal');
const { PROTOCOL } = require('./mcp-client');

/**
 * Trinity's own MCP server: the AI works with Trinity's puzzles (lib/puzzles.js) through a few
 * tools that are the same for every puzzle; which puzzle it means, it says each time
 * (`puzzle: "hooks"`). The tools never change, only their answers do — they are read new from
 * the project on every call, so a new template field is known at the next call.
 *
 *   node trinity.js mcp serve       (stdio, one JSON-RPC message per line)
 *
 * Reading: trinity_list, trinity_read, trinity_explain, trinity_check (readOnlyHint).
 * Writing: trinity_save, trinity_remove (destructiveHint) — through the UI's own save and remove,
 * normally uncommitted: it stays under the project's changes until a person commits or throws it away.
 * The seiten puzzle uses the page engine's automatic commits for Git pages.
 * Starting and showing: trinity_run (doctor, registry, hooks, mcp, source) and trinity_show (the
 * running workbench opens a place; puzzle call offers a running call with „Beitreten“), trinity_board (read, draw into, add to the drawing board) — lib/trinity-actions.js.
 * trinity_graph (read): Brain and Memory as points and lines, as the card „Graph“ in Übersicht shows them — lib/brain-graph.js;
 *   registry: the lists for the AI (REGISTRY.md) with their state, as PFC shows them, or one point's entry („Für die KI“) — lib/registry.js.
 * trinity_baseline (read, and do: make · map · no · later · undo · sync like the page): the Baseline – what the project has so the AI works well, as the card „Baseline“ shows it — lib/basis.js;
 *   do: stocktake · run · tasks · pick · way · find – the Bestandsaufnahme that fills it for a full project — lib/stocktake.js.
 * trinity_stats (read; do: verdict · act · dismiss · host write): Übersicht › Nutzung – what the AI used how often and what never, commands, files, sessions — lib/usage.js;
 *   part effect: the Befund, Kennzahlen, weeks and „Was auffällt“ — lib/effect.js; host: the start folder for the recording — lib/recording.js.
 * trinity_core (read, and switch a row or part on/off like Einstellungen › trinity-core): what Trinity brings into the project — lib/core.js.
 * trinity_git (A · Git sichtbar, lib/git-view.js): branch, what is not pushed, the held changes; commit held changes with a
 *   message; which kinds Trinity commits on its own. Never push: that stays a person's click in the workbench.
 * trinity_puzzle_rules (read, and set one rule like Einstellungen › Puzzle-Regeln): how puzzles look here, and which deviate — lib/puzzle-rules.js.
 * trinity_import (check reads, take writes): the project's own skills, agents and rule files into the brain after the check, like „Prüfen“ in the Bestandsaufnahme — lib/puzzle-import.js.
 * trinity_handover: trinity-internal › Personen › Team – list, give, accept (branch fetched, task put here), decline,
 * switch (to the accepted branch, as „Auf den Branch wechseln“) — lib/platform.js.
 * trinity_phase: Phasen of a task (lib/phases.js) – read where it stands, done (its Modus checks silently), next, back, set.
 * trinity_workroom: trinity-internal › Werkraum – the situation, sign in areas, clarify a Danger-Zone, a Server-Workspace — lib/platform-workroom.js.
 * trinity-internal, the rest of it (lib/trinity-internal.js, the same functions as the routes /api/platform/*):
 *   Every action of its pages, and which do does it: docs/internal-mcp.md.
 *   trinity_internal (read): projects, Entdecken (items, also retired; topics, item with versions, files, a picture,
 *     icon, cover, photo), Personen (trades), presence, Start (review, news, diff, first-steps), shareable,
 *     share-check, taken, plan, take-files, updates, access, board, chat, channels, direct chats, unread, calls,
 *     meetings, free/busy, busy-calendar, Reden (votes, problems, notifications, topic channels, tchat), Werkraum
 *     (werkraum, consoles, workspaces), Einstellungen (connection, check, sessions, privacy, my-data, pools; the
 *     admin's settings, pool-settings, admin-people, audit, backups, invites as numbers, privacy-sheet, usage).
 *   trinity_share: share (single, suite with Baseline marks, or a Setup-Vorlage: mode template; template-file builds
 *     one as a file, lib/setup-template.js), pictures and videos of an own item (add, remove, order; icon-push),
 *     suggest + take (Übernehmen, with the AI's plan per card), merge (one file of an update), decide (accept,
 *     decline with a reason), item-state, profile (also displayName, about, trades, gitAddresses), photo,
 *     profile-delete, cover, Zugang und Freigabe (access, member, remove, join, grant), connect, sign-out,
 *     session-end, pool; the admin's settings, privacy, meet-settings, trade, block, anonymize, pool-settings,
 *     backup — the server decides who may.
 *   trinity_team: board op (move, new), op-again, sync, say (channel, direct or topic chat), channel, dopen, read
 *     (Lesestand), react, vote, notifications, bell, test-mail, follow, status (here, busy, dnd, off), meeting /
 *     meeting-cancel / occurrence / respond (with a note, one of a series), call (start: project room, people or a
 *     meeting's call, the answer names trinity_show puzzle call; in a call: ring, decline, leave, react, lead), after +
 *     keep (after a call), workspace-stop.
 *   With the person (the answer error "human" names the place for trinity_show): secrets — invite code, joining with
 *   a code, signing in, a Team-Topf key, the calendar subscription link, the own busy calendar's address — and the
 *   push („Branch teilen“); joining a call with sound and picture is the browser's (trinity_show puzzle call offers
 *   it with „Beitreten“).
 * The built-in server's MCP.md releases all of them; the AI system asks before each writing call.
 * Design: entwicklung/design/trinity-mcp.html.
 */

const VERSIONS = [PROTOCOL, '2025-03-26', '2024-11-05'];
const MORE = ['trinity_internal', 'trinity_share', 'trinity_team'];
const VERSION = require('../../package.json').version;

/** The tools, their texts in the work language. */
function tools(root) {
  const t = textsFor(root);
  const puzzle = { type: 'string', enum: puzzles.ids(), description: t('pzai.arg.puzzle') };
  const tool = (name, props, required, writes = '') => ({
    // trinity_share also explains the Setup-Vorlage (lib/setup-template.js) in a text of its own; the three internal
    // tools the rest of the pages (docs/internal-mcp.md) in one more each
    name, description: t(`pzai.tool.${name.replace('trinity_', '')}`) + (name === 'trinity_share' ? ' ' + t('pzai.tool.share.vorlage') : '')
      + (name === 'trinity_internal' || name === 'trinity_share' ? ' ' + t(`pzai.tool.${name.replace('trinity_', '')}.github`) : '')
      // 1.48: the company at the top of the start and its cover
      + (name === 'trinity_internal' || name === 'trinity_share' ? ' ' + t(`pzai.tool.${name.replace('trinity_', '')}.company`) + ' ' + t(`pzai.tool.${name.replace('trinity_', '')}.design`) + ' ' + t(`pzai.tool.${name.replace('trinity_', '')}.knowledge`) : '')
      + (name === 'trinity_community' ? ' Social-Vibe: pulse, profiles with pinned puzzles and cover, projects, tags, groups, events, RSVP and calendar (ics). Library: filtered catalog, collections, compatibility confirmations, quick search and weekly mail. Destructive actions: group-delete deletes a group and its posts, member-remove removes a member, and collection-delete deletes a library collection.' : '')
      + (MORE.includes(name) ? ' ' + t(`pzai.tool.${name.replace('trinity_', '')}.more`) : ''),
    inputSchema: { type: 'object', properties: props, required, additionalProperties: false },
    // run may fetch a Quelle from outside the project
    annotations: writes ? { readOnlyHint: false, destructiveHint: writes === 'delete', openWorldHint: name === 'trinity_run' || name === 'trinity_tool' } : { readOnlyHint: true, openWorldHint: false },
  });
  const id = { type: 'string', description: t('pzai.arg.id') };
  const was = { type: 'string', description: t('pzai.arg.was') };
  const input = { type: 'object', description: t('pzai.arg.input') };
  return [
    tool('trinity_list', { puzzle, filter: { type: 'object', description: t('pzai.arg.filter') } }, []),
    tool('trinity_read', { puzzle, id }, ['puzzle', 'id']),
    tool('trinity_explain', { puzzle, template: { type: 'string', description: t('pzai.arg.template') } }, ['puzzle']),
    tool('trinity_check', { puzzle, id: was, input }, ['puzzle', 'input']),
    tool('trinity_save', { puzzle, id: was, input }, ['puzzle', 'input'], 'write'),
    tool('trinity_remove', { puzzle, id, how: { type: 'string', enum: ['entry', 'folder'], description: t('pzai.arg.how') } }, ['puzzle', 'id'], 'delete'),
    tool('trinity_run', { action: { type: 'string', enum: actions.ACTIONS, description: t('pzai.arg.action') }, id: { type: 'string', description: t('pzai.arg.source') } }, ['action'], 'write'),
    tool('trinity_show', { puzzle: { ...puzzle, enum: Object.keys(actions.TABS) }, id: { type: 'string', description: t('pzai.arg.show') } }, ['puzzle']),
    tool('trinity_stage', {
      title: { type: 'string', description: t('pzai.arg.stage.title') },
      items: { type: 'array', description: t('pzai.arg.stage.items'), items: { type: 'object' } },
      at: { type: 'integer', description: t('pzai.arg.stage.at') },
      close: { type: 'boolean', description: t('pzai.arg.stage.close') },
    }, []),
    tool('trinity_board', {
      do: { type: 'string', enum: ['read', 'draw', 'add', 'explain', 'close'], description: t('pzai.arg.board.do') + ' ' + t('pzai.arg.board.explain') },
      title: { type: 'string', description: t('pzai.arg.board.title') },
      shapes: { type: 'array', description: t('pzai.arg.board.shapes') + ' ' + t('pzai.arg.board.more'), items: { type: 'object' } },
      relations: { type: 'array', description: t('pzai.arg.board.relations'), items: { type: 'object' } },
      steps: { type: 'array', description: t('pzai.arg.board.steps'), items: { type: 'object' } },
    }, ['do'], 'write'),
    tool('trinity_point', {
      steps: { type: 'array', description: t('pzai.arg.point.steps'), items: { type: 'object' } },
      list: { type: 'boolean', description: t('pzai.arg.point.list') },
      close: { type: 'boolean', description: t('pzai.arg.point.close') },
    }, []),
    tool('trinity_focus', {
      do: { type: 'string', enum: ['state', 'start', 'pause', 'resume', 'skip', 'reset', 'stop', 'more', 'board', 'note', 'unnote', 'window', 'close-window'], description: t('pzai.arg.fokus.do') },
      profile: { type: 'string', description: t('pzai.arg.fokus.profile') },
      minutes: { type: 'integer', description: t('pzai.arg.fokus.minutes') },
      task: { type: 'string', description: t('pzai.arg.fokus.task') },
      title: { type: 'string', description: t('pzai.arg.fokus.title') },
      round: { type: 'integer', description: t('pzai.arg.fokus.round') },
    }, ['do'], 'write'),
    tool('trinity_tool', {
      do: { type: 'string', enum: ['list', 'open', 'close', 'start', 'stop', 'type', 'run', 'read', 'files', 'readfile', 'writefile', 'launch', 'status', 'new', 'group', 'send', 'link', 'unlink', 'continue', 'workflows', 'workflow', 'agent-teams', 'agent-team', 'handoff', 'message', 'inbox', 'team', 'delegate'], description: t('pzai.arg.tool.do') + ' ' + t('pzai.arg.tool.do.board') + ' ' + t('pzai.arg.tool.do.link') + ' ' + t('pzai.arg.tool.do.continue') + ' ' + t('pzai.arg.tool.do.workflow') + ' ' + t('pzai.arg.tool.do.talk') + ' ' + t('pzai.arg.tool.do.delegate') },
      to: { type: 'string', description: t('pzai.arg.tool.to') },
      agent: { type: 'string', description: t('pzai.arg.tool.agent') },
      console: { type: 'string', description: t('pzai.arg.tool.console') },
      workflow: { type: 'string', description: t('pzai.arg.tool.workflow') },
      on: { type: 'boolean', description: t('pzai.arg.tool.on') },
      pick: { type: 'object', description: t('pzai.arg.tool.pick') },
      force: { type: 'boolean', description: t('pzai.arg.tool.force') },
      id: { type: 'string', description: t('pzai.arg.tool.id') },
      branch: { type: 'string', description: t('pzai.arg.tool.branch') },
      board: { type: 'string', description: t('pzai.arg.tool.board') },
      link: { type: 'object', description: t('pzai.arg.tool.link') },
      task: { type: 'string', description: t('pzai.arg.tool.task') },
      group: { type: 'string', description: t('pzai.arg.tool.group') },
      pool: { type: 'string', description: t('pzai.arg.tool.pool') },
      new: { type: 'boolean', description: t('pzai.arg.tool.new') },
      text: { type: 'string', description: t('pzai.arg.tool.text') },
      path: { type: 'string', description: t('pzai.arg.tool.path') },
      mtime: { type: 'number', description: t('pzai.arg.tool.mtime') },
      create: { type: 'boolean', description: t('pzai.arg.tool.create') },
      wait: { type: 'integer', description: t('pzai.arg.tool.wait') },
      lines: { type: 'integer', description: t('pzai.arg.tool.lines') },
    }, ['do'], 'write'),
    tool('trinity_roam', {
      do: { type: 'string', enum: ['info', 'open', 'move', 'say', 'close'], description: t('pzai.arg.frei.do') },
      x: { type: 'integer', description: t('pzai.arg.frei.xy') }, y: { type: 'integer', description: t('pzai.arg.frei.xy') },
      w: { type: 'integer', description: t('pzai.arg.frei.wh') }, h: { type: 'integer', description: t('pzai.arg.frei.wh') },
      text: { type: 'string', description: t('pzai.arg.frei.text') },
    }, ['do'], 'write'),
    tool('trinity_keys', {
      do: { type: 'string', enum: ['list', 'set', 'get'], description: t('pzai.arg.keys.do') },
      name: { type: 'string', description: t('pzai.arg.keys.name') },
      value: { type: 'string', description: t('pzai.arg.keys.value') },
    }, ['do'], 'write'),
    // Mit Trinity einrichten (lib/server-assist.js): „Server einrichten“ for an admin of trinity-internal — read, the
    // skill and the rules, fill the open slide (never saves), check; no field takes a secret
    tool('trinity_server', {
      do: { type: 'string', enum: ['steps', 'guide', 'prefill', 'backup_check', 'mail_test', 'settings', 'errors'], description: t('pzai.arg.server.do') },
      step: { type: 'string', enum: ['mail', 'backup'], description: t('pzai.arg.server.step') },
      fields: { type: 'object', description: t('pzai.arg.server.fields') },
      to: { type: 'string', description: t('pzai.arg.server.to') },
      settings: { type: 'object', description: t('pzai.arg.server.settings') },
      hours: { type: 'integer', minimum: 1, maximum: 336 },
    }, ['do'], 'write'),
    // Einstellungen › Start (lib/autostart.js): the same switch the page has, for this person on this machine
    tool('trinity_start', {
      do: { type: 'string', enum: ['get', 'set'], description: t('pzai.arg.start.do') },
      mode: { type: 'string', enum: ['off', 'this', 'sub'], description: t('pzai.arg.start.mode') },
      path: { type: 'string', description: t('pzai.arg.start.path') },
      depth: { type: 'integer', minimum: 1, maximum: 6 },
      exclude: { type: 'array', items: { type: 'string' } },
      stopAfterMin: { type: 'integer', minimum: 0, maximum: 1440 },
      dropIn: { type: 'boolean' },
    }, ['do'], 'write'),
    // Übersicht › Graph (lib/brain-graph.js): the points and lines the person sees, whole or around one point
    tool('trinity_graph', {
      id: { type: 'string', description: t('pzai.arg.graph.id') },
      depth: { type: 'integer', minimum: 1, maximum: 4, description: t('pzai.arg.graph.depth') },
      registry: { type: 'boolean', description: t('pzai.arg.graph.registry') },
    }, []),
    // Übersicht › Baseline (lib/basis.js): what the project has for the AI, what is thin, elsewhere or missing
    tool('trinity_baseline', {
      id: { type: 'string', description: t('pzai.arg.baseline.id') },
      gaps: { type: 'boolean', description: t('pzai.arg.baseline.gaps') },
      do: { type: 'string', enum: ['read', ...require('./basis').ACTS, ...BESTAND_DO], description: t('pzai.arg.baseline.do') },
      path: { type: 'string', description: t('pzai.arg.baseline.path') },
      edit: { type: 'object', description: t('pzai.arg.baseline.edit'), properties: { name: { type: 'string' }, why: { type: 'string' }, level: { type: 'string', enum: ['must', 'should', 'may'] }, check: { type: 'array', items: { type: 'string' } }, ai: { type: 'boolean' } } },
      ids: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.baseline.ids') },
      topic: { type: 'string', description: t('pzai.arg.baseline.topic') },
      say: { type: 'string', description: t('pzai.arg.baseline.say') },
      way: { type: 'string', enum: ['refer', 'transfer', 'leave', ''], description: t('pzai.arg.baseline.way') },
      finding: { type: 'object', description: t('pzai.arg.baseline.finding'), properties: { group: { type: 'string', enum: ['diff', 'docs', 'rules', 'foreign', 'readable', 'info'] }, title: { type: 'string' }, job: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } }, who: { type: 'string', enum: ['now', 'ai', 'review', 'you'] }, size: { type: 'string', enum: ['S', 'M', 'L'] } } },
    }, [], 'write'),
    // Übersicht › Nutzung (lib/usage.js): the same lists the page shows, whole, one part or one item
    tool('trinity_stats', {
      id: { type: 'string', description: t('pzai.arg.stats.id') },
      days: { type: 'integer', minimum: 0, maximum: 3650, description: t('pzai.arg.stats.days') },
      part: { type: 'string', enum: ['arts', 'commands', 'files', 'sessions', 'effect'], description: t('pzai.arg.stats.part') },
      do: { type: 'string', enum: ['read', 'verdict', 'act', 'dismiss', 'host'], description: t('pzai.arg.stats.do') },
      file: { type: 'string', description: t('pzai.arg.stats.file') },
      value: { type: 'string', enum: ['fits', 'misfit', ''], description: t('pzai.arg.stats.wert') },
      sentence: { type: 'string', maxLength: 300 },
      insight: { type: 'string', description: t('pzai.arg.stats.insight') },
      dir: { type: 'string', enum: ['..', '../..'], description: t('pzai.arg.stats.dir') },
    }, [], 'write'),
    // Einstellungen › trinity-core (lib/core.js): what Trinity brings, every row on or off
    tool('trinity_core', {
      do: { type: 'string', enum: ['list', 'on', 'off'], description: t('pzai.arg.kern.do') },
      row: { type: 'string', description: t('pzai.arg.kern.row') },
    }, [], 'write'),
    // A · Git sichtbar (lib/git-view.js): status, commit the held changes, the switches „Von selbst committen“ — no push
    tool('trinity_git', {
      do: { type: 'string', enum: ['status', 'commit', 'auto'], description: t('pzai.arg.git.do') },
      ids: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.git.ids') },
      message: { type: 'string', description: t('pzai.arg.git.message') },
      kind: { type: 'string', enum: ['switches', 'remove', 'board', 'sources', 'assets'], description: t('pzai.arg.git.kind') },
      on: { type: 'boolean' },
    }, [], 'write'),
    // Einstellungen › Puzzle-Regeln (lib/puzzle-rules.js): how skills, agents, rule sets … look in this project
    tool('trinity_puzzle_rules', {
      do: { type: 'string', enum: ['read', 'set'], description: t('pzai.arg.pr.do') },
      id: { type: 'string', description: t('pzai.arg.pr.id') },
      value: { type: 'string', description: t('pzai.arg.pr.value') },
    }, [], 'write'),
    // Bestandsaufnahme › Prüfen (lib/puzzle-import.js): the check, and a skill, agent or rule file into the brain
    tool('trinity_import', {
      do: { type: 'string', enum: ['check', 'take'], description: t('pzai.arg.im.do') },
      names: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.im.names') },
      name: { type: 'string', description: t('pzai.arg.im.name') },
    }, [], 'write'),
    // trinity-internal › Personen › Team (lib/platform.js, platform-handover.js): the same hand-overs the person sees
    tool('trinity_handover', {
      do: { type: 'string', enum: ['list', 'give', 'accept', 'decline', 'switch'], description: t('pzai.arg.handover.do') + ' ' + t('pzai.arg.handover.switch') },
      id: { type: 'string', description: t('pzai.arg.handover.id') },
      to: { type: 'string', description: t('pzai.arg.handover.to') },
      task: { type: 'string', description: t('pzai.arg.handover.task') },
      branch: { type: 'string', description: t('pzai.arg.handover.branch') },
      note: { type: 'string', maxLength: 2000 },
    }, ['do'], 'write'),
    // trinity-internal (lib/trinity-internal.js): what the person sees there (only reads) …
    tool('trinity_internal', {
      do: { type: 'string', enum: internal.READ, description: t('pzai.arg.internal.do') },
      id: { type: 'string', description: t('pzai.arg.internal.id') },
      q: { type: 'string', description: t('pzai.arg.internal.q') },
      kind: { type: 'string', description: t('pzai.arg.internal.kind') },
      item: { type: 'string', description: t('pzai.arg.internal.item') },
      topic: { type: 'string', description: t('pzai.arg.internal.topic') },
      sort: { type: 'string', enum: ['taken', 'new'] },
      project: { type: 'string', description: t('pzai.arg.internal.project') },
      scope: { type: 'string', description: t('pzai.arg.internal.scope') },
      version: { type: 'integer', minimum: 1, description: t('pzai.arg.internal.media') },
      file: { type: 'string', description: t('pzai.arg.internal.media') },
      before: { type: 'string', description: t('pzai.arg.internal.before') },
      channel: { type: 'string', description: t('pzai.arg.team.channel') },
      dm: { type: 'string', description: t('pzai.arg.team.dm') },
      from: { type: 'string', description: t('pzai.arg.internal.fromto') },
      to: { type: 'string', description: t('pzai.arg.internal.fromto') },
      people: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.internal.people') },
      retired: { type: 'boolean', description: t('pzai.arg.internal.retired') },
      items: { type: 'array', items: { type: 'object' }, description: t('pzai.arg.share.items') },
      url: { type: 'string', description: t('pzai.arg.internal.url') },
      limit: { type: 'integer', minimum: 1, maximum: 500, description: t('pzai.arg.internal.limit') },
    }, ['do']),
    // … sharing, taking over, reviewing, the own profile, Zugang und Freigabe …
    tool('trinity_share', {
      do: { type: 'string', enum: internal.SHARE, description: t('pzai.arg.share.do') },
      id: { type: 'string', description: t('pzai.arg.share.id') },
      mode: { type: 'string', enum: ['single', 'suite', 'template'], description: t('pzai.arg.share.mode') },
      answers: { type: 'array', items: { type: 'string', enum: require('./setup-template').ANSWERS }, description: t('pzai.arg.share.answers') },
      items: { type: 'array', items: { type: 'object' }, description: t('pzai.arg.share.items') },
      topic: { type: 'string', description: t('pzai.arg.share.topic') },
      title: { type: 'string', description: t('pzai.arg.share.title') },
      description: { type: 'string' },
      baseline: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.share.baseline') },
      kind: { type: 'string', description: t('pzai.arg.share.media') },
      name: { type: 'string', description: t('pzai.arg.share.media') },
      files: { type: 'array', items: { type: 'object' }, description: t('pzai.arg.share.files') },
      file: { type: 'string', description: t('pzai.arg.share.media') },
      order: { type: 'array', items: { type: 'object' }, description: t('pzai.arg.share.order') },
      parts: { type: 'object', description: t('pzai.arg.share.parts') },
      connection: { type: 'string', description: t('pzai.arg.share.connection') },
      accept: { type: 'boolean', description: t('pzai.arg.share.decide') },
      note: { type: 'string', maxLength: 2000, description: t('pzai.arg.share.decide') },
      visible: { type: 'boolean', description: t('pzai.arg.share.profile') },
      bio: { type: 'string', maxLength: 160, description: t('pzai.arg.share.profile') },
      visibility: { type: 'string', enum: ['company', 'groups', 'team'], description: t('pzai.arg.share.access') },
      groups: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.share.access') },
      join: { type: 'string', enum: ['open', 'request', 'invite'], description: t('pzai.arg.share.access') },
      person: { type: 'string', description: t('pzai.arg.share.member') },
      role: { type: 'string', enum: ['operator', 'redpill', 'bluepill'], description: t('pzai.arg.share.member') },
      item: { type: 'string', description: t('pzai.arg.share.grant') },
      grant: { type: 'string', enum: ['company', 'groups', 'team'], description: t('pzai.arg.share.grant') },
      release: { type: 'string', enum: ['now', 'operator', 'team'], description: t('pzai.arg.share.release') },
      fourEyes: { type: 'boolean', description: t('pzai.arg.share.fourEyes') },
      stewards: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.share.stewards') },
      review: { type: 'boolean', description: t('pzai.arg.share.review') },
      displayName: { type: 'string', maxLength: 60, description: t('pzai.arg.share.profilemore') },
      about: { type: 'string', maxLength: 2000, description: t('pzai.arg.share.profilemore') },
      trades: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.share.profilemore') },
      gitAddresses: { type: 'array', items: { type: 'string' }, maxItems: 10, description: t('pzai.arg.share.profilemore') },
      remove: { type: 'boolean', description: t('pzai.arg.share.remove') },
      state: { type: 'string', enum: ['active', 'deprecated', 'withdrawn'], description: t('pzai.arg.share.state') },
      successor: { type: 'string', description: t('pzai.arg.share.state') },
      key: { type: 'string', description: t('pzai.arg.share.merge') },
      rel: { type: 'string', description: t('pzai.arg.share.merge') },
      url: { type: 'string', description: t('pzai.arg.internal.url') },
      everywhere: { type: 'boolean', description: t('pzai.arg.share.everywhere') },
      pool: { type: 'string', description: t('pzai.arg.share.pool') },
      settings: { type: 'object', description: t('pzai.arg.share.settings') },
      members: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.share.members') },
      blocked: { type: 'boolean', description: t('pzai.arg.share.block') },
      roles: { type: 'object', description: t('pzai.arg.share.roles') },
      to: { type: 'array', items: { type: 'object' }, maxItems: 20, description: t('pzai.arg.share.to') },
      text: { type: 'string', maxLength: 4000, description: t('pzai.arg.share.to') },
      upload: { type: 'boolean', description: t('pzai.arg.share.upload') },
      message: { type: 'integer', minimum: 0, description: t('pzai.arg.share.message') },
      people: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.share.give') },
      fileShare: { type: 'string', enum: ['me', 'team', 'company'], description: t('pzai.arg.share.fileshare') },
    }, ['do'], 'write'),
    // … and working together in a project
    tool('trinity_team', {
      do: { type: 'string', enum: internal.TEAM, description: t('pzai.arg.team.do') },
      id: { type: 'string', description: t('pzai.arg.team.id') },
      op: { type: 'string', enum: ['move', 'new'], description: t('pzai.arg.team.op') },
      task: { type: 'string', description: t('pzai.arg.team.op') },
      step: { type: 'string', description: t('pzai.arg.team.op') },
      title: { type: 'string', description: t('pzai.arg.team.op') },
      kind: { type: 'string', description: t('pzai.arg.team.op') },
      flow: { type: 'string', description: t('pzai.arg.team.op') },
      text: { type: 'string', maxLength: 4000, description: t('pzai.arg.team.text') },
      channel: { type: 'string', description: t('pzai.arg.team.channel') },
      dm: { type: 'string', description: t('pzai.arg.team.dm') },
      item: { type: 'string', description: t('pzai.arg.team.item') },
      name: { type: 'string', description: t('pzai.arg.team.channelnew') },
      about: { type: 'string', description: t('pzai.arg.team.channelnew') },
      people: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.team.people') },
      at: { type: 'string', description: t('pzai.arg.team.at') },
      status: { type: 'string', enum: ['here', 'busy', 'dnd', 'off'], description: t('pzai.arg.team.status') },
      meeting: { type: 'object', description: t('pzai.arg.team.meeting') },
      occurrence: { type: 'string', description: t('pzai.arg.team.occurrence') },
      cancel: { type: 'boolean', description: t('pzai.arg.team.occurrence') },
      start: { type: 'string', description: t('pzai.arg.team.occurrence') },
      end: { type: 'string', description: t('pzai.arg.team.occurrence') },
      response: { type: 'string', enum: ['accepted', 'tentative', 'declined'], description: t('pzai.arg.team.response') },
      call: { type: 'string', description: t('pzai.arg.team.call') },
      connection: { type: 'string', description: t('pzai.arg.share.connection') },
      points: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.team.keep') },
      tasks: { type: 'array', items: { type: 'object' }, description: t('pzai.arg.team.keep') },
      attach: { type: 'boolean', description: t('pzai.arg.team.keep') },
      opId: { type: 'string', description: t('pzai.arg.team.again') },
      how: { type: 'string', enum: ['retry', 'discard'], description: t('pzai.arg.team.again') },
      topic: { type: 'string', description: t('pzai.arg.team.topic') },
      message: { type: 'string', description: t('pzai.arg.team.react') },
      emoji: { type: 'string', enum: require('./platform-talk').EMOJI, description: t('pzai.arg.team.react') },
      vote: { type: 'string', enum: ['helps', 'problems', ''], description: t('pzai.arg.team.vote') },
      settings: { type: 'object', description: t('pzai.arg.team.notify') },
      conv: { type: 'string', description: t('pzai.arg.team.bell') },
      on: { type: 'boolean', description: t('pzai.arg.team.bell') },
      to: { type: 'string', description: t('pzai.arg.team.mail') },
      action: { type: 'string', enum: internal.CALL, description: t('pzai.arg.team.callact') },
      sign: { type: 'string', description: t('pzai.arg.team.callact') },
      lead: { type: 'string', enum: ['mute', 'mute-all', 'camera', 'hand-down', 'remove', 'lead', 'lobby', 'admit', 'deny'], description: t('pzai.arg.team.callact') },
      person: { type: 'string', description: t('pzai.arg.team.callact') },
      ws: { type: 'string', description: t('pzai.arg.team.ws') },
    }, ['do'], 'write'),
    // trinity-internal › Werkraum (lib/platform-workroom.js): several people and agents in one repo — areas, Danger-Zones
    tool('trinity_workroom', {
      do: { type: 'string', enum: ['state', 'join', 'release', 'leave', 'resolve', 'follow', 'collaborate', 'versions', 'version', 'start', 'close', 'workspace', 'say'], description: t('pzai.arg.werkraum.do') },
      agent: { type: 'string', description: t('pzai.arg.werkraum.agent') },
      request: { type: 'string', description: t('pzai.arg.werkraum.request') },
      path: { type: 'string', description: t('pzai.arg.werkraum.path') },
      hunk: { type: 'integer', minimum: 0, description: t('pzai.arg.werkraum.hunk') },
      keep: { type: 'string', enum: ['mine', 'theirs'], description: t('pzai.arg.werkraum.keep') },
      areas: { type: 'array', items: { type: 'string' }, description: t('pzai.arg.werkraum.areas') },
      zone: { type: 'string', description: t('pzai.arg.werkraum.zone') },
      text: { type: 'string', maxLength: 4000, description: t('pzai.arg.werkraum.text') },
      parts: { type: 'array', items: { type: 'object' }, description: t('pzai.arg.werkraum.parts') },
      accept: { type: 'boolean', description: t('pzai.arg.werkraum.accept') },
      reject: { type: 'boolean' },
      name: { type: 'string', description: t('pzai.arg.werkraum.name') },
      plan: { type: 'string', maxLength: 500, description: t('pzai.arg.werkraum.plan') },
      dangerZone: { type: 'string', enum: ['hart', 'weich'] }, area: { type: 'string', enum: ['datei', 'symbol'] }, where: { type: 'string', enum: ['beide', 'lokal', 'server'] },
      tool: { type: 'string', enum: ['claude', 'copilot', 'shell'], description: t('pzai.arg.werkraum.tool') },
      task: { type: 'string' }, prompt: { type: 'string', maxLength: 4000 },
    }, ['do'], 'write'),
    // Phasen (lib/phases.js): the sections of a task type, its Modus agents and their silent check
    tool('trinity_phase', {
      do: { type: 'string', enum: ['read', 'done', 'next', 'back', 'set'], description: t('pzai.arg.phase.do') },
      task: { type: 'string', description: t('pzai.arg.phase.aufgabe') },
      phase: { type: 'string', description: t('pzai.arg.phase.phase') },
    }, ['do', 'task'], 'write'),
    // trinity-community (lib/community.js, S4a + S4b): everything the community view, the share and take dialogs and
    // the updates in the workbench do; signing in needs the person's code, pushing stays the person's step
    tool('trinity_community', {
      do: { type: 'string', enum: require('./community').DOS, description: t('pzai.arg.community.do') + ' Media: avatar, group-avatar, group-cover, project-cover, collection-picture and community-cover (Betreuung only) (file, optional crop, or -remove); about: name, cover and numbers of the community; gallery, gallery-image/video/set/remove, media-subtitles/-remove, care-media/-approve/-remove. Social-Vibe: pulse-versions/seen/active/trend; suggestions; activity (handle, before), pin (items, up to 3 own IDs), cover (image file), cover-remove, project (handle, repo); tag-show/items/people/groups/update; groups, group/create/update/delete, join, leave, members, care/care-remove/member-remove, group-feed/post, pin-post/unpin-post, collection, events, rsvp/unrsvp, ics (id, calendar text in data). Group actions use slug; care and member-remove also handle; posts/events use id. DESTRUCTIVE: group-delete deletes the group and its posts; member-remove removes a member. person includes pinned, cover, hosts, groups, activity, alsoFollowed.' },
      url: { type: 'string' },
      name: { type: 'string' },
      kind: { type: 'string', description: require('./community').KINDS.join(', ') + '; group-post: post | question | event. Library: comma-separated puzzle kinds.' },
      id: { type: 'string' },
      q: { type: 'string', description: 'Search terms. Quick search (do=search) needs at least two characters.' }, tag: { type: 'string' }, by: { type: 'string' },
      description: { type: 'string', maxLength: 300 },
      tags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
      license: { type: 'string', description: t('pzai.arg.community.license') },
      replace: { type: 'boolean' },
      title: { type: 'string', maxLength: 200, description: 'Gallery caption for a new image or video.' },
      mediaRef: { type: 'string', description: 'Uploaded gallery media ref to remove.' },
      crop: { type: 'string', description: 'Picture crop x,y,w,h as fractions of the original image.' },
      sound: { type: 'boolean', description: 'Keep the audio track when uploading a video.' },
      upload: { type: 'string', description: 'Upload ID returned after an interrupted gallery-video. Retry with the same file.' },
      order: { type: 'array', items: { type: 'string' }, description: 'Gallery media refs in display order.' },
      titles: { type: 'object', additionalProperties: { type: 'string', maxLength: 200 } },
      result: { type: ['string', 'null'], description: 'Gallery result ref, or null to clear it.' },
      slug: { type: 'string', description: 'Group or library collection slug, including for link share=group or share=collection.' },
      tab: { type: 'string', description: 'people: all|following|new|taken; tags: trend|all|following; groups: all|mine|events.' },
      sort: { type: 'string', enum: ['best', 'new', 'popular', 'updated', 'taken'], description: 'tag-items: best|new. Library: popular|new|updated|taken.' },
      range: { type: 'string', enum: ['week', 'month', 'all', 'next', 'past'], description: 'tag-items: week|month|all; events: next|past.' },
      items: {
        type: 'array',
        description: 'pin: up to three own puzzle IDs. collection-create/update: up to 50 entries in display order. Updating replaces the list. An empty array clears it.',
        anyOf: [
          { items: { type: 'string' }, maxItems: 3 },
          { items: { type: 'object', properties: { item: { type: 'string' }, why: { type: 'string', maxLength: 300 } }, required: ['item'], additionalProperties: false }, maxItems: 50 },
        ],
      },
      runsWith: { type: 'string', description: 'Library filter: comma-separated tool names (claude, copilot, codex, gemini, cursor, other).' },
      media: { type: 'string', enum: ['video', 'any'], description: 'Library filter: only puzzles with a video (video) or with a picture or video (any).' },
      for: { type: 'string', description: 'Library filter: comma-separated audiences (dev, test, devops, docs, beginner).' },
      updated: { type: 'string', enum: ['week', 'month', 'year'], description: 'Library filter: last update window.' },
      category: { type: 'string', description: 'Library category ID, ID/subcategory, or none.' },
      group: { type: 'string', description: 'Group slug for collections and collection-create. Omit on create for a Trinity collection.' },
      owner: { type: 'string', enum: ['trinity'], description: 'Filter collections to those owned by Trinity.' },
      tool: { type: 'string', enum: ['claude', 'copilot', 'codex', 'gemini', 'cursor', 'other'], description: 'Tool for runs-confirm or runs-remove on a taken puzzle (id).' },
      token: { type: 'string', description: 'Signed token from the weekly confirmation email for weekly-confirm.' },
      about: { type: 'string' }, rules: { type: 'string' },
      same: { type: 'array', items: { type: 'string' } },
      keptBy: { type: ['string', 'null'], description: 'tag-update: caretaker group ID, or null.' },
      event: { type: 'object', properties: { title: { type: 'string' }, start: { type: 'string', description: 'ISO date/time with timezone.' }, end: { type: 'string' }, place: { type: 'string' }, link: { type: 'string', description: 'Video room; only attendees see it.' } }, required: ['title', 'start'], additionalProperties: false },
      // S5, S8, S8b, S9 (MCP parity): the social layer, notes, Betreuung, the account, messages, versions compared
      on: { type: 'string', enum: ['item', 'post'], description: t('pzai.arg.community.on') },
      text: { type: 'string', maxLength: 10000, description: t('pzai.arg.community.text') },
      parent: { type: 'string' }, file: { type: 'string', description: 'For media actions, a file path inside the project.' }, line: { type: 'integer', minimum: 1 },
      sign: { type: 'string', enum: ['👍', '❤️', '😂', '🎉', '👀', '✅'] },
      target: { type: 'string', description: t('pzai.arg.community.target') },
      handle: { type: 'string' }, repo: { type: 'string' }, item: { type: 'string' },
      image: { type: 'string', description: t('pzai.arg.community.image') + ' post, group-post, cover: image file inside the project (PNG/JPEG/WebP/GIF, up to 2 MB).' },
      reason: { type: 'string', enum: ['spam', 'abuse', 'malware', 'copyright', 'other'], description: t('pzai.arg.community.reason') },
      statement: { type: 'string', maxLength: 2000 }, action: { type: 'string', enum: ['hide', 'delete', 'dismiss', 'restore', 'done'] },
      result: { type: 'string' }, days: { type: 'integer', minimum: 0, maximum: 365, description: 'library-popular: 1–365 days, default 30. care-suspend: 0, 7 or 30.' }, state: { type: 'string' },
      scope: { type: 'string', enum: ['all', 'following'] }, before: { type: ['string', 'integer'], description: 'Pagination cursor. For library, use the numeric next value.' }, filter: { type: 'string', enum: ['all', 'unread', 'care'] },
      limit: { type: 'integer', minimum: 1, maximum: 200 }, all: { type: 'boolean' }, read: { type: 'boolean' },
      settings: { type: 'object', description: t('pzai.arg.community.settings') },
      value: { type: 'string', description: t('pzai.arg.community.value') },
      bio: { type: 'string', maxLength: 300 }, color: { type: 'string' }, lang: { type: 'string' },
      from: { type: 'string', description: t('pzai.arg.community.from') },
      conv: { type: 'string', description: t('pzai.arg.community.conv') }, to: { type: 'string' },
      // Teilen: link gives the address of anything and the ref that dm-send/dm-start carry as a card
      share: { type: 'string', enum: require('./community').SHARE, description: t('pzai.arg.community.share') + ' collection uses slug. library accepts the library filters and sort.' },
      comment: { type: 'string', description: t('pzai.arg.community.comment') },
      ref: { type: 'object', description: t('pzai.arg.community.ref') },
    }, ['do'], 'write'),
    tool('trinity_window', {
      do: { type: 'string', enum: ['list', 'open', 'save', 'remove', 'export', 'import'], description: t('pzai.arg.window.do') },
      id: { type: 'string', description: t('pzai.arg.window.id') },
      window: { type: 'object', description: t('pzai.arg.window.window') },
      scope: { type: 'string', enum: ['me', 'team'], description: t('pzai.arg.window.scope') },
      file: { type: 'object', description: t('pzai.arg.window.file') },
      addPage: { type: 'boolean', description: t('pzai.arg.window.addPage') },
    }, ['do'], 'write'),
  ];
}

/** trinity_phase: read, report done (through the workbench when it runs, so a waiting console gets the next job), set. */
async function phase(root, args = {}) {
  const P = require('./phases'), id = String(args.task || ''), what = String(args.do || 'read');
  if (what === 'read') {
    const st = P.state(root, id);
    return { ok: true, task: st.task.id, phase: st.phase, phases: st.phases.map(p => ({ id: p.id, title: p.title, agent: p.agent, check: st.checks[p.id] || null })), waits: st.waits, abschluss: st.abschluss, job: P.job(root, id) };
  }
  if (what === 'done') {
    const r = await actions.post(actions.workbenchPort(root), '/api/tasks/phase', { id, do: 'fertig', by: 'ki' }, { timeout: 200000 });
    return r && r.ok !== undefined ? r : P.done(root, id, { by: 'ki' });
  }
  // the phase's stored names (phases.js) until step 3 C3: next → weiter, back → zurueck, done → fertig
  const ref = what === 'set' ? (args.phase === 'done' ? 'fertig' : String(args.phase || '')) : ({ next: 'weiter', back: 'zurueck' })[what] || '';
  if (!ref) return { ok: false, error: 'do: read | done | next | back | set' };
  const r = P.setPhase(root, id, ref, { commit: false, by: 'ki' });
  return r.ok ? { ...r, committed: false, job: P.job(root, id) } : r;
}

/** trinity_run and trinity_show wait for something; every other call answers at once (call()). */
async function callAsync(root, name, args = {}) {
  if (name === 'trinity_run') return { result: await actions.run(root, args.action, { id: args.id }) };
  if (name === 'trinity_show') return { result: await actions.show(root, { puzzle: args.puzzle, id: args.id }) };
  if (name === 'trinity_stage') return { result: await actions.stage(root, { title: args.title, items: args.items, at: args.at, close: args.close }) };
  if (name === 'trinity_board') return { result: await actions.board(root, { do: args.do, title: args.title, shapes: args.shapes, relations: args.relations, steps: args.steps }) };
  if (name === 'trinity_point') return { result: await actions.point(root, { steps: args.steps, list: args.list === true, close: args.close === true }) };
  if (name === 'trinity_focus') return { result: await actions.fokus(root, { do: args.do, profile: args.profile, minutes: args.minutes, task: args.task, title: args.title, round: args.round }) };
  if (name === 'trinity_tool') return { result: await actions.tool(root, args) };
  if (name === 'trinity_roam') return { result: await actions.frei(root, { do: args.do, x: args.x, y: args.y, w: args.w, h: args.h, text: args.text }) };
  if (name === 'trinity_keys') return { result: actions.keys(root, { do: args.do, name: args.name, value: args.value }) };
  if (name === 'trinity_server') return require('./server-assist').call(root, args);
  if (name === 'trinity_core') {
    const kern = require('./core');
    if (!args.do || args.do === 'list') return { result: kern.list(root) };
    const row = String(args.row || '');
    if (!kern.suite().parts.some(p => p.row === row || p.key === row)) return { error: t('pzai.err.kern', { row }) };
    return { result: await require('./core-actions').setRow(root, row, args.do === 'on') };
  }
  if (name === 'trinity_git') {
    const gv = require('./git-view');
    if (!args.do || args.do === 'status') return { result: gv.status(root) };
    if (args.do === 'commit') return { result: gv.commitHeld(root, Array.isArray(args.ids) && args.ids.length ? args.ids : null, args.message) };
    if (args.do === 'auto') {
      const r = gv.setAuto(root, String(args.kind || ''), args.on !== false);
      if (r.ok) require('./flows').commitChangedFiles(root, [r.file], 'trinity: ' + require('./i18n').commitMsg(root, 'git.auto', { kind: String(args.kind), state: args.on !== false ? 'an' : 'aus' }), false, null, { force: true });
      return { result: r };
    }
    return { error: 'do: status | commit | auto' };
  }
  if (name === 'trinity_puzzle_rules') {
    const pr = require('./puzzle-rules');
    if (!args.do || args.do === 'read') return { result: pr.list(root) };
    try { return { result: pr.apply(root, String(args.id || ''), String(args.value || ''), { commit: true }) }; } catch (e) { return { error: e.message }; }
  }
  if (name === 'trinity_import') {
    const im = require('./puzzle-import');
    if (!args.do || args.do === 'check') return { result: im.check(root, Array.isArray(args.names) ? args.names : null) };
    const r = await im.take(root, String(args.name || ''));
    return r.ok ? { result: r } : { error: r.error };
  }
  if (name === 'trinity_handover') return { result: await handover(root, args) };
  if (name === 'trinity_workroom') return { result: await actions.werkraum(root, args) };
  if (name === 'trinity_window') return { result: await actions.window(root, args) };
  if (name === 'trinity_internal') return { result: await internal.read(root, args) };
  if (name === 'trinity_share') return { result: await internal.share(root, args) };
  if (name === 'trinity_team') return { result: await internal.team(root, args) };
  if (name === 'trinity_community') return { result: await require('./community').tool(root, args) };
  if (name === 'trinity_phase') return { result: await phase(root, args) };
  // the Baseline as read: each gap with the suites of trinity-internal that fill it (Aus Suite; nothing is taken)
  if (name === 'trinity_baseline' && (!args.do || args.do === 'read')) {
    const r = call(root, name, args);
    if (r.error) return r;
    let map = {};
    try { map = await require('./basis').suites(root); } catch { map = {}; }
    const add = i => (map[i.id] && ['thin', 'else', 'missing'].includes(i.status) ? { ...i, suites: map[i.id].map(({ id, name: n, topic, how }) => ({ id, name: n, topic, how })) } : i);
    return { result: r.result.items ? { ...r.result, items: r.result.items.map(add) } : add(r.result) };
  }
  if (name === 'trinity_start') {
    const autostart = require('./autostart');
    if (args.do === 'set') { const r = autostart.set(root, args); if (!r.ok) return { result: r }; }
    return { result: await autostart.read(root) };
  }
  if (name === 'trinity_stats' && args.do && args.do !== 'read') {
    const wk = require('./effect'), t = textsFor(root);
    // the Urteil only as the person said it in the chat
    const stored = { fits: 'passt', misfit: 'passt-nicht' }[args.value] || '';   // the rating as it is stored until step 3 C3
    if (args.do === 'verdict') { const r = wk.judge(root, String(args.file || ''), args.value && !stored ? String(args.value) : stored, String(args.sentence || ''), { von: 'chat' }); return r.ok ? { result: r } : { error: t('pzai.err.wk.' + r.error) }; }
    if (args.do === 'act') { const r = wk.act(root, String(args.insight || '')); return r.ok ? { result: r } : { error: t('pzai.err.wk.' + r.error) }; }
    if (args.do === 'dismiss') { const r = wk.dismiss(root, String(args.insight || '')); return r.ok ? { result: r } : { error: t('pzai.err.wk.' + r.error) }; }
    if (args.do === 'host') { const r = await require('./recording').setHost(root, String(args.dir || '..')); return r.ok ? { result: r } : { error: r.error }; }
  }
  return call(root, name, args);
}

/** trinity_handover: list (with the team and the branch here), give, accept, decline. */
async function handover(root, args) {
  const P = require('./platform');
  if (args.do === 'give') return P.handOver(root, { to: args.to, task: args.task, branch: args.branch === undefined ? P.currentBranch(root) : args.branch, note: args.note });
  if (args.do === 'accept' || args.do === 'decline') return P.decideHandover(root, String(args.id || ''), args.do === 'accept');
  // „Auf den Branch wechseln“ under „Angenommen“
  if (args.do === 'switch') return P.switchBranch(root, String(args.branch || ''));
  const [h, p] = await Promise.all([P.handovers(root), P.presence(root)]);
  if (!h.ok) return h;
  return { ...h, branch: P.currentBranch(root), people: p.ok ? p.people.map(x => ({ id: x.id, name: x.name, state: x.state })) : [] };
}

// the Bestandsaufnahme (lib/stocktake.js): the same ways as Übersicht › Baseline; run writes baseline.md, nothing in the project
const BESTAND_DO = ['stocktake', 'run', 'tasks', 'pick', 'way', 'find'];
function bestand(root, args, t) {
  const b = require('./stocktake'), lang = require('./i18n').resolveLang(root);
  const slim = v => ({ ...v, items: undefined, groups: v.groups.map(g => ({ group: g.group, items: g.items.map(f => ({ ...f, title: b.textOf(t, f).title })) })) });
  try {
    if (args.do === 'stocktake') return { result: slim(b.view(root, { lang })) };
    if (args.do === 'run') return { result: slim(b.run(root, { lang, write: true })) };
    if (args.do === 'tasks') return { result: b.tasks(root, args.ids || [], { lang }) };
    if (args.do === 'pick') return { result: b.pick(root, String(args.topic || ''), String(args.say || ''), { lang }) };
    if (args.do === 'way') return { result: b.way(root, String(args.id || ''), String(args.way || '')) };
    return { result: b.find(root, args.finding || {}) };
  } catch (e) { return { error: e.message }; }
}

// the area of a list for each kind of point (lib/brain-graph.js → lib/registry.js)
const REG_AREA = { skill: 'skills', agent: 'agents', workflow: 'workflows', rule: 'rules', conv: 'conventions', mcp: 'mcp', hook: 'hooks', module: 'modules' };

/** trinity_graph registry: all lists with their state (as PFC shows them), or one point's lines in its list (the tab „Für die KI“). */
function registryCall(root, t, args) {
  const reg = require('./registry');
  if (!args.id) return { result: reg.overview(root) };
  const g = require('./brain-graph').build(root), want = String(args.id);
  const n = g.nodes.find(x => x.id === want) || g.nodes.find(x => x.id.slice(x.kind.length + 1) === want) || g.nodes.find(x => x.name === want);
  if (!n || !REG_AREA[n.kind]) return { error: t('pzai.err.graph', { id: want }) };
  return { result: { point: n.id, ...reg.entryOf(root, REG_AREA[n.kind], { name: n.kind === 'skill' ? n.id.slice(6) : n.name, file: n.file }) } };
}

/** One tool call → { result } or { error } (a text the AI can act on). */
function call(root, name, args = {}) {
  const t = textsFor(root);
  if (name === 'trinity_graph' && args.registry) return registryCall(root, t, args);
  if (name === 'trinity_graph') {
    const g = require('./brain-graph').build(root);
    if (!args.id) return { result: g };
    const a = require('./brain-graph').around(g, String(args.id), args.depth || 1);
    return a.nodes.length ? { result: a } : { error: t('pzai.err.graph', { id: String(args.id) }) };
  }
  if (name === 'trinity_stats' && args.part === 'effect') return { result: require('./effect').analyze(root, { days: Number.isInteger(args.days) ? args.days : 30 }) };
  if (name === 'trinity_stats') {
    const nu = require('./usage');
    const days = Number.isInteger(args.days) ? args.days : 30;
    if (args.id) { const it = nu.item(root, String(args.id), { days }); return it ? { result: it } : { error: t('pzai.err.stats', { id: String(args.id) }) }; }
    const r = nu.report(root, { days });
    if (args.part === 'arts') return { result: { days, runs: r.runs, arts: r.arts, never: r.never } };
    if (args.part === 'commands') return { result: { days, commands: r.commands } };
    if (args.part === 'files') return { result: { days, files: r.files } };
    if (args.part === 'sessions') return { result: { days, sessions: r.sessions, coverage: r.coverage, silence: r.silence } };
    return { result: r };
  }
  if (name === 'trinity_baseline' && BESTAND_DO.includes(args.do)) return bestand(root, args, t);
  if (name === 'trinity_baseline') {
    const bl = require('./basis'), lang = require('./i18n').resolveLang(root);
    // the same actions as the page (Übersicht › Baseline): the answer is the action plus the standard, checked again
    if (args.do && args.do !== 'read') {
      const id = String(args.id || '');
      if (args.do !== 'sync' && !bl.all(root).some(s => s.id === id)) return { error: t('pzai.err.baseline', { id }) };
      let r;
      try { r = bl.act(root, id, args.do, { path: String(args.path || ''), lang, edit: args.edit === undefined ? null : args.edit }); } catch (e) { return { error: e.message }; }
      const after = bl.check(root, { lang });
      return { result: { ok: true, do: args.do, ...r, committed: false, pct: after.pct, item: after.items.find(i => i.id === id) || null } };
    }
    const b = bl.check(root, { lang });
    const slim = ({ peek, peekIs, check, ...x }) => x;
    if (args.id) { const one = b.items.find(i => i.id === String(args.id)); return one ? { result: one } : { error: t('pzai.err.baseline', { id: String(args.id) }) }; }
    return { result: { pct: b.pct, counts: b.counts, groups: b.groups, items: b.items.filter(i => !args.gaps || ['thin', 'else', 'missing'].includes(i.status)).map(slim) } };
  }
  if (name === 'trinity_list' && !args.puzzle) return { result: { puzzles: puzzles.all(root) } };
  const known = tools(root).some(x => x.name === name);
  if (!known) return { error: t('pzai.err.tool', { tool: String(name) }) };
  const p = puzzles.get(root, args.puzzle);
  if (p.error) return { error: p.error };
  const { puzzle } = p;
  if (['seiten', 'datenbanken'].includes(puzzle.id) && (require('./pages-internal').ready(root) || require('./storage-location').where(root, args.puzzle === 'datenbanken' ? 'databases' : 'pages') === 'internal' || String(args.id || '').startsWith('internal:') || args.input?.where === 'internal' || String(args.input?.parent || '').startsWith('internal:') || require('node:fs').existsSync(require('./pages-internal').cacheFile(root)))) return callPagePuzzle(root, name, args, puzzle, t);
  // tasks: the filter over board and list (lib/task-filter.js)
  if (name === 'trinity_list') {
    // tasks and agent-runs take a filter (agent-runs: the index of all runs, lib/agent-run-index.js)
    const items = ['tasks', 'agent-runs'].includes(puzzle.id) && args.filter && typeof args.filter === 'object' ? puzzle.list(root, args.filter) : puzzle.list(root);
    // tasks: what others changed and Git has not brought here yet, so an agent does not take a task someone already has
    // (lib/platform-board-abo.js; the same layer the board in the workbench shows)
    const others = puzzle.id === 'tasks' ? require('./platform-board-abo').layerOf(root) : null;
    const more = others && (others.layer.length || others.hints.length)
      ? { others: { note: textsFor(root)('pzai.list.others'), changes: others.layer.map(e => ({ type: e.type, key: e.key, ...(e.card ? { card: e.card } : {}), ...(e.from ? { from: e.from } : {}), by: (e.by || {}).name || '', at: e.at })), hints: others.hints.map(h => ({ key: h.key, title: h.title, step: h.step, by: (h.by || {}).name || '', replaced: ((h.over || {}).by || {}).name || '', at: h.at })) } }
      : {};
    return { result: { puzzle: puzzle.id, items, ...more } };
  }
  if (name === 'trinity_read') {
    const r = puzzle.read(root, String(args.id || ''));
    return r ? { result: r } : { error: t('pzai.err.missing', { id: String(args.id || ''), puzzle: puzzle.id }) };
  }
  if (name === 'trinity_explain') return { result: { puzzle: puzzle.id, merge: t('pzai.merge'), ...puzzle.explain(root, { template: args.template }) } };
  if (name === 'trinity_remove') {
    const id = String(args.id || '');
    if (!puzzle.remove) return { result: { puzzle: puzzle.id, ok: false, errors: [{ code: 'noremove', message: t('pzai.err.noremove', { puzzle: puzzle.id }) }] } };
    // what hangs on it: taken out of the pick lists (unlinked), or left as „Agent fehlt“ in workflows and task types
    const kind = { skills: 'skill', agents: 'agent', modules: 'module', rules: 'rule', conventions: 'convention', hooks: 'hook', mcp: 'mcp', docs: 'doc' }[puzzle.id];
    let users = [];
    try { if (kind) users = require('./references').users(root, kind, id).filter(u => !(kind === 'module' && u.kind === 'module' && (u.id === id || String(u.id).startsWith(id + '/')))); } catch { /* only the answer */ }
    const r = puzzle.remove(root, id, { how: String(args.how || '') });
    return { result: { puzzle: puzzle.id, id, ...r, ...(r.ok ? { committed: ['seiten', 'datenbanken'].includes(puzzle.id) && !!r.committed, ...(['seiten', 'datenbanken'].includes(puzzle.id) && r.committed ? {} : { note: t('pzai.saved') }), ...(r.commitError ? { commitError: r.commitError } : {}), ...(users.some(u => !u.keep) ? { unlinked: users.filter(u => !u.keep).map(u => ({ kind: u.kind, name: u.name })) } : {}), ...(users.some(u => u.keep) ? { agentMissingIn: users.filter(u => u.keep).map(u => ({ kind: u.kind, name: u.name })), warning: t('pzai.warn.agentgone', { agent: id }) } : {}) } : {}) } };
  }
  const input = args.input && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input : {};
  const { write, ...plan } = puzzle.plan(root, args.id ? String(args.id) : '', input);
  if (name === 'trinity_check' || !plan.ok) return { result: { puzzle: puzzle.id, ...plan } };
  const r = write();
  if (!r.ok) return { result: { puzzle: puzzle.id, ok: false, errors: r.errors } };
  return { result: { puzzle: puzzle.id, ok: true, id: (typeof r.id === 'string' && r.id) || plan.id, action: plan.action, warnings: plan.warnings, files: plan.files, ...(plan.onPages ? { onPages: plan.onPages } : {}), committed: ['seiten', 'datenbanken'].includes(puzzle.id) && !!r.committed, ...(['seiten', 'datenbanken'].includes(puzzle.id) && r.committed ? {} : { note: t('pzai.saved') }), ...(r.commitError ? { commitError: r.commitError } : {}),
    // a task moved into the step that starts its type's workflow: the job for the AI (lib/jobs.js)
    ...(r.auftrag ? { auftrag: r.auftrag } : {}) } };
}

/** Page puzzles may call A15; local tools keep their synchronous return values. */
async function callPagePuzzle(root, name, args, puzzle, t) {
  if (name === 'trinity_list') return { result: { puzzle: puzzle.id, items: await puzzle.list(root) } };
  if (name === 'trinity_read') {
    const r = await puzzle.read(root, String(args.id || ''));
    return r ? { result: r } : { error: t('pzai.err.missing', { id: String(args.id || ''), puzzle: puzzle.id }) };
  }
  if (name === 'trinity_explain') return { result: { puzzle: puzzle.id, merge: t('pzai.merge'), ...puzzle.explain(root) } };
  const saved = r => ({ ...r, committed: !!r.committed, ...(r.committed ? {} : { note: t('pzai.saved') }) });
  if (name === 'trinity_remove') {
    const id = String(args.id || ''), r = await puzzle.remove(root, id);
    return { result: { puzzle: puzzle.id, id, ...(r.ok ? saved(r) : r) } };
  }
  const input = args.input && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input : {};
  const { write, ...plan } = await puzzle.plan(root, args.id ? String(args.id) : '', input);
  if (name === 'trinity_check' || !plan.ok) return { result: { puzzle: puzzle.id, ...plan } };
  const r = await write();
  if (!r.ok) return { result: { ...r, puzzle: puzzle.id } };
  return { result: { puzzle: puzzle.id, ...plan, ...saved(r), id: r.id || plan.id } };
}

/** One JSON-RPC message in → the answer to send, or null (notifications). */
async function handle(root, msg) {
  const reply = result => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'invalid request');
  if (msg.id === undefined) return null;
  const params = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'trinity', version: VERSION },
        instructions: textsFor(root)('pzai.server'),
      });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: tools(root) });
    case 'tools/call': {
      let r;
      try { r = await callAsync(root, params.name, params.arguments || {}); } catch (e) { r = { error: String(e && e.message || e) }; }
      if (r.error) return reply({ content: [{ type: 'text', text: r.error }], isError: true });
      // a picture in the result (trinity_board read) goes as an image block, not as text
      const pic = r.result && typeof r.result.image === 'string' ? r.result.image.match(/^data:(image\/[a-z]+);base64,(.+)$/) : null;
      const body = pic ? { ...r.result, image: true } : r.result;
      return reply({ content: [{ type: 'text', text: JSON.stringify(body, null, 2) }, ...(pic ? [{ type: 'image', mimeType: pic[1], data: pic[2] }] : [])], structuredContent: body });
    }
    default: return fail(-32601, `method not found: ${msg.method}`);
  }
}

/** Serve over stdio until the input ends. */
function serve(root, input = process.stdin, output = process.stdout) {
  let buf = '';
  input.setEncoding('utf8');
  input.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!l) continue;
      let msg;
      try { msg = JSON.parse(l); } catch { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); continue; }
      handle(root, msg).then(out => { if (out) output.write(JSON.stringify(out) + '\n'); });
    }
  });
}

module.exports = { tools, call, callAsync, handle, serve };
