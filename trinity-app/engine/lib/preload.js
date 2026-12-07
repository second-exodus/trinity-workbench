'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * The modules the workbench page needs at start, as <link rel="modulepreload"> lines for its index.html.
 * Without them the browser finds the imports level by level (main.js → its imports → theirs …, six levels,
 * ~300 files) and waits for each level before it asks for the next. With them it asks for all at once.
 *
 * Only static imports count (import … from '…', export … from '…'); import('…') stays lazy. A bare name is
 * looked up in the page's import map. The list is made again when a module changed (size or time).
 */

const IMPORT = /(?:^|[;\n}])\s*(?:import|export)\s+(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]/g;
let cache = { key: '', list: [] };

function importMap(html) {
  const m = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html);
  try { return (m && JSON.parse(m[1]).imports) || {}; } catch { return {}; }
}

/** The modules reachable from the entry, in the order they are found (the entry first). */
function graph(dir, entry, map) {
  const seen = new Set(), queue = [path.join(dir, entry)], out = [];
  const resolve = (from, spec) => {
    if (map[spec]) return path.resolve(dir, map[spec]);
    if (spec.startsWith('./') || spec.startsWith('../')) return path.resolve(path.dirname(from), spec);
    return null;   // an address or a name the map does not know: the browser handles it
  };
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    let src;
    try { src = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (!f.startsWith(dir + path.sep)) continue;   // never outside the app's folder
    out.push(f);
    for (const m of src.matchAll(IMPORT)) {
      const r = resolve(f, m[1]);
      if (r && !seen.has(r)) queue.push(r);
    }
  }
  return out;
}

/** The index.html with the preload lines before its first module script; unchanged when it has none. */
function withPreload(html, dir, entry = 'main.js') {
  const at = html.indexOf('<script type="module"');
  if (at < 0) return html;
  const map = importMap(html);
  // cheap check first: the list is made again only when a module of the last list changed
  const key = cache.list.map(f => { try { const s = fs.statSync(f); return s.size + ':' + s.mtimeMs; } catch { return '-'; } }).join('|');
  if (!cache.list.length || key !== cache.key || cache.dir !== dir) {
    const list = graph(dir, entry, map);
    cache = { dir, list, key: list.map(f => { const s = fs.statSync(f); return s.size + ':' + s.mtimeMs; }).join('|') };
  }
  const links = cache.list.map(f => `<link rel="modulepreload" href="./${path.relative(dir, f).split(path.sep).map(encodeURIComponent).join('/')}">`).join('\n');
  return html.slice(0, at) + links + '\n' + html.slice(at);
}

module.exports = { withPreload, graph };
