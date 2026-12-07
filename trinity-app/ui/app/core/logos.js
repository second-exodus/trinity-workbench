// Tool logos from ./logos/<id>.svg, loaded once and shared (not in use right now: kept for the connector catalogue).
// Brand colors live inside the files on purpose; black marks get the text color via .ink.

export const INK = { github: true, owasp: true, markdown: true, cypress: true };

const cache = new Map();

export function loadLogos(ids) {
  return Promise.all(ids.map(id => {
    if (!cache.has(id)) cache.set(id, fetch(`./logos/${id}.svg`).then(r => (r.ok ? r.text() : '')).catch(() => ''));
    return cache.get(id);
  })).then(svgs => Object.fromEntries(ids.map((id, i) => [id, svgs[i]])));
}
