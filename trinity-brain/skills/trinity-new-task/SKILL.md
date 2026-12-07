---
name: trinity-new-task
description: Takes one task the user points at and stays on it until it is finished — the rest of the board is left alone (trinity-begin, by contrast, goes through every open task in turn). Discipline work is handed on through the task's skill hint. Triggered by "work on task <id>", "handle <id>", "only task <id>", "task <id>", "focus on <id>", "/trinity-new-task <id>".
test-types: ["*"]
category: workflow
---

# trinity-new-task (skill)

## Goal
Finish exactly **one** task, thoroughly, and leave every other task on the board as it is.
The user names it (an id or a keyword); this skill locates it, gets a go-ahead, and carries it through.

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

- `spec.md` is the file that identifies the task. Blank versions sit in `trinity-app/setup/tasks/`.
- Order of work: a confirmed `spec.md`, then `plan.md`, then `tasks.md`, then the change itself.
  A spec is never written after the fact. Small, obvious tasks may go without plan and steps.
- A status change moves the entire `<id>/` folder.
- Older tasks may still be one flat file, `<bucket>/<id>.md`; that file counts as the spec.
- Keep this apart from the module description under `trinity-memory/modules/<module>/<facet>.md`,
  which is the lasting picture of the system, not a task.

---

## Steps

### 1. Locate the task
The invocation carries an identifier, e.g. "smoke-login" or "2026-04-23_api-cockpit".
Search the buckets in this order and stop at the first that has a hit:

1. `trinity-memory/project/tasks/doing/`
2. `trinity-memory/project/tasks/planned/`
3. `trinity-memory/project/tasks/done/` — a hit here is already finished; ask whether to reopen it.

What counts as a hit:
- the `id:` in the frontmatter of `spec.md` equals the identifier (this beats everything else);
- otherwise the identifier appears inside the folder name `<id>/` (or the name of a flat legacy file `<id>.md`);
- several hits → show them all and let the user choose.

Nothing found → answer "No task found for '<identifier>'", list the five newest planned tasks, and stop.
No identifier at all → show every planned and doing task and ask which one is meant.

### 2. Present it and ask
Read `spec.md` (or the flat legacy file) and show:

```
Task:       <id>            Status: <planned|doing|done>
Skill hint: <hinted skill, or none>
Idea:       <## Idea, or "not documented">
Goal:       <## Goal>
Plan/Tasks: <which of plan.md / tasks.md exist, or "none yet">
Recent log: <last three entries>
```

Mention as well:
- a module description at `trinity-memory/modules/<module>/<facet>.md`, if one exists — and that it is a different file from the task's spec.md;
- an existing test file for this task, if any — it will be extended, not replaced.

Then ask "Shall I proceed?" and **wait for a yes**.

### 3. Put it into doing/
| Where it is | What to do |
|---|---|
| `planned/` | move `planned/<id>/` to `doing/<id>/` (flat: `planned/<id>.md` to `doing/<id>.md`); set `status: doing` in `spec.md`; log `- YYYY-MM-DD trinity-new-task started`; run `node trinity.js scan-coverage`; then `git add trinity-memory/project/tasks/ && git commit -m "task: start <id>" && git push` |
| `doing/` | stays put; log "resumed" in `spec.md` |
| `done/` (reopening confirmed) | move the folder back to `doing/`, log "reopened", commit |

### 4. Work on it
For anything beyond a trivial change, write `plan.md` from `spec.md` and then `tasks.md` from
`plan.md` before touching code. Trivial changes skip that; the spec is never filled in afterwards.

Who does the work depends on the frontmatter:
- `agent:` is set (e.g. `agent: test-writer`) → start that agent as a subagent and brief it with the
  task folder (`trinity-memory/project/tasks/doing/<id>/`) and the module's MODULE.md path; it loads
  its own skills. You keep ownership of the task: moving folders, ticking Acceptance, the log, the
  taskboard and the commits stay with you. If the assistant has no subagents or the agent is not
  installed, say so and use the `skill:` hint instead.
- `skill:` is set → hand over to that skill along with the task context, for example
  `trinity-generate-tests`, `trinity-self-heal-tests` or `trinity-analyze-project`.
- neither → do it yourself: read the spec, make the change, verify, repeat.

Keep to the project's instruction file and to `trinity-brain/conventions/`. Do not presume a stack;
the delegated skill brings its discipline and its checks.

Each round:
1. make the change;
2. run the discipline's check if it has one (the delegated skill knows which — a test runner, say);
3. if it fails, find the cause, adjust and try again — at most two attempts;
4. still failing → **stop** and ask the user.

Add a log line to `spec.md` whenever a meaningful piece is done.

### 5. Close it — or park it
Close only once the Acceptance holds (and the discipline's check is green, where there is one):

1. move `doing/<id>/` to `done/<id>/` (flat: `doing/<id>.md` to `done/<id>.md`);
2. set `status: done` in `spec.md`;
3. log `- YYYY-MM-DD completed — <result>`;
4. if the module exists, record status and result in `trinity-memory/modules/<module>/overview.md`;
5. `node trinity.js scan-coverage`;
6. `git add . && git commit -m "task: done <id>" && git push`.

User wants to stop before it is finished → the folder stays in `doing/`, log
"paused — <reason>", commit, and report.

### 6. Report

```
Task <id> — <status>
Changed:  <files>
Checks:   <X green / Y red>
Commits:  <hashes>
Left for next time: <only when paused>
```

---

## Rules
- Touch nothing but the named task.
- Nothing reaches done/ unless the Acceptance holds and any discipline check passes.
- No work starts before the user has confirmed.
- After every status change: regenerate taskboard.md and commit.
- A `skill:` hint means delegating to that skill, not improvising.
- Two failed check runs → stop and ask.
- Secrets and protected configuration stay untouched: `.env`, plus whatever stack configuration the project protects (e.g. `playwright.config.ts`, `auth-token.json`).

## trinity-new-task versus trinity-begin
- `trinity-begin` goes through **all** open tasks one after another — the board as a whole.
- `trinity-new-task` handles **a single** task and nothing else — focus mode.
