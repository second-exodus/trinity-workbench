# API Test Patterns

> The binding convention for every API test in this project. It grew out of the
> `pilot-transfer-licenses` work and the bulk tests transferred after it.
> `trinity-generate-tests` writes tests along these lines, so new tests should read like the existing ones.

## Contents

1. File names · 2. Header comment · 3. Imports · 4. Endpoints from Service.BASE_PATH ·
5. Modes and onlyFor · 6. Test IDs · 7. Checking responses ·
8. Named assertion helpers · 9. Debug output · 10. HTTPS and certificates

## 1. File names

The extension tells you how far a test is:

- **`.spec.ts`** — still being worked on; debug output may be switched on; not part of CI yet.
- **`.test.ts`** — finished; committed and run in CI.

When a `.spec.ts` has become stable, rename it to `.test.ts` and comment its debug calls out.

Location: `tests/api/<module>/<variant>.test.ts`, for instance

```
tests/api/licenses/get-master.test.ts       variant: GET in master mode
tests/api/licenses/get-tenant01.test.ts     variant: GET in tenant01 mode
tests/api/changelog/config.test.ts          variant: the config sub-path
```

## 2. Header comment

A test file opens with a short comment that says what it covers:

```typescript
/*
  /api/v1/<module>/<sub-path>
  Method: GET / POST / PUT / DELETE
  Mode: master | tenant01
  Expected behavior: <in one line> (details: modules/<module>/api.md)
  Spec file: trinity-memory/modules/<module>/api.md
*/
```

A `.spec.ts` also names where it came from: `Source: external/api-tests/...`

## 3. Imports

Four imports, always in this order — fixture, services, types, utils:

```typescript
import { expect, test } from '@fixtures/api.fixture';
import { <Module>Service } from '@services';                       // generated from Swagger
import type { <Module>_<Operation>Response } from '@api-types';    // response types
import * as utils from '@utils';                                   // onlyFor and other helpers
```

`test` and `expect` come from `@fixtures/api.fixture`, never straight from `@playwright/test`.

## 4. Endpoints from Service.BASE_PATH

The test body contains no path written out as a string. The service class is generated from the
Swagger definition and is the one place where paths live:

```typescript
const listUrl = SomeService.BASE_PATH;                // e.g. '/api/v1/licenses'
const configUrl = `${SomeService.BASE_PATH}/config`;  // a path below it
```

## 5. Modes and onlyFor

Tests run in a mode (`master`, `tenant01`, …). Each `test.describe` names its mode as an `@` tag and
starts with the matching guard:

```typescript
for (const mode of ['master', 'tenant01'] as const) {
  test.describe(`@${mode}`, () => {
    utils.onlyFor(mode);
    // tests for this mode …
  });
}
```

`utils.onlyFor(...)` skips the whole block when the current run is in another mode. **Never leave
it out** — without it the tests run against the wrong context.

Even when both modes answer the same way, there are two blocks, each with its own `onlyFor`. Code
shared between modes always sits behind a mode guard.

## 6. Test IDs

The test title starts with an ID in square brackets:

```typescript
test(`[licenses-get-001] GET ${listUrl} -> 200 + LicenseEndDate in future (tenant01)`, ...);
```

Format `[<module>-<http-method-short>-<seq>]`:

| Part | Value |
|------|-------|
| `<module>` | module name in lower case, the same as the folder |
| `<http-method-short>` | one of `get`, `post`, `put`, `del`, `patch` |
| `<seq>` | three digits, counted per module and method, beginning with `001` |

An ID is unique. When a test exists for master and for tenant01, each copy has its own ID.

## 7. Checking responses

At minimum, check the status:

```typescript
const res = await api.get(listUrl);
expect(res.status()).toBe(200);
```

To check the body as well, cast it to the generated response type:

```typescript
const res = await api.get(listUrl);
expect(res.status()).toBe(200);
const body = (await res.json()) as SomeResponseType;
expect(body.FieldName).toBeTruthy();
```

For an expected error, assert the status and leave the test straight away:

```typescript
const res = await api.get(listUrl);
expect(res.status()).toBe(404);
return; // nothing is read from an error response
```

Rule: after an expected error status comes `return` — the body is not parsed.

## 8. Named assertion helpers

A check that takes more than one line (date logic, array contents, …) becomes a named function:

```typescript
function expectLicenseEndDateInFuture(body: License_GetLicenseResponse) {
  const raw = body.LicenseEndDate;
  expect(raw, 'LicenseEndDate is missing').toBeTruthy();
  const when = new Date(String(raw)).getTime();
  expect(Number.isNaN(when), `LicenseEndDate cannot be parsed: ${raw}`).toBe(false);
  expect(when).toBeGreaterThan(Date.now());
}
```

Such helpers sit in the test file itself, right after the imports and before the first
`test.describe` — not in a shared utility file. Keeping them next to the tests makes them easier to read.

## 9. Debug output — only in a `.spec.ts`

While a test is being transferred or built, it may print the body:

```typescript
// allowed in a .spec.ts
const body = await res.json();
console.log('DEBUG response', JSON.stringify(body, null, 2));
```

Before the rename to `.test.ts`, every `console.log` is commented out. Those commented lines may
stay in the `.test.ts` — they show what was looked into.

## 10. HTTPS and certificates

The test environments run with self-signed certificates. The fixture already sets
`ignoreHTTPSErrors: true`; a test does **not** change or repeat that setting.

## Related conventions

- [auth-patterns.md](auth-patterns.md) — tokens, login, fixture setup
- [test-quality-rules.md](test-quality-rules.md) — the general quality rules, including the API rules A1–A3
