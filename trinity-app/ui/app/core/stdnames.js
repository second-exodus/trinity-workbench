import { t } from './i18n.js';

/**
 * Names of what Trinity brings follow the person's language; what a person or team made or renamed keeps its own
 * words. The base name is English (in setup/…); the locales hold it per language. localName gives x a name that
 * reads from `key` (the base name when the key is missing) and so changes with the language at once; writing a new
 * name (renaming) makes it a plain value again, the person's own.
 */
export function localName(x, key, prop = 'name') {
  if (!x || typeof x !== 'object') return x;
  const base = x[prop];
  Object.defineProperty(x, prop, {
    get() { const s = t(key); return s === key ? base : s; },
    set(v) { Object.defineProperty(this, prop, { value: v, writable: true, enumerable: true, configurable: true }); },
    enumerable: true, configurable: true,
  });
  return x;
}

// Trinity's simple start page (engine/lib/overview.js STANDARD); until 2026-11-25 it was named in German
const START_NAMES = new Set(['Overview', 'Übersicht']);

/** The overview's pages ({ team: [...], me: [...] }): the start page reads "Overview" in the person's language. */
export function localPages(pages) {
  for (const list of Object.values(pages || {})) {
    if (Array.isArray(list)) for (const p of list) if (p && p.std && START_NAMES.has(p.name)) localName(p, 'home.nav.overview');
  }
  return pages;
}

/** An answer with code blocks: the ones Trinity brings (setup/overview-blocks, scope 'app') titled from ov.blk.<id>. */
export function localBlocks(r) {
  if (r && Array.isArray(r.blocks)) for (const b of r.blocks) if (b && b.scope === 'app') localName(b, 'ov.blk.' + b.id, 'title');
  return r;
}

// focus: profiles, playlists and songs from setup/focus/defaults.json (own: false) → fk.std.<kind>.<id>
const FOKUS_KIND = { profiles: 'profile', playlists: 'list', songs: 'song' };

/** One list of the focus data (profiles, playlists or songs): the built-in ones named in the person's language. */
export function localFokus(kind, list) {
  const k = FOKUS_KIND[kind];
  if (!k || !Array.isArray(list)) return list;
  for (const x of list) if (x && x.own === false) localName(x, 'fk.std.' + k + '.' + x.id);
  return list;
}
