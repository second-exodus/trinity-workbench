/**
 * Playwright-Konfiguration des Projekts {{PROJECT_NAME}}.
 *
 * Entsteht beim Setup (trinity-install) mit render-template.js aus der Vorlage
 * trinity-app/setup/playwright.config.template.ts. Eingesetzte Werte:
 *   {{PROJECT_NAME}}      Projektname (Reporter)
 *   {{BASE_URL}}          Start-URL der UI-Tests, ENV BASE_URL hat Vorrang
 *   {{BACKEND_API_BASE}}  Start-URL des Projekts apitests, ENV API_BASE_URL hat Vorrang
 *
 * Nicht entfernen: den json-Reporter. `trinity-feedback-loop` wertet
 * test-results/results.json aus und laeuft ohne diese Datei ins Leere.
 */

import { defineConfig, devices, type Project } from '@playwright/test';

/** Gespeicherte Anmeldung aus global-setup (Projekt "setup"). */
const LOGIN_STATE = 'playwright/.auth/user.json';
const UI_SPECS = /uitests\/.*\.spec\.ts$/;
const API_SPECS = /apitests\/.*\.spec\.ts$/;

/** Ein UI-Projekt je Browser: angemeldet, laeuft nach "setup". */
function browserProject(name: string, device: string): Project {
  return {
    name,
    testMatch: UI_SPECS,
    dependencies: ['setup'],
    use: { ...devices[device], storageState: LOGIN_STATE },
  };
}

const onCi = Boolean(process.env.CI);
const SECOND = 1000;
const RESULTS = 'test-results';

const config = defineConfig({
  testDir: './',
  // nacheinander, nicht parallel
  fullyParallel: false,
  workers: 1,
  retries: onCi ? 1 : 0,
  timeout: 60 * SECOND,
  expect: { timeout: 10 * SECOND },

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['junit', { outputFile: `${RESULTS}/junit.xml` }],
    // fester Pfad: trinity-feedback-loop liest genau diese Datei
    ['json', { outputFile: 'test-results/results.json', }],
  ],

  use: {
    baseURL: process.env.BASE_URL ?? '{{BASE_URL}}',
    actionTimeout: 15 * SECOND,
    navigationTimeout: 30 * SECOND,
    trace: 'on-first-retry',            // Spur nur beim Wiederholungslauf
    video: 'retain-on-failure',         // Videos und Bilder nur von roten Tests
    screenshot: 'only-on-failure',      // nur bei Fehlschlag
  },

  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts$/ },
    browserProject('ui-chromium', 'Desktop Chrome'),
    browserProject('ui-firefox', 'Desktop Firefox'),
    browserProject('webkit', 'Desktop Safari'),
    {
      name: 'apitests',
      testMatch: API_SPECS,
      use: { baseURL: process.env.API_BASE_URL || '{{BACKEND_API_BASE}}' },
    },
  ],
});

export default config;
