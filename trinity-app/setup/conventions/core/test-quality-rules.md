# Test Quality Rules

This file is the rule catalogue behind the `trinity-analyze-tests` skill. The skill does not carry
its own list: on every run it reads the tables below and checks each test against them. A rule
added here is therefore picked up automatically the next time the skill runs.

**Helper names.** During setup, `trinity-install` fills in `{{LOGIN_HELPER}}`, `{{LANG_HELPER}}`,
`{{DATE_HELPER}}` and `{{API_TOKEN_HELPER}}` with the project's real function names. Where a project
has no such helper, delete the rule line in question or leave the name blank.

Severity levels are explained at the end of the file.

## Structure rules

| ID | Rule | Severity |
|----|------|----------|
| S1 | A CRUD module always has the three files `a-create`, `b-edit` and `c-delete` | Critical |
| S2 | Create tests leave their data in place; removing it happens in `c-delete` and nowhere else | Critical |
| S3 | Files are named `a-create`, `b-edit`, `c-delete` or `visibility` — nothing else | High |
| S4 | A module that has permissions also has a `visibility.spec.ts` | High |
| S5 | Each test file belongs to a module; no orphans | Medium |

## Code quality

| ID | Rule | Severity |
|----|------|----------|
| C1 | `page.waitForTimeout()` is not used; wait with `waitForLoadState('networkidle')` or on a concrete condition | Critical |
| C2 | Test data names are generated (via `{{DATE_HELPER}}` or an own date helper), never fixed strings | Critical |
| C3 | Credentials never appear in code; they come from `process.env` | Critical |
| C4 | Login goes through `{{LOGIN_HELPER}}`; tests do not rebuild the login themselves | Critical |
| C5 | UI tests call `{{LANG_HELPER}}` first when the app has more than one language | High |
| C6 | `test.only()` only together with a `// TODO` comment | High |
| C7 | A commented-out test block needs a comment saying why | Medium |

## Selector quality

| ID | Rule | Severity |
|----|------|----------|
| Q1 | Selectors follow the order `getByRole` > `getByLabel` > `getByPlaceholder` > `getByText` > `getByTestId` > CSS | High |
| Q2 | Brittle CSS such as `:nth-child()` or `.class > div` is avoided | High |
| Q3 | Position selectors (`nth(0)`) only with a comment giving the reason | Medium |
| Q4 | XPath is not used | Medium |

## Validation

| ID | Rule | Severity |
|----|------|----------|
| V1 | The last step of a test is an assertion — `expect(...).toBeVisible()` or something with the same meaning | Critical |
| V2 | An API test asserts the status code: `expect(response.status()).toBe(<code>)` | Critical |
| V3 | An API test checks the mandatory body fields with `.toBeDefined()` | High |
| V4 | No assertion without content, e.g. an empty `expect()` or `expect(true).toBe(true)` | High |

## Coverage

| ID | Rule | Severity |
|----|------|----------|
| X1 | Taskboard says `[x]`, yet the test file is missing | Critical |
| X2 | The test file is there, yet the taskboard still says `[ ]` | High |
| X3 | A module on the taskboard has no test at all | High |
| X4 | An API endpoint exists without any API test for it | Medium |

## API tests (specific)

| ID | Rule | Severity |
|----|------|----------|
| A1 | Each API test carries a mode tag (`@master` / `@tenant01`) in its `test.describe` title and is guarded by `utils.onlyFor()` | Critical |
| A2 | After asserting an expected error status (4xx/5xx) the test `return`s at once — the body of an error is not parsed | High |
| A3 | Endpoint paths are not typed into the test; they come from `<Module>Service.BASE_PATH` or a path built on it | High |

## Severity legend

| Level | What it means |
|-------|---------------|
| Critical | Fix right away — the tests cannot be trusted until it is fixed |
| High | Fix soon — makes the tests break more easily |
| Medium | Worth doing — keeps the tests easier to maintain |
