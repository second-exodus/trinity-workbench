# plattform-vertrag

The contract between the workbench and the platform server (trinity-internal).

```
openapi.json      contract version 1.x — every operation carries x-kern (K1–K6, extensions A1 …) and x-stand; A5 Team-Topf since 1.3, A6 Präsenz und Übergabe since 1.4,
                  K2 Teilen since 1.7 (suites and every shareable puzzle, parts with default paths, review per topic),
                  Setup-Vorlage since 1.21 (a suite with template: true and a part of kind setup: the setup answers),
                  A12 Betrieb since 1.22 (state, log, errors, workbench versions with a minimum, test mail for the Install-Bench),
                  Puzzle-Bilder since 1.23 (icon at the item, icons at the version, media/icon.<ext>, GET/PUT/DELETE /items/{id}/icon),
                  reading the files of a version since 1.28 (listItemFiles, getItemFile),
                  a project's overview picture since 1.29 (cover, GET/PUT/DELETE /projects/{id}/cover),
                  the company's cover since 1.48 (About.cover, GET/PUT/DELETE /cover, only the admin changes it),
                  the company design since 1.49 (About.design, GET/PUT/DELETE /design, GET /design/files/{kind}/{name}, only the admin sets it),
                  Wissen je Projekt since 1.50 (GET /knowledge, /knowledge/search, GET/PUT/DELETE /projects/{id}/knowledge, …/knowledge/file),
                  its limits set by the server since 1.59 (About.limits.knowledge: files, fileKb, totalMb; without them 400, 256, 8 as before; KnowledgeInput.files has no maxItems any more),
                  Runner since 1.51 (A16: /runners, /runners/codes, /runners/join, /runner/* with the runner key, /projects/{id}/runner-agents, /projects/{id}/agent-runs, /agent-runs/{run}, /hooks/agent/{project}/{agent}),
                  runs from elsewhere since 1.52 (A16: POST /projects/{id}/agent-runs/reported, PUT /agent-runs/{run}/files/{name}, DELETE /agent-runs/{run}/files, keepDays),
                  the project's team vault since 1.53 (A16: GET /projects/{id}/secrets, PUT/DELETE /projects/{id}/secrets/{name}, GET …/value; RunnerJob.secrets, secretGrants),
                  agents on GitHub Actions / Azure Pipelines since 1.54 (A16: RunnerAgentInput.place, POST /ci/ki — a run's OIDC token for a Team-Topf key),
                  prompts as a kind since 1.55 (Kind, PartKind: a prompt of Brain › Prompts, a file <name>.md or a folder <name> with PROMPT.md),
                  checklists as a kind, coming with 1.69 (Kind, PartKind: a Checklist of Aufgaben › Checklists, a folder <name> with CHECKLIST.md, shared as its template; the server does not take it yet),
                  board changes as numbered events since 1.30 (listBoardEvents, addBoardEvents; BoardInput head + seen),
                  calls v2 since 1.31 (setCallMe, reactInCall, leadCall, callExtension; live call.react, call.order, call.ext, call.line),
                  sub-tasks and iterations on the board since 1.32 (BoardTask parent, iteration, links; BoardKind contains; iterations; ops set, sprint),
                  Mein Profil since 1.33 (handle, displayName, about, photo; getPersonPhoto, setMyPhoto, deleteMyPhoto),
                  sign-ins and signing out since 1.34 (listMySessions, signOut, signOutSession, signOutEverywhere),
                  signing in with the browser since 1.35 (pages /anmelden, /abmelden, cookie session; makeBrowserLink),
                  Trinity's rules since 1.36 (get/setTrinityRules, get/setProjectTrinity, getMyTrinity; X-Trinity-Agent, 403 trinity-not-allowed),
                  sending puzzles since 1.37 (sendItem, addItemPeople; grant people; item in direct chats),
                  Trinity chats on the server since 1.38 (list/get/save/deleteTrinityChat, postTrinityAnswer),
                  Trinity's chat run on the server since 1.39 (runTrinityChat),
                  links at a puzzle since 1.40 (PuzzleLink; Manifest and Version links),
                  references in the catalogue since 1.41 (listRefs, createRef, removeRef, decideRef; Reference),
                  agent results since 1.62 (A16: AgentRunBrief.results, AgentRun.resultsState and resultTitles, POST /agent-runs/{run}/results/{result}, Project.agentResults, Mitteilung event results with ref run, agent, results; notifyOn of the agent; BoardOpInput.body for op new),
                  Mitteilungen since 1.60 (A3: GET /me/notifications/list with limit and before, POST /me/notifications/read with ids or all; Notification with event, kind, ref and read; NotifyWays.list and the event update in the notify settings, both optional so older workbenches still save; live notes with unread)
                  sign-in ways since 1.61 (About.ways, About.domains; Person.email in GET /me; SettingsInput.signIn; Settings.setup.ways and available),
                  Server einrichten since 1.64 (GET /admin/setup, POST /admin/setup/seen, PUT /admin/secrets/{name}, PUT /admin/backup-copy; ServerStep, ServerSetup),
                  Server einrichten mit Trinity im Browser since 1.65 (runTrinityChat context: what the open page tells Trinity with one question; for admins the tool trinity_server in the server's chat),
                  the company mascot since 1.66 (About.mascot, GET/PUT/DELETE /mascot, GET /mascot/files/{name}: four or five pictures of one size, only the admin sets it),
                  restarting the server since 1.67 (POST /admin/restart: the Installer writes plattform.config.json and restarts; 202, then the server ends with code 75 and Docker or the package's start file starts it again),
                  the jobs of a project since 1.68 (A16: GET/PUT /projects/{id}/agent-jobs; AgentJob, AgentJobs: the workbench sends its whole list, the internal shows it to read),
                  signing in by mail since 1.63 (way mail: POST /auth/mail/begin, /auth/mail/ticket; GET/POST /mail-invites, DELETE /mail-invites/{email}; MailInvite),
                  Werkraum: Mitverfolgen since 1.24 (rule live, …/live), Freigaben since 1.47 (rule approvals, …/approvals), Mitarbeiten since 1.47 (agent sync, peers, …/sync), consent to it since 1.47 (joins, along)
beispiele/        the example data the mock answers with (a made-up company)
test/pruefen.js   checks answers against the contract; used by the workbench tests now, the server tests later
```

The mock is `engine/lib/platform-mock.js`. The tests are `engine/test/platform-contract.test.js`.

## Rules

1. The UI needs new data → first `openapi.json`, then `beispiele/`, then the mock. The strict
   check fails on any field the contract does not name.
2. Within 1.x only add, never remove or rename. A breaking change is 2.0.
3. `GET /about` names the contract version. The workbench accepts a server with the same major
   version and at least its own minor version (`compatible()` in `engine/lib/platform.js`).
4. The core list K1–K6 sits in `test/pruefen.js` (`PFLICHT`), not in the contract, so taking an
   operation out of the contract fails the check.

## x-stand

- `fest`: built and in use. Since 1.19 A11 Werkraum (`getWerkraum`, `startWerkraum`, `closeWerkraum`, `reportWerkraumAgent`, `leaveWerkraumAgent`, `claimWerkraumArea`, `postWerkraumMessage`, `proposeWerkraumSplit`, `decideWerkraumZone`) and Server-Workspaces (`listWorkspaces`, `startWorkspace`, `getWorkspace`, `stopWorkspace`, `streamWorkspace`, `typeWorkspace`, `shareWorkspaceBranch`); the mock answers them not-built. Since 1.17 an item at a chat message, `listChats`, `GET /news?project=`, OIDC (`oidcBegin`, `oidcTicket`) and backups (`listBackups`, `runBackup`). Since 1.14 channels, direct chats, calling and the calendar (A10). Since 1.13 also A8 Aufgaben (`getBoard`, `reportBoard`, `addBoardOp`, `updateBoardOp`), A3 Chat (`listChat`, `postChat`), A9 Calls. K1 reading: `getAbout`, `listProjects`, `getProject`; K3 (since 1.5): `listItems`
  (with `sort`), `getItem`, `listTopics`; K5 people and invites; A5; A6. K2 (since 1.7): `submitVersion`, `listSubmissions`,
  `decideSubmission`, `setTopics`; K4 `getBundle` (the server cuts it from the version chain; taking over in the
  workbench is step 4).
- `geruest`: fixed as a must, shape may still change until its step. The mock answers
  `501 not-built`.

The contract is JSON, not YAML: the engine and the server read it without a dependency.
It lives inside `trinity-app/` because the workbench ships it (the mock needs the examples);
the server reads it from here.
