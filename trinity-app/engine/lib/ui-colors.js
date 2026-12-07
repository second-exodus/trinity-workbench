'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Colors come from one source: themes/<name>.json. Anywhere else in the workbench UI a
 * color value is a bug — it would ignore light/dark and every custom template.
 * Returns [{ file, line, text }] for every hex / rgb() / hsl() literal outside themes/.
 * Tool logos (logos/) keep their brand colors on purpose and are not scanned.
 */

const SKIP = new Set(['vendor', 'themes', 'fonts', 'logos']);
const LITERAL = /#[0-9a-fA-F]{3,8}(?![\w-])|\b(?:rgba?|hsla?)\(\s*\d/;

function scan(dir) {
  const hits = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p); continue; }
      if (!/\.(js|css|html)$/.test(e.name)) continue;
      fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((text, i) => {
        if (LITERAL.test(text)) hits.push({ file: path.relative(dir, p), line: i + 1, text: text.trim() });
      });
    }
  };
  walk(dir);
  return hits;
}

module.exports = { scan, LITERAL };
