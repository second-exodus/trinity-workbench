# API Auth Patterns

How Playwright API tests get authenticated. API tests run without a browser, so there is no
storageState here.

> A general-purpose template: `trinity-install` places it in `trinity-brain/conventions/`.
> Signing in through the browser (storageState, login screen) is covered in `ui/auth-patterns.md`.

## 1 — One token from global-setup, handed out by a fixture (the default)

The token is fetched a single time in `global-setup.ts`. A fixture then builds a request context
that sends it with every call, so no test ever logs in on its own. Use this for all API tests.

```typescript
// global-setup.ts
export default async function fetchToken() {
  const { BASE_URL, TEST_USER, TEST_PASSWORD } = process.env;
  const login = await request.post(`${BASE_URL}/api/auth/login`, {
    data: { username: TEST_USER, password: TEST_PASSWORD },
    ignoreHTTPSErrors: true,
  });
  // every worker reads the token from the environment
  process.env.TOKEN = (await login.json()).Token;
}
```

```typescript
// fixtures/api.fixture.ts — the context every API test receives as `api`
type Api = { api: APIRequestContext };
export const test = base.extend<Api>({
  api: async ({}, provide) => {
    const env = process.env;
    const context = await request.newContext({
      ignoreHTTPSErrors: true,
      baseURL: env.BASE_URL,
      extraHTTPHeaders: { Authorization: 'Bearer ' + env.TOKEN },
    });
    await provide(context);
    await context.dispose();   // clean up after the test
  },
});
```

## 2 — One token per role

For permission tests the API is called as different users (say an admin and a normal user).
Fetch one token per role and offer one context per role.

```typescript
// global-setup.ts
for (const [role, user, pass] of [['ADMIN', ADMIN_USER, ADMIN_PASS], ['USER', REGULAR_USER, REGULAR_PASS]]) {
  process.env[`TOKEN_${role}`] = await login(user, pass);   // → TOKEN_ADMIN, TOKEN_USER
}
```

```typescript
// the fixture offers one context per role
type Roles = { adminApi: APIRequestContext; userApi: APIRequestContext };
const test = base.extend<Roles>({
  adminApi: async ({}, provide) => provide(await makeContext(process.env.TOKEN_ADMIN!)),
  userApi: async ({}, provide) => provide(await makeContext(process.env.TOKEN_USER!)),
});
```

## What `.env` needs

Only the address and the account — tokens are created while the tests run and never belong in `.env`.

```env
BASE_URL=https://api.example.test
TEST_USER=qa-user@example.test
TEST_PASSWORD=secret
```

## Always in .gitignore

```gitignore
playwright/.auth/
.env.local
.env
```
