# Specification: [Module Name]

> What the AI assistant tests in this module is decided here. As long as this file exists, the
> assistant sticks to it and does not test beyond it.

## Scope: what gets tested

Tick a scenario once it is covered. Mark anything that must stay untested with ⛔ and a reason.

- [ ] Scenario 1 (for example: add an entry)
- [ ] Scenario 2 (for example: change an entry)
- [ ] Scenario 3 (for example: remove an entry)
- ⛔ Scenario X — **not to be tested** (reason, e.g. the feature is still being built)

## Priorities

| Priority | Scenario | Why |
|----------|----------|-----|
| P1 | Scenario 1 | the main path — must work |
| P2 | Scenario 2 | matters, but is not critical |
| P3 | Scenario 3 | good to have |

## Test data

```
NAME_PREFIX = "Test-[Module]-"      # every name the tests create starts with this
TESTMAIL    = "qa@example.com"
```

## Anti-patterns specific to this module

> These come on top of the general anti-patterns in the project instructions.

- ❌ Element ID `#xyz` is not a reliable hook — it changes from release to release
- ❌ `waitForTimeout` is off limits — wait with `waitForLoadState('networkidle')`

## Specifics / Notes

- e.g. "the folder name has spaces in it — quote it in paths"

## Open questions (to discuss)

- [ ] To clarify with the team: …

## Expected Test IDs

> IDs look like `<module>-<area>-<seq>`; the area groups tests by what they do (navigate, create,
> edit, delete, search, …). Details: `trinity-brain/conventions/core/test-id-pattern.md`.

| ID | Area | What it checks |
|---|---|---|
| `[module]-create-001` | create | TODO: what the test proves |
| `[module]-navigate-001` | navigate | TODO: what the test proves |

`scan-tests.js` holds this table against the titles of the written tests and reports what is missing.

## Taskboard entries (derived from this spec)

> `init-project.js` takes this section over into the taskboard.

```
- [ ] **[Module]**: Scenario 1 — <short title>
- [ ] **[Module]**: Scenario 2 — <short title>
```
