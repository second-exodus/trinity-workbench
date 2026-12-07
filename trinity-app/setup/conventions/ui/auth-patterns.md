# Auth Patterns

Ways to sign in during Playwright tests that have proven themselves.

> A general-purpose template: `trinity-install` places it in `trinity-brain/conventions/`.
> Project specifics (the real selectors, routes and so on) can be added to this file.

## Overview

| Pattern | Use it when |
|---------|-------------|
| 1 — storageState | practically always: sign in one time, then every test reuses the session |
| 2 — TOTP / MFA | the app asks for a second factor (Google, Microsoft or another authenticator app) |
| 3 — Login via API | API tests, or when the login screen is slow or awkward to automate |
| 4 — Several roles | the app has roles and permissions (RBAC) |

## 1 — storageState (the default, prefer it)

A separate project `setup` signs in and saves the browser state; the test projects depend on it
and start already signed in.

```typescript
// playwright.config.ts (excerpt)
const config = defineConfig({
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/user.json' },
    },
  ],
});   // end of config
```

```typescript
// tests/auth.setup.ts
import { test as signIn } from '@playwright/test';

const SESSION = 'playwright/.auth/user.json';
const { TEST_USER = '', TEST_PASSWORD = '' } = process.env;

signIn('sign in once', async ({ page }) => {
  await page.goto('/login');   // the login screen
  await page.getByLabel('Email').fill(TEST_USER);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();   // send the form
  await page.waitForURL('/dashboard');   // signed in once the dashboard shows
  await page.context().storageState({ path: SESSION });
});
```

## 2 — TOTP / MFA (second factor)

Needs the package: `npm install otpauth`. The secret comes from `TOTP_SECRET`.

```typescript
import { TOTP } from 'otpauth';

const env = process.env;
const press = (page, name) => page.getByRole('button', { name }).click();

signIn('sign in with a second factor', async ({ page }) => {
  // step 1 and 2: user name, then password (two screens)
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder('Username').fill(env.TEST_USER!);
  await press(page, 'Next');
  await page.getByPlaceholder('Password').fill(env.TEST_PASSWORD!);
  await press(page, /next|login/i);

  // step 3: one-time code derived from the shared secret
  await page.getByPlaceholder(/code|otp/i).fill(new TOTP({ secret: env.TOTP_SECRET! }).generate());
  await press(page, /verify|confirm/i);

  // done when the URL no longer contains "login"
  await page.waitForURL(url => !/login/.test(url.href));
  await page.context().storageState({ path: SESSION });
});
```

## 3 — Login via API (the quickest)

```typescript
signIn('sign in through the API', async ({ request: api }) => {
  const login = await api.post('/api/auth/login', {
    data: { username: env.TEST_USER, password: env.TEST_PASSWORD },
  });
  const { token } = await login.json();   // e.g. for a later Authorization header
  await api.storageState({ path: SESSION });
});
```

## 4 — Several roles (admin, user, guest)

One setup per role, one stored session per role, and each group of tests depends on its role's setup.

```typescript
const sessions = {
  admin: 'playwright/.auth/admin.json',
  user: 'playwright/.auth/user.json',
};

// playwright.config.ts → projects
projects: [
  ...['admin', 'user'].flatMap(role => [
    { name: `setup-${role}`, testMatch: new RegExp(`${role}\\.setup\\.ts`) },
    { name: `${role}-tests`, dependencies: [`setup-${role}`], use: { storageState: sessions[role] } },
  ]),
]
```

## Always in .gitignore

Stored sessions and env files must never be committed:

```gitignore
playwright/.auth/
.env.local
.env
```
