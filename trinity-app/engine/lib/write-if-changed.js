'use strict';

const fs = require('node:fs');
const path = require('node:path');
const normalize = text => text.replace(/\r\n/g, '\n');

/** Preserve existing line endings and leave identical generated files untouched. */
function writeIfChanged(file, text) {
  let before = null;
  try { before = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const next = normalize(text);
  if (before !== null && normalize(before) === next) return false;
  const eol = before && before.includes('\r\n') ? '\r\n' : '\n';
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, next.replace(/\n/g, eol), 'utf8');
  return true;
}

module.exports = { writeIfChanged };
