---
module: {{MODUL}}
test-type: api
status: draft
source-tests:
  - external/api-tests/tests/api/{{MODUL}}/{{METHOD}}.test.ts
verified-behavior-source: external/api-tests/AGENTS.md
---

# API Spec: `{{MODUL}}`

> **What it covers:** every endpoint below `{{BASE_PATH}}`. Tests are generated from this spec
> and from nothing else — they do not go beyond it.
>
> **Where it comes from:** the mining repo `external/api-tests` (built from Swagger; the verified
> behaviour is taken from that repo's AGENTS.md).

## Scope: what gets tested

- [ ] `{{HTTP_METHOD}} {{BASE_PATH}}` — TODO: what the call does, in a few words
- ⛔ TODO — **missing from Swagger**; keep or drop this line as appropriate

## Endpoints

| Method | Path | OperationId | Swagger tag | Auth |
|--------|------|-------------|-----|------|
| {{HTTP_METHOD}} | `{{BASE_PATH}}` | `{{OPERATION_ID}}` | {{SWAGGER_TAG}} | needs a Bearer token |

<!-- One row per further endpoint. Note query and path parameters here as well. -->

## Verified Behavior

Taken from the mining repo's AGENTS.md and the code in `{{MODUL}}/{{METHOD}}.test.ts`.

| Mode | Status expected | About the body |
|------|-----------------|----------------|
| `master` | **TODO** | TODO: body |
| `tenant01` | **TODO** | TODO: body |

<!-- The two modes may answer the same or differently — licenses, for example, gives 200 in tenant01 but 404 in master. -->

## Response body

**Type in Swagger:** `{{RESPONSE_TYPE}}`

**Fields known so far:**

```jsonc
{
  // TODO: list the fields — from the Swagger stub and from what the API actually returned
}
```

A field that is not listed in the spec gets no assertion.

## Lifecycle

<!-- Keep the pattern that fits and delete the other one. -->

**Read-only:** the endpoint is only read — nothing is created, changed or deleted. The tests are
plain GET checks, need no setup or teardown and no isolation from each other.

<!-- or -->

**Full CRUD:** the `test.step`s run in the order cleanup (when needed) → create → validate → delete.
Cleanup belongs in `afterAll`; create, validate and delete go into `beforeAll`/`afterAll` or into a step.

## Authentication

| What | How |
|------|-----|
| Bearer token | env var `TOKEN`, filled by `global-setup` |
| Base URL | env var `BASE_URL` |
| Allowed modes | TODO: which of `master`, `tenant01` |
| Tags | the suite is tagged `@master @tenant01`; `utils.onlyFor(...)` skips modes that do not apply |

## Edge cases and quirks

1. TODO — oddities already known from AGENTS.md or the source code

## Expected test IDs

> IDs look like `<module>-<http-method>-<seq>`, e.g. `licenses-get-001`; the number counts up per
> module and method.

| Test ID | What it checks |
|---|---|
| `{{MODUL}}-{{METHOD_SHORT}}-001` | TODO: what the test proves |
| `{{MODUL}}-{{METHOD_SHORT}}-002` | TODO: what the test proves |

## Anti-patterns specific to this module

- ❌ TODO — for example, assertions on values that differ between environments
- ❌ No home-made service class — the generated `{{SWAGGER_TAG}}Service` (Swagger-gen) is the one to use

## Open questions (to discuss)

- [ ] TODO — unresolved points from AGENTS.md or the source repo

## Appendix: source artifacts

| What | Path in the mining repo |
|------|-------------------------|
| Test | `external/api-tests/tests/api/{{MODUL}}/{{METHOD}}.test.ts` |
| Service (generated) | `external/api-tests/tests/api/services/{{MODUL}}.service.ts` |
| Types (generated) | `external/api-tests/tests/api/types/{{MODUL}}.types.ts` |
| Notes on verified behaviour | `external/api-tests/AGENTS.md` |
| Fixture / API client | `external/api-tests/fixtures/api.fixture.ts` |
| Mode handling | `external/api-tests/utils/testMode.ts` |
