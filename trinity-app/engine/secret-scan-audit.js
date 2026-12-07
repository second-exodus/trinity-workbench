#!/usr/bin/env node
'use strict';
// Read-only countercheck: treat every indexed line as newly added; never print secret values.
const { execFileSync } = require('node:child_process');
const C = require('./lib/commit-checks');
const root = process.argv[2] || process.cwd();
const started = performance.now();
const empty = execFileSync('git', ['hash-object', '-t', 'tree', '--stdin'], { cwd: root, input: '', windowsHide: true }).toString().trim();
const blobs = C.indexBlobs(root, process.env, empty);
const findings = C.scan(blobs);
console.log(JSON.stringify({ files: blobs.filter(b => b.changed).length, milliseconds: Math.round(performance.now() - started), findings }, null, 2));
