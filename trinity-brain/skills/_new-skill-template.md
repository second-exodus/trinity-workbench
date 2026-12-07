---
# Front matter of a skill (tagging by test type, phase 1 — see the skill-test-type-tagging task)
# category: one of workflow, generation, analysis, healing, coverage, specs, ops, feedback
# test-types: [ui|api|*]   (* means cross-cutting: the skill is always included)
---

# Skill: <skill-name>

## Goal
In a single sentence: what does the user get out of this skill?

## Output

Which kinds of output the skill creates (the kinds are listed under "Skill Output Taxonomy" in CLAUDE.md):

| Kind | What it is | Where it goes |
|------|------------|---------------|
| 1 — Primary artifact | _(when it applies)_ | `./tests/...` or `./playwright.config.ts` |
| 2 — State | _(when it applies)_ | `trinity-memory/<area>/` |
| 3 — Run log | _(when it applies)_ | `trinity-memory/skill-output/<skill>/YYYY-MM-DD_*.md` |

## Steps

### 1. <first step>
<what to do>

### 2. <next step>
<what to do>

## Rules

- <a rule that always applies>

## Stop conditions
Pause and check back with the user if:
- <situation>
