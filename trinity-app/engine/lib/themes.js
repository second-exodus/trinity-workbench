'use strict';

const fs   = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');

const flows = require('./flows.js');
const { paths, personalDesignPaths } = require('./paths');
const media = require('./design-media');

/** The themes Trinity ships: every file in ui/app/themes/. */
const builtin = root => { try { return fs.readdirSync(path.join(paths(root).uiDir, 'app', 'themes')).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)); } catch { return ['trinity']; } };
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const COLOR = /^(#[0-9a-f]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
const KEYS = ['bg', 'surface', 'surface-2', 'line', 'text', 'text-2', 'text-3', 'accent', 'accent-text', 'accent-hover', 'on-accent', 'logo-mid', 'logo-base', 'lead', 'bad', 'scrim', 'scrim-soft', 'shadow',
  'wire-1', 'wire-2', 'wire-3', 'wire-4', 'wire-5', 'wire-6'];   // own colors for lines on the agents canvas

const teamDir = root => paths(root).designsDir;
const meDir = () => personalDesignPaths().designsDir;
const dirOf = (root, scope) => scope === 'team' ? teamDir(root) : meDir();
const legacyDir = (root, scope) => scope === 'team' ? paths(root).themesDir : personalDesignPaths().themesDir;
const fileOf = (root, scope, id) => path.join(dirOf(root, scope), id, 'design.json');
const legacyFile = (root, scope, id) => path.join(legacyDir(root, scope), id + '.json');

const FONT_NAMES = ['readexpro', 'manrope', 'figtree', 'nunito', 'newsreader', 'roboto', 'caveat', 'jetbrainsmono', 'jost', 'trinitymode', 'serif', 'mono', 'system'];
const LAYOUTS = ['left', 'icons', 'float'];
const LIMITS = {
  font: { size: [12, 22], weight: [100, 900], lineHeight: [1, 2] },
  layout: { width: [160, 360], density: [0.75, 1.4], radius: [0, 32], depth: [0, 3] },
};
function extras(def) {
  const picked = {};
  for (const [section, limits] of Object.entries(LIMITS)) {
    const src = def?.[section];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    const values = {};
    for (const [key, [min, max]] of Object.entries(limits)) if (typeof src[key] === 'number' && src[key] >= min && src[key] <= max) values[key] = src[key];
    if (section === 'font') {
      for (const key of ['display', 'body']) if (FONT_NAMES.includes(src[key]) || media.validName('fonts', src[key])) values[key] = src[key];
    }
    if (section === 'layout' && LAYOUTS.includes(src.nav)) values.nav = src.nav;
    if (Object.keys(values).length) picked[section] = values;
  }
  if (def?.images && typeof def.images === 'object') {
    const images = {};
    for (const key of ['background', 'logo', 'favicon', 'cover']) {
      const name = def.images[key];
      if (media.validName('images', name) && (key === 'background' || !media.isVideo(name))) images[key] = name;
    }
    if (Object.keys(images).length > 0) picked.images = images;
  }
  return picked;
}

/**
 * A design (Einstellungen › Aussehen): type, version, colour and the changes on top. Only short
 * words, numbers and on/off survive, at most a few levels deep — never markup or URLs.
 */
const HEX6 = /^#[0-9a-f]{6}$/i;
const WORD = /^(none|#[0-9a-f]{6}|[a-z0-9-]{1,24}(\.\d{2,3})?)$/i;
function tree(o, depth) {
  if (!o || typeof o !== 'object' || Array.isArray(o) || depth > 4) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (!/^[a-z0-9-]{1,24}$/i.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && WORD.test(v)) out[k] = v;
    else if (v && typeof v === 'object') { const sub = tree(v, depth + 1); if (sub) out[k] = sub; }
  }
  return out;
}
function design(d) {
  if (!d || typeof d !== 'object' || !ID.test(String(d.type || '')) || !ID.test(String(d.version || ''))) return null;
  const out = { type: d.type, version: d.version };
  if (['trinity', 'classic'].includes(d.icons)) out.icons = d.icons;
  if (HEX6.test(String(d.color || ''))) out.color = d.color.toLowerCase();
  // in a look: the own theme it came from (the look follows when the theme changes, core/look.js)
  if (typeof d.theme === 'string' && /^(?:(?:me|team)\/)?[a-z0-9][a-z0-9-]{0,47}$/.test(d.theme)) out.theme = d.theme;
  if (typeof d.assetRef === 'string' && /^(me|team)\/([a-z0-9][a-z0-9-]{0,47})$/.test(d.assetRef)) out.assetRef = d.assetRef;
  Object.assign(out, extras(d));
  out.changes = tree(d.changes, 0) || {};
  return JSON.stringify(out).length > 20000 ? null : out;
}

/** Only names, colours and a design survive; anything else in a theme file is dropped. */
function clean(def) {
  const mode = m => {
    const out = {};
    for (const k of KEYS) if (typeof m?.[k] === 'string' && COLOR.test(m[k].trim())) out[k] = m[k].trim();
    return out;
  };
  const accent = def?.brand?.accent;
  return {
    name: String(def?.name || 'Theme').trim().slice(0, 40) || 'Theme',
    brand: COLOR.test(String(accent || '')) ? { accent } : {},
    light: mode(def?.light),
    dark: mode(def?.dark),
    // which modes the theme is made for (Theme bauen); none named: both
    ...(Array.isArray(def?.modes) && def.modes.some(m => m === 'light' || m === 'dark') ? { modes: [...new Set(def.modes.filter(m => m === 'light' || m === 'dark'))] } : {}),
    ...(design(def?.design) ? { design: (({ theme, assetRef, font, layout, images, icons, ...d }) => d)(design(def.design)) } : {}),
    ...(['trinity', 'classic'].includes(def?.icons ?? def?.design?.icons) ? { icons: def.icons ?? def.design.icons } : {}),
    ...extras({ ...def?.design, ...def }),
  };
}

const entries = dir => {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; return []; }
};

function writeDesign(file, value, migrate = false) {
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    if (!migrate) fs.renameSync(temp, file);
    else {
      try { fs.linkSync(temp, file); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  } finally { fs.rmSync(temp, { force: true }); }
}

function migrate(root, scope, id) {
  const file = fileOf(root, scope, id);
  if (fs.existsSync(file)) return;
  let value;
  try { value = JSON.parse(fs.readFileSync(legacyFile(root, scope, id), 'utf8')); } catch { return; }
  if (!media.safeDirectory(dirOf(root, scope), path.dirname(file))) return;
  writeDesign(file, clean(value), true);
}

function read(root, id, scope) {
  if (check(root, id, scope)) return null;
  const file = fileOf(root, scope, id);
  migrate(root, scope, id);
  if (!media.safeDirectory(dirOf(root, scope), path.dirname(file))) return null;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const preview = media.regularFile(path.join(path.dirname(file), 'preview.png'));
    return { id, scope, ...clean(JSON.parse(fs.readFileSync(file, 'utf8'))), ...(preview ? { preview } : {}) };
  } catch { return null; }
}

function list(root) {
  const scoped = scope => {
    const ids = new Set(entries(dirOf(root, scope)).filter(n => n.isDirectory()).map(n => n.name));
    for (const n of entries(legacyDir(root, scope))) if (n.isFile() && n.name.endsWith('.json')) ids.add(n.name.slice(0, -5));
    return [...ids].sort().map(id => read(root, id, scope)).filter(Boolean);
  };
  // 1.49: the company design of trinity-internal, as kept after the last look at the server (lib/platform-design.js)
  const company = require('./platform-design').read(root);
  return { team: scoped('team'), me: scoped('me'), company: company ? [company] : [] };
}

/** Can a theme be saved under this id and scope? null or why not (id, builtin, scope). save() and remove() ask the same. */
function check(root, id, scope) {
  if (!ID.test(String(id || ''))) return 'id';
  if (builtin(root).includes(id)) return 'builtin';
  if (scope !== 'me' && scope !== 'team') return 'scope';
  return null;
}

function removeLegacy(root, scope, id) {
  const file = legacyFile(root, scope, id);
  if (!fs.existsSync(file)) return [];
  fs.unlinkSync(file);
  return [file];
}

function save(root, { id, scope, def, source }, { commit = false } = {}) {
  const bad = check(root, id, scope);
  if (bad) return { ok: false, error: bad };
  const file = fileOf(root, scope, id);
  if (!media.safeDirectory(dirOf(root, scope), path.dirname(file))) return { ok: false, error: 'path' };
  const theme = clean(def);
  const files = [file];
  const preview = path.join(path.dirname(file), 'preview.png');
  if (media.regularFile(preview)) files.push(preview);
  for (const [kind, names] of [
    ['fonts', [theme.font?.display, theme.font?.body]],
    ['images', Object.values(theme.images || {})],
  ]) {
    for (const name of new Set(names.filter(n => media.validName(kind, n)))) {
      const target = media.location(dirOf(root, scope), id, kind, name);
      if (!target) return { ok: false, error: 'path' };
      if (!media.regularFile(target) && source && !check(root, source.id, source.scope)) {
        const from = media.location(dirOf(root, source.scope), source.id, kind, name);
        if (from && media.regularFile(from)) media.write(target, fs.readFileSync(from));
      }
      // 1.49: copying the company design (Übernehmen): its files come from the copy kept here
      if (!media.regularFile(target) && source && source.scope === 'company') {
        const from = require('./platform-design').asset(root, source.id, kind, name);
        if (from) media.write(target, fs.readFileSync(from.file));
      }
      if (!media.regularFile(target)) return { ok: false, error: 'asset' };
      files.push(target);
    }
  }
  writeDesign(file, theme);
  files.push(...removeLegacy(root, scope, id));
  const r = scope === 'team' && commit ? flows.commitChangedFiles(root, files, 'trinity: ' + require('./i18n').commitMsg(root, 'theme', { name: theme.name }), false) : {};
  return { ok: true, theme: { id, scope, ...theme }, committed: !!r.committed, error: r.error || null };
}

function remove(root, { id, scope }, { commit = false } = {}) {
  const bad = check(root, id, scope);
  if (bad) return { ok: false, error: bad };
  const file = fileOf(root, scope, id), dir = path.dirname(file);
  if (!media.safeDirectory(dirOf(root, scope), dir)) return { ok: false, error: 'path' };
  const files = removeLegacy(root, scope, id);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true });
    files.push(dir);
  }
  if (!files.length) return { ok: true, removed: false };
  const r = scope === 'team' && commit ? flows.commitChangedFiles(root, files, 'trinity: ' + require('./i18n').commitMsg(root, 'theme.removed', { id }), false) : {};
  return { ok: true, removed: true, committed: !!r.committed, error: r.error || null };
}

function upload(root, { id, scope, kind, name, data }) {
  const bad = check(root, id, scope);
  if (bad) return { ok: false, error: bad };
  return media.upload(dirOf(root, scope), id, kind, name, data);
}

function asset(root, scope, id, kind, name) {
  if (scope === 'company') return require('./platform-design').asset(root, id, kind, name);   // 1.49
  if (check(root, id, scope)) return null;
  const base = dirOf(root, scope), folder = path.join(base, id);
  const preview = kind === 'preview' && name === 'preview.png';
  if (!preview && !media.validName(kind, name)) return null;
  const file = preview ? (media.safeDirectory(base, folder) && path.join(folder, name)) : media.location(base, id, kind, name);
  return file && media.regularFile(file) ? { file, mime: media.mime(name) } : null;
}

module.exports = { list, read, save, remove, clean, design, check, builtin, teamDir, meDir, dirOf, fileOf, upload, asset, FONT_NAMES, LAYOUTS, LIMITS };
