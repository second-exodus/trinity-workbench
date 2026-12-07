# Testing team (template)

This folder is a first sketch of a Trinity team. It belongs in the testing work-area repo in the end.
To move it there:

- put the four agent files into that repo's `agents/`,
- add the `teams` entry below to its `bundle.json`,
- merge the orchestrator text below into `trinity-orchestrate-testing/SKILL.md`.

See [bundle-structure.md, section Agents / Teams](../../../docs/bundle-structure.md#agents) for the
file format and for how each host receives its agents.

## Members

| Agent | Skill it loads | Tools | May write |
|---|---|---|---|
| [test-analyst](test-analyst.md) | `trinity-analyze-project` | read, search, edit, web, Playwright MCP | only the requirements in `trinity-memory/modules/<module>/MODULE.md` |
| [test-writer](test-writer.md) | `trinity-generate-tests` | read, search, edit, bash, Playwright MCP | the test files |
| [test-reviewer](test-reviewer.md) | `trinity-analyze-tests` | read, search | nothing — returns findings |
| [test-healer](test-healer.md) | `trinity-self-heal-tests` | read, search, edit, bash, Playwright MCP | test files, UI tests only |

## Entry for `bundle.json`

```jsonc
"teams": {
  "testing": {
    "members": ["test-analyst", "test-writer", "test-reviewer", "test-healer"],
    "orchestrator": "trinity-orchestrate-testing"
  }
}
```

## Text for the orchestrator skill (`trinity-orchestrate-testing`)

> **Working as a team.** When the testing agents exist in the project (`.claude/agents/test-*.md`
> or `.github/agents/test-*.agent.md`), hand each phase to its agent rather than doing it yourself
> with the skill. Each agent gets the task folder and the module as its brief; wait for its report
> before starting the next phase.
>
> - **Analyse** — `test-analyst`. Not needed when the module's `MODULE.md` already holds
>   requirements and the task leaves the scope as it is.
> - **Write** — `test-writer`, working from those requirements; it runs its own tests.
> - **Review** — `test-reviewer`, on the files the writer listed. Important findings go back to
>   `test-writer` one time; everything else is noted in the task log.
> - **Heal** — `test-healer`, UI only, and only if tests are still red after the review because the
>   UI changed.
>
> The task stays yours: you move its folder, tick Acceptance, keep the log, regenerate the
> taskboard and commit — agents do none of that bookkeeping. Green tests are the condition for done.
>
> If the host has no subagents, or one of the agents is not installed, do that phase inline with its
> skill, the way it worked before.

## Pointing a task at one member

A task may route a single phase to a member directly:

```yaml
---
id: clerk-once
agent: test-writer
skill: trinity-generate-tests   # the phase this task is about
status: planned
---
```
