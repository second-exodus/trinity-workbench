'use strict';

const path = require('node:path');

const { paths } = require('./paths.js');
const siblings = require('./siblings');

/**
 * The sibling repos' libraries in Memory › Artifacts (2026-11-24). A unit of the company keeps each kind of content in
 * one repo: designs in <unit>-design, marketing in <unit>-marketing, user docs in <unit>-docs; the core repo holds
 * code, brain, tech docs and tests. So the core gets no copies of design artifacts: its library shows the siblings'
 * libraries (place.yaml `siblings:`), read only, grouped by sibling. Where a sibling lies on this computer says the one
 * finder for neighbour repos, lib/siblings.js (docs/nachbar-repos.md: the person's entries in ~/.trinity/repos.json,
 * next to an entry, next to the project; only a folder whose place.yaml names the repo; never the project itself); one
 * that is not here shows as its GitHub link.
 *
 * Nothing here writes into a sibling: its library is read with its own settings through assets.look() (no folder is
 * moved there), its files and pages are served by the same checks as the project's own. An asset of a sibling is
 * addressed as @<name>/<path in its workbench> (file, folder).
 */

const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const prefix = (name, p) => `@${name}/${p}`;

/** The siblings of the same unit, as the library shows them: [{ name, label, url, dir, how, workbench, pageBase }]. */
function list(root) {
  return siblings.list(root).filter(s => s.group === 'sibling').map(s => {
    let pageBase = '';
    if (s.workbench) { try { pageBase = paths(s.workbench).fromHost; } catch { pageBase = ''; } }
    return { name: s.name, label: s.about || '', url: s.url || '', dir: s.dir || '', how: s.via || '', workbench: s.workbench || '', pageBase };
  });
}

/** One sibling that lies here with a workbench, by name, else null. */
function found(root, name) {
  if (!NAME.test(String(name || ''))) return null;
  const s = list(root).find(x => x.name === name);
  return s && s.workbench ? s : null;
}

/** @<name>/<path> → { sib, rest } for a sibling that lies here with a workbench, else null. */
function address(root, p) {
  const m = /^@([^/\\]+)\/(.+)$/.exec(String(p || ''));
  const sib = m ? found(root, m[1]) : null;
  return sib ? { sib, rest: m[2] } : null;
}

/**
 * The siblings' libraries, read only: { siblings: [{ name, label, url, dir, how, workbench (bool), pageBase, count,
 * roots, error? }], assets: [… with file/folder as @<name>/…, sibling: <name>], roots, containers }.
 */
function libraries(root) {
  const assets = require('./assets');
  const out = { siblings: [], assets: [], roots: [], containers: [] };
  for (const s of list(root)) {
    const info = { name: s.name, label: s.label, url: s.url, dir: s.dir, how: s.how, workbench: !!s.workbench, pageBase: s.pageBase, count: 0, roots: [] };
    if (s.workbench) {
      try {
        assets.look(s.workbench, () => {
          const items = assets.list(s.workbench), tops = assets.roots(s.workbench), boxes = assets.containers(s.workbench);
          // only the folders that hold something: an empty docs or tasks folder of a sibling says nothing here
          info.roots = tops.filter(f => items.some(a => a.folder === f || String(a.folder || '').startsWith(f + '/'))).map(f => prefix(s.name, f));
          info.count = items.length;
          out.assets.push(...items.map(a => ({ ...a, file: prefix(s.name, a.file), folder: prefix(s.name, a.folder || ''), sibling: s.name, inbox: false, inboxUntil: undefined, used: [] })));
          out.containers.push(...boxes.map(b => ({ ...b, folder: prefix(s.name, b.folder), sibling: s.name })));
        });
      } catch (e) { info.error = String((e && e.message) || e); }
    }
    out.roots.push(...info.roots);
    out.siblings.push(info);
  }
  return out;
}

/** A sibling's file for the file route (@<name>/<path>): its own checks, read only. → abs | null */
function fileFor(root, p) {
  const a = address(root, p);
  if (!a) return null;
  const assets = require('./assets');
  return assets.look(a.sib.workbench, () => assets.fileFor(a.sib.workbench, a.rest));
}
/** A sibling's page or page part by its path from the sibling's start folder. → { abs, base, file } | null */
function pagePart(root, name, rel, parts) {
  const sib = found(root, name);
  if (!sib) return null;
  const assets = require('./assets');
  return assets.look(sib.workbench, () => assets.pagePart(sib.workbench, rel, parts));
}
/** Where git knows a sibling's file (versions are read there, never written). → { base, file } | null */
function gitPlace(root, p) {
  const a = address(root, p);
  if (!a) return null;
  const assets = require('./assets');
  return assets.look(a.sib.workbench, () => { const abs = assets.fileFor(a.sib.workbench, a.rest); return abs ? assets.gitPlace(a.sib.workbench, abs) : null; });
}
/** Where a sibling lies on this computer (the finder's personal mapping, never in git); '' forgets it. */
const remember = (root, name, dir) => siblings.setPath(name, dir ? path.resolve(String(dir).replace(/^~(?=$|[\\/])/, require('node:os').homedir())) : '', root);

module.exports = { list, found, address, libraries, fileFor, pagePart, gitPlace, remember };
