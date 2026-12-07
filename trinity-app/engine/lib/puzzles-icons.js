'use strict';

const { forProject } = require('./i18n');

/**
 * The puzzle "icons" for Trinity's own MCP server: the small picture of every puzzle (lib/puzzle-icon.js), the same
 * functions the workbench uses. An id is <kind>/<id of the puzzle>, for example skills/trinity-refresh.
 * An AI has no browser: it sends an SVG as text, or a finished small file by its base64.
 */
const icons = () => require('./puzzle-icon');
const split = id => { const s = String(id || ''), i = s.indexOf('/'); return i < 0 ? ['', s] : [s.slice(0, i), s.slice(i + 1)]; };

const iconsPuzzle = {
  id: 'icons',
  list(root) {
    return Object.entries(icons().list(root)).map(([k, x]) => { const i = k.indexOf(':'); return { id: k.slice(0, i) + '/' + k.slice(i + 1), name: k.slice(i + 1), file: x.path, kind: k.slice(0, i) }; });
  },
  read(root, id) {
    const [kind, name] = split(id);
    const got = icons().find(root, kind, name);
    if (!got) return null;
    return { id, kind, name, file: got.path, type: got.ext, ...(got.ext === 'svg' ? { svg: require('node:fs').readFileSync(got.abs, 'utf8') } : {}) };
  },
  explain(root) {
    const t = forProject(root), lim = icons().limits(root);
    return {
      about: t('pzai.p.icons.about'),
      idForm: '<kind>/<id>',
      kinds: icons().KINDS,
      limits: lim,
      fields: {
        svg: { hint: t('pzai.p.icons.svg', { kb: lim.svgKb }) },
        data: { hint: t('pzai.p.icons.data', { kb: lim.maxKb, types: 'webp, png, jpg' }) },
        ext: { hint: t('pzai.p.icons.ext'), values: ['webp', 'png', 'jpg'] },
        remove: { values: [true], hint: t('pzai.p.icons.remove') },
      },
    };
  },
  plan(root, id, input) {
    const t = forProject(root), I = icons();
    const [kind, name] = split(id);
    const x = input && typeof input === 'object' ? input : {};
    const target = I.target(root, kind, name);
    if (!target) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { puzzle: 'icons', id: String(id || '') }) }] };
    if (x.remove === true) return { ok: true, id, action: 'remove', warnings: [], files: [{ path: target, state: 'removed' }], write: () => I.remove(root, kind, name) };
    const svg = typeof x.svg === 'string' ? x.svg : null;
    const buf = svg !== null ? Buffer.from(svg, 'utf8') : Buffer.from(String(x.data || ''), 'base64');
    const ext = svg !== null ? 'svg' : String(x.ext || '').toLowerCase();
    const lim = I.limits(root);
    const bad = I.check(buf, ext, lim);
    if (bad) return { ok: false, errors: [{ code: bad, message: t('pic.err.' + bad, { kb: bad === 'svg-large' ? lim.svgKb : lim.maxKb }) }] };
    return { ok: true, id, action: I.find(root, kind, name) ? 'change' : 'new', warnings: [], files: [{ path: `${target}.${ext}`, state: 'changed' }], write: () => I.put(root, kind, name, svg !== null ? { svg } : { ext, data: x.data }) };
  },
  remove(root, id) { const [kind, name] = split(id); return icons().remove(root, kind, name); },
};

module.exports = { iconsPuzzle };
