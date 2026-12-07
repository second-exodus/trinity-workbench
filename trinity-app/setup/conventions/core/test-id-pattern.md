# Test ID Pattern

Every test gets a short, permanent ID. It links the test to its scenario in the spec and lets
`scan-tests.js` tell which planned tests exist and which ran green.

## Format

```
<module>-<area>-<seq>
```

| Part | Meaning |
|------|---------|
| `module` | the module name in lower case, the same as the folder `trinity-memory/modules/<module>/` |
| `area` | what the tests in this group are about — e.g. `get`, `create`, `update`, `delete`, `auth`, `crud`, `search`, `export` |
| `seq` | running number inside the area, always three digits with leading zeros (001, 002, …) |

Some valid IDs:

```
clerk-auth-002
licenses-create-001
licenses-get-001
addresslist-crud-003
trailer-export-001
```

## Putting the ID on a test

The ID goes at the very beginning of the test title, in square brackets. This works the same in
Playwright (UI and API) and in Vitest / Supertest:

```ts
// Playwright
test('[licenses-get-001] GET /api/v1/licenses — list returns 200', async ({ request }) => {

// Vitest / Supertest
it('[licenses-get-001] GET /api/v1/licenses returns 200', async () => {
```

If tools should also read it from the report, record it as an annotation as well (optional):

```ts
test('[licenses-get-001] GET /api/v1/licenses — list returns 200', async ({ request }) => {
  test.info().annotations.push({ description: 'licenses-get-001', type: 'testId' });
  // …
});
```

## Rules for IDs

- An ID is given when the test is written and stays the same from then on.
- Each `test()` or `it()` has its own ID; two tests never share one.
- The IDs in the test file and those in the spec's "Expected Test IDs" table are identical,
  character for character.
- Splitting one test into several means new numbers for each part — the old ID is not reused.
- Numbering restarts in every area: `licenses-get-001` and `licenses-create-001` are two
  separate tests.

## Link to the spec

A spec file (`modules/<module>/<type>.md`) always has a section "Expected Test IDs". It is the
reference list; `scan-tests.js` checks the implemented tests against it.

```markdown
## Expected Test IDs
| ID | Area | What it checks |
|----|------|-------------|
| licenses-create-001 | create | Create a new license |
| licenses-get-001 | get | List every license |
| licenses-get-002 | get | Fetch one license by its ID |
```

## Verified behaviour

When a run has passed, `scan-tests.js` adds a row per green test to
`trinity-memory/tests/verified-behavior.md`, for example:

```markdown
| licenses-get-001 | 2026-05-29 | green | GET /api/v1/licenses returns 200 |
```
