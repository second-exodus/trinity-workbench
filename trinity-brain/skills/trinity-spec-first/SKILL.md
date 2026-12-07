---
name: "trinity-spec-first"
description: Spec-first development for work of any kind — a feature, a refactor, a document, a pipeline. A request becomes spec, then plan, then tasks in the host's task-folder format, each stage released only after the previous one, and then gets implemented. Not tied to a discipline and assumes no tests or Playwright. Triggered by "dev-spec-driven", "spec this out", "spec-driven", "write a spec for", "/trinity-spec-first".
test-types: ["*"]
category: workflow
---

# trinity-spec-first (skill)

## Goal
Carry a piece of work through in a fixed order: write `spec.md`, derive `plan.md` from it, derive
`tasks.md` from the plan, and only then build. Each stage waits for the one before. This is the
general entry point for spec-driven work, with nothing specific to testing — a feature, a refactor,
a text or a pipeline change all go through it the same way.

The skill belongs to the **host**: Trinity puts it in place during bootstrap, it does not come from a
marketplace (Option A in [docs/marketplace-decision.md](../../../trinity-app/docs/marketplace-decision.md)).
The spec/plan/tasks layout it writes is the common contract that every discipline reads and fills.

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

Background: [docs/spec-driven-tasks.md](../../../trinity-app/docs/spec-driven-tasks.md). One folder per task:

```
trinity-memory/project/tasks/<planned|doing|done>/<id>/
├── spec.md     the must-have: frontmatter (id, status, skill) and Idea / Goal / Acceptance / Log
├── plan.md     optional: the approach, worked out from spec.md
└── tasks.md    optional: concrete steps, worked out from plan.md
```

- `spec.md` carries the frontmatter the board scanner reads. Blank versions: `trinity-app/setup/tasks/`.
- **A task spec is short-lived.** The lasting description of a module — its `MODULE.md` in
  `trinity-memory/modules/<module>/`, including its requirements — is something else. Whatever the
  task teaches that should last goes into that `MODULE.md`; the task folder can then rest in `done/`.

---

## The order of stages

```
spec.md   what, and why       first; the user confirms it before anything else
   ↓
plan.md   how                 from the spec   (small tasks may leave it out)
   ↓
tasks.md  the steps           from the plan   (small tasks may leave it out)
   ↓
build
```

Building first and writing the spec afterwards is exactly what this skill exists to prevent. Every
stage grows out of the one above it. Small, obvious work may drop plan and steps; the spec is never dropped.

---

## Steps

### 1. Pin down the request and name it
Say back in one sentence what the user wants. Pick a short kebab-case `<id>` for it
(`export-csv`, `migrate-auth`, …) and check with the user when the name is not self-evident.

### 2. Write `spec.md` and get it confirmed
1. Make the folder `trinity-memory/project/tasks/planned/<id>/`.
2. Fill `spec.md` from the blank `trinity-app/setup/tasks/spec.md`:
   - frontmatter: `id`, `status: planned`, and `skill:` when another skill will do the actual work
     (for tests that would be `trinity-generate-tests`); leave `skill:` out if this skill builds it itself;
   - `## Idea` — the background as the user gave it;
   - `## Goal` — what finished looks like;
   - `## Acceptance` — outcomes one can tick off.
3. Show the spec and **wait until the user agrees with it.** No plan, no code before that.

### 3. Write `plan.md` (unless the work is trivial)
Out of the agreed spec: the approach, plus risks and open questions. Anything that spans several
files or carries real uncertainty gets a plan.

### 4. Write `tasks.md` (unless the work is trivial)
Out of the plan: the concrete steps, one by one.

### 5. Move the task into doing
1. Move `planned/<id>/` to `doing/<id>/`, set `status: doing` in `spec.md`, add a log line.
2. Rebuild the board: `node trinity.js scan-coverage`.
3. If the project's conventions say task state is committed, commit it:
   `git add trinity-memory/project/tasks/ && git commit -m "task: start <id>"` — and push only if the project usually does.

### 6. Build
Go through `tasks.md` — for trivial work, straight through the spec.
- A `skill:` hint in `spec.md` → hand the work, with the task context, to that skill.
- No hint → build it yourself, following the project's instruction file and `trinity-brain/conventions/`.
- After each meaningful piece: tick what is met under `## Acceptance` and add a log line.
- Presume no stack: no Playwright and no test runner unless the project really has one.

### 7. Finish
Only when every Acceptance item holds:
1. move `doing/<id>/` to `done/<id>/`, set `status: done`, add a closing log line;
2. lasting insights go into the matching `trinity-memory/modules/<module>/<facet>.md`;
3. rebuild the board: `node trinity.js scan-coverage`;
4. commit the task state the way the project does it.

### 8. Report

```
<id> — <status>
Spec:        <one line>
Plan:        <written / not needed>
Steps:       <n of m done, or "n/a">
Acceptance:  <met / partly — what is missing>
```

---

## Rules
- The spec always comes first and is never written after the code.
- Non-trivial work: `plan.md`, then `tasks.md`, then building.
- Trivial work may skip plan and steps — no ceremony for its own sake.
- The user agrees to the spec before anything is built.
- No discipline or stack is assumed; the project's own conventions apply.
- Task spec (short-lived) and module description (lasting) are different things.
- A status change moves the whole `<id>/` folder.
- A flat legacy `<id>.md` is a valid task and counts as its spec.

## How it relates to the other task skills
- `trinity-spec-first` — starts from a request and writes spec, plan and steps from nothing, then carries them out.
- `trinity-begin` — works through **every** open task on the board, handing each to the skill in its `skill:` hint.
- `trinity-new-task` — finishes **one** existing task the user names, with the same hand-over.

None of the three is tied to testing or to any stack; all are host skills.
