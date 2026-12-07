---
name: trinity-baseline
description: Baseline and stock-taking of a project — what the AI needs to work well, and for a project that is already full, how much work it is to make it trinity-ready (differences between files, docs to link, own skills and agents, rules, module cards). Reads only; decisions stay with the person. Triggered by "baseline", "take stock", "how trinity-ready is this project", "what is the AI missing", "/trinity-baseline".
category: ops
---

# Skill: trinity-baseline

## Goal
Show the Baseline and take stock of the project, then go deeper than Trinity's file check can: read the prose of the
instruction files and docs and add what only a reader finds. **Change no file in the project.** What to do becomes a
finding or a task; the person decides.

## Steps

### 1. The file check
With the Trinity MCP: `trinity_baseline { do: "run" }` (writes `trinity-memory/project/baseline.md`).
Without it: `node trinity-workbench/trinity.js baseline bestand`, then read `trinity-memory/project/baseline.md`.

Tell the person in two or three lines: the per cent now and after the tasks, how many tasks, who does them,
every **difference between files** (the same thing said differently, e.g. `CLAUDE.md` says Jest,
`package.json` runs `node --test`) and every **empty part of the workbench** (group `fill`: project description
fields, architecture, rule sets, conventions, tasks, artifacts that are still empty although the project has what
fills them). A workbench that only looks done is the most common gap: name each empty part with its way to fill it.

### 2. Deeper (reading only)
Read the instruction files (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`, `.cursor/rules/`) and the docs.
Look for:
- rules that stand in only one AI file (another AI never sees them) → `group: "rules"`
- two files that say the same thing differently, also in prose → `group: "diff"`, name both places as `path:line`
- docs that explain something the Baseline misses (architecture, glossary, setup) → `group: "docs"`
- own agents or skills that match a Trinity role (reviewer, tester, planner) → `group: "foreign"`

Add each one: `trinity_baseline { do: "find", finding: { group, title, job, paths, who, size } }`
(`who`: ai · review · you; `size`: S one file or one decision · M several files · L many folders).
Write `title` and `job` in the project's work language. Without the MCP: list the findings for the person instead.

### 3. Hand over
Name what the person decides (for each difference: which one holds). Never pick for them.
Tasks are created in the workbench (Baseline page) or with `trinity_baseline { do: "tasks", ids: [...] }` when the
person says so; a decided difference: `trinity_baseline { do: "pick", topic, say }`.

## Rules
- Never change a file of the project in this skill; never decide a difference yourself.
- No guesses: every finding names its files (`path:line` where there is a line).
- Never estimate hours; size is S, M or L.
