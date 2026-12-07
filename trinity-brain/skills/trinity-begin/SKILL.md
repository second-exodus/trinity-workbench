---
name: trinity-begin
description: The usual way into autonomous work. Reads trinity-memory/project/tasks/taskboard.md, works out where things stand, drafts a plan on its own and goes through every open task in order — the discipline work itself (tests, docs, refactors, …) is passed on through each task's skill hint. Triggered by "start", "what's still open", "work through the plan", "keep going".
test-types: ["*"]
category: workflow
---

# trinity-begin (skill)

## Goal
One word from the user — "start" — and the rest follows: take stock, propose a plan, carry it
out, tick things off. This skill only conducts. Whatever the work is (tests, documentation, a
refactor, a pipeline change), it goes to the discipline skill named in the task's `skill:` hint, so
nothing here depends on a particular stack.

---

## First: does the project use flows?

Look for `trinity-memory/project/workflow.json`. When it is there, statuses are numbered step
folders (`tasks/<flow>/<n-step>/T-XXXX/task.md`) and the tasks-and-flows section that Trinity writes
into CLAUDE.md (or the instruction file of whichever assistant is in use) is the rule book: each
step's text says what is done in that step and when a task may enter it. In that case the
planned/doing/done procedure further down does not apply. Use these commands:

| What | How |
|---|---|
| See the work | `node trinity.js task list` — a flow's first step is roughly "planned", its last step "done", everything between is "doing" |
| Open a task | `node trinity.js task find T-XXXX` — always address tasks by their number |
| Change status | `node trinity.js task move <number> <step>` only (it moves the folder and commits), then `git push`; never shift folders yourself |
| New task | `node trinity.js task new "<title>" [--flow <flow>] [--kind <kind>]` — the kind picks the flow, otherwise the default flow is used |

What a task contains does not change: `task.md` plays the role of the spec (Idea / Goal /
Acceptance / Log), and `plan.md` and `tasks.md` live beside it. Tasks not yet migrated out of the
old `planned/ doing/ done/` folders keep following the procedure below.

## How a task is stored

Each task is its own **folder** (details: [docs/spec-driven-tasks.md](../../../trinity-app/docs/spec-driven-tasks.md)):

```
trinity-memory/project/tasks/<planned|doing|done>/<id>/
├── spec.md     the must-have: frontmatter (id, status, skill) and Idea / Goal / Acceptance / Log
├── plan.md     optional: the approach, worked out from spec.md
└── tasks.md    optional: concrete steps, worked out from plan.md
```

- `spec.md` identifies the task: frontmatter, Idea, Goal, the Acceptance checklist and the log —
  everything a flat task file used to hold. Blank versions sit in `trinity-app/setup/tasks/`.
- What makes the work spec-driven is the order: an agreed `spec.md`, then `plan.md`, then
  `tasks.md`, then the change. A spec is never written after the code. Small, obvious tasks may go
  without plan and steps.
- A status change moves the entire `<id>/` folder.
- A flat `<bucket>/<id>.md` from older projects is still a valid task and counts as its spec;
  `scan-coverage.js` understands both layouts.
- The module's `MODULE.md` in `trinity-memory/modules/<module>/` is a different thing: the lasting
  map of the system with its requirements. Tasks come and go; the module description stays.

---

## What this skill produces

| Kind | What | Where |
|------|------|-------|
| 1 — Primary artifact | whatever the delegated discipline skill makes (tests, docs, code changes, …) | wherever the project's conventions put it |
| 2 — State | task moves (planned → doing → done) and the regenerated board | `trinity-memory/project/tasks/`, `trinity-memory/project/tasks/taskboard.md` |
| 3 — Run log | none of its own — it only conducts; the delegated skills keep their own logs | — |

---

## Steps

### 0. Is there a task system at all?
Before anything else, check whether `trinity-memory/project/tasks/` exists and has tasks in it.

If it does not:
- create `trinity-memory/project/tasks/planned/`, `doing/` and `done/`;
- create `trinity-memory/project/tasks/taskboard.md`: a `# Taskboard` title, a line
  `Generated: <today>`, then the three sections `## Doing`, `## Planned` and `## Done`, each holding
  only the placeholder `_empty_` (the same shape `scan-coverage` produces);
- tell the user: "Task system initialized. Please add tasks to planned/ or call 'analyze-project'."
- and stop there until tasks exist.

If it does: carry on with step 1.

### 1. Read in
In this order:
1. every task in `trinity-memory/project/tasks/doing/` (its `<id>/spec.md` or the flat `<id>.md`) — unfinished work;
2. every task in `trinity-memory/project/tasks/planned/` (same two shapes) — open work;
3. the project documents (Memory › Projekt). The instruction file lists their paths under
   "Projekt: Dokumente"; out of the box they are `trinity-memory/docs/project/PROJECT.md` and
   `trinity-memory/docs/project/system-design.md` (older projects: `architecture.md`). They say what the project is and how it is built;
4. the project's instruction file (`CLAUDE.md`, `.cursorrules` or the equivalent) — its conventions and rules.

### 2. Unfinished work comes first
Anything in `trinity-memory/project/tasks/doing/` was left over from last time. If there is
something:
- say "There is unfinished work from the last session:" and list each such task with id, idea,
  goal and how far it got;
- these tasks are done first, always.

Nothing in doing → go on to step 3.

### 3. Draw up the list
Put the planned tasks in order of priority. For each one:
1. take `## Idea` and `## Goal` from its `spec.md` — where it came from and what it should achieve;
2. look in the module's `trinity-memory/modules/[module]/MODULE.md` for requirements (the table under
   `## Anforderungen`; older projects keep a `spec.md` in the module folder instead). That is the
   lasting system description, not the task's spec.md;
3. requirements found → read them and take scope and priority from them;
4. none found → mark the task "no module requirements" and ask before working on it.

Show it like this:

```
Open tasks — <date>
Doing (left from last session):
  [~] clerk-once — trinity-generate-tests (2 of 4 files)
Open:
  [ ] smoke-login       requirements: trinity-memory/modules/smoke/MODULE.md (P1)
  [ ] api-cockpit-get   requirements: none — will ask first
Rough effort: X files, about Y tests
Shall I proceed?
```

Nothing planned and nothing in doing → "All tasks complete. Shall I check test quality or analyze new areas?"

### 4. Wait for the go-ahead
Only "ok", "yes", "go ahead" or similar starts the work. No code is written before that.

### 5. Work through the list
One task after another — leftover doing tasks first, then planned ones. For each task:

1. **Into doing:** move the whole `planned/<id>/` folder to `doing/<id>/`, set `status: doing` in `spec.md`, add a log line.
2. **Board:** regenerate it (step 5a).
3. **Push right away:** `git add trinity-memory/project/tasks/ && git commit -m "task: start <id>" && git push`
4. **Plan first** for non-trivial tasks: `plan.md` from `spec.md`, then `tasks.md` from `plan.md`, all before any code. Trivial tasks skip this.
5. **Module requirements:** if the module has them (`trinity-memory/modules/[module]/MODULE.md`, table `## Anforderungen`), follow them to the letter. They are not the task's own spec.md.
6. **Do the work:**
   - the task names an `agent:` (e.g. `test-writer`) → give it to that subagent, briefed with the task folder and the module's MODULE.md; it loads its own skills, while the task bookkeeping stays with you. No subagents in this assistant, or the agent is missing → use `skill:`;
   - else a `skill:` hint (e.g. `trinity-generate-tests`) → delegate to that skill;
   - else do it yourself along the project's conventions.
7. **Check:** run the discipline's own check if there is one (the delegated skill knows it — a test runner, for instance).
8. **Record:** tick the Acceptance items in `spec.md` and add a log line there.
9. **Failed?** Find the cause, fix, run again — two attempts at most.
10. **Passed?**
    - move `doing/<id>/` to `done/<id>/` and set `status: done`;
    - regenerate the board;
    - commit and push the task state: `git add trinity-memory/project/tasks/ && git commit -m "task: done <id>" && git push`
11. **Module notes:** record status and result in `trinity-memory/modules/[module]/overview.md`.
12. **Progress line:** e.g. "1/3 done: <id> (acceptance met)".
13. On to the next task.

### 5a. Regenerating taskboard.md
The board is generated; never edit it by hand. After every status change run the scanner — it
understands folder tasks (`<id>/spec.md`) and flat ones (`<id>.md`), links them correctly and sorts
every section:

```bash
node trinity.js scan-coverage     # rebuilds taskboard.md
```

### 6. Closing report

```
Work plan complete — <date>
Finished:   X tasks
Produced:   Y results (tests / docs / changes)
Checked:    Z of X passed their discipline's check
Not finished:
  - <id> — because …
Suggested next: <what makes sense now>
```

---

## Rules
- A task reaches done/ only when its Acceptance holds and any discipline check passes.
- A task goes into doing/ before any work on it begins.
- No work without a confirmed plan.
- `spec.md` is settled first — and for non-trivial tasks `plan.md` and then `tasks.md` — before the work; the spec is never written afterwards.
- The module's requirements (MODULE.md) are read before the work.
- The project's conventions apply throughout.
- `trinity-memory/modules/[module]/overview.md` is updated after every task.
- Every status change is committed and pushed.
- Unclear scope → ask instead of guessing.
- Secrets and protected configuration stay untouched: `.env`, plus whatever stack configuration the project protects (e.g. `playwright.config.ts`, `auth-token.json`).

## When to stop and ask
- the discipline's check still fails after two attempts;
- the work needs something that does not exist yet;
- the requirement is unclear or there is no spec;
- more than three files would change at the same time.
