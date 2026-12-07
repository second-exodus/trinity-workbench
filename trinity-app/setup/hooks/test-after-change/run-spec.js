'use strict';
// Runs the .spec.ts the AI just wrote, in the matching Playwright project (apitests or ui-chromium).
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const file = process.env.TRINITY_FILE || '';
if (!file.endsWith('.spec.ts')) process.exit(0);
const project = file.includes('apitests') ? 'apitests' : 'ui-chromium';
const cwd = path.resolve(file, '../../..');
const r = spawnSync('npx', ['playwright', 'test', file, '--project=' + project, '--reporter=line'], { cwd, encoding: 'utf8', shell: true });
const out = ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/).slice(-10).join('\n');
if (r.status !== 0) { process.stderr.write(out + '\n'); process.exit(1); }
process.stdout.write(out + '\n');
