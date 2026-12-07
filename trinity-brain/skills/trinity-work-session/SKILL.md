---
name: trinity-work-session
description: >
  Opens a working session: pulls the repo, sums up the taskboard and brings up
  the dashboard. Triggered by "start session", "good morning", "what's up",
  "show me the status", "overview", or explicit /trinity-work-session.
  The result is a short picture of what is in progress, planned and done, plus the open dashboard.
test-types: ["*"]
category: workflow
---

# Skill: trinity-work-session

## Goal

Begin the day on the newest state of the repository, see at a glance where the work stands, and
know which task comes next.

## Steps

1. **Bring the repo up to date.**
   ```bash
   git pull
   ```
   Say "Repository updated." — or pass on what went wrong.

2. **Sum up the board.** Read `trinity-memory/project/tasks/taskboard.md` and report briefly:
   - `doing/` — how many, each with its title,
   - `planned/` — the count and the first three titles,
   - `done/` — the count only.

   **Projects with flows** (there is a `trinity-memory/project/workflow.json`): use
   `node trinity.js task list` instead and summarise flow by flow — how many tasks sit in each step,
   and the titles in the steps between the first and the last one, since those are in progress.
   Tasks from the old planned/doing/done layout appear in a group of their own.

3. **Dashboard.** When `trinity-memory/project/config.json` has a `dashboardUrl`, run the
   `trinity-overview` skill.

4. **Suggest the next move**, based on `doing/`:
   - something in progress → "Continue with: [task name] — say 'start' to proceed."
   - nothing in progress → "No tasks in progress. Say 'start' to begin the next planned task."

5. **Coverage gaps (optional).** If `planned/` is empty, or the user asks about "coverage" or
   "what is not tested", run `trinity-coverage-gap` right away — it answers "where do I begin?"
   without a second request.

## What the user sees

```
Session started — 2026-11-30
In progress (2):  ~ invoice-export · ~ login-smoke
Planned: 14 tasks   Done: 9 tasks
Dashboard opened: <dashboardUrl>
→ Continue with: invoice-export — say "start" to proceed.
```
