import { Theme, themeById } from './theme.js';
import { vars } from './design.js';

const KEYS = ['bg', 'surface', 'surface-2', 'line', 'text', 'text-2', 'text-3', 'accent', 'accent-text', 'accent-hover', 'on-accent', 'lead', 'bad'];
const slug = name => name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'design';

export function newDesignId(name) {
  const base = slug(name);
  let id = base, suffix = 2;
  while (themeById(id)) id = base + '-' + suffix++;
  return id;
}

export function saveDesign({ id, name, modes, design, own, scope, source }) {
  function colours(mode) {
    const properties = vars(design, mode);
    return Object.fromEntries(KEYS.filter(key => properties['--' + key]).map(key => [key, properties['--' + key]]));
  }
  return Theme.save(id, { ...own, name, modes, design: JSON.parse(JSON.stringify(design)),
    font: design.font || {}, layout: design.layout || {}, images: design.images || {}, icons: design.icons,
    light: colours('light'), dark: colours('dark') }, scope, source);
}
