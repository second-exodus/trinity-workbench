/**
 * A single sign-in that happens before the first test.
 *
 * trinity-install renders this file from its template, trinity-app/setup/global-setup.template.ts.
 *
 * It signs the test account in and stores the browser state in playwright/.auth/user.json.
 * The projects in playwright.config.ts hang off it via `dependencies: ['setup']` and
 * start with that storageState.
 *
 * Only one way of signing in is active (A); B and C are commented-out alternatives.
 * trinity-install asks which method the app uses and can put the matching way in when rendering.
 */

import { expect, test as setup } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

const STATE_FILE = 'playwright/.auth/user.json';

/** Credentials from the environment; without them the run makes no sense. */
function credentials(): { user: string; pass: string } {
  const { TEST_USER: user, TEST_PASSWORD: pass } = process.env;
  if (!user || !pass) throw new Error('TEST_USER / TEST_PASSWORD are missing (template: .env.example)');
  return { user, pass };
}

setup('authenticate', async ({ page, request: api }) => {
  const { user, pass } = credentials();
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });

  // == A: sign in through the login page (the default) ==
  await page.goto('/');
  const nameField = page.getByLabel(/e-?mail|user|benutzer/i);
  const passField = page.getByLabel(/passwort|password/i);
  const submit = page.getByRole('button', { name: /anmelden|login|sign in/i });
  await nameField.fill(user);
  await passField.fill(pass);
  await submit.click();
  // once the browser has left the login URL, the sign-in counts as done
  await expect(page, 'still on the login page').not.toHaveURL(/login/i);
  await page.context().storageState({ path: STATE_FILE });

  // == B: sign in straight through the API (quicker, when there is an endpoint for it) ==
  // const login = await api.post('/api/auth/login', { data: { user, pass } });
  // expect(login.ok()).toBeTruthy();
  // const { token } = await login.json();
  // const origin = process.env.BASE_URL!;
  // fs.writeFileSync(STATE_FILE, JSON.stringify({ origins: [{ origin, localStorage: [{ name: 'token', value: token }] }] }));

  // == C: Azure AD with the ROPC flow ==
  // const tokenUrl = `https://login.microsoftonline.com/${process.env.TENANT_ID}/oauth2/v2.0/token`;
  // const aad = await api.post(tokenUrl, {
  //   form: {
  //     grant_type: 'password', username: user, password: pass,
  //     client_id: process.env.CLIENT_ID!, scope: process.env.AAD_SCOPE!,
  //   },
  // });
  // const { access_token } = await aad.json();
  // fs.writeFileSync(STATE_FILE, JSON.stringify({ token: access_token }));
});
