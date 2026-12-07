#!/usr/bin/env node
'use strict';

/**
 * check-ui.js — does the workbench UI take every color from the theme?
 *
 *   node trinity.js check-ui
 *
 * Exit code 1 when a hex / rgb() / hsl() value appears in ui/app outside themes/.
 */

const path = require('node:path');
const { scan } = require('./lib/ui-colors');

const dir = path.join(__dirname, '..', 'ui', 'app');
const hits = scan(dir);
for (const h of hits) console.log(`✗ ${h.file}:${h.line}  ${h.text.slice(0, 100)}`);
console.log(hits.length ? `\n${hits.length} color value(s) outside themes/ — use a token like var(--accent).` : '✓ ui/app: all colors come from themes/');
process.exit(hits.length ? 1 : 0);
