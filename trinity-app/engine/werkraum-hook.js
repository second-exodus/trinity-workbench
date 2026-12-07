#!/usr/bin/env node
'use strict';

// Compatibility shim: this hook was renamed to engine/workroom-hook.js when file names went English
// (2026-11-27, docs/sprache.md step 3). Consoles started before that update still point here.
require('./workroom-hook.js');
