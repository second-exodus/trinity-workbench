/**
 * People and projects as faces (design standard C, „Avatare“): ONE way to get the letters and ONE way
 * to get the colour, so a person looks the same in every list, chat, call and feed.
 *
 *   initials('Anna Berg') → 'AB'   initials('trinity-core') → 'TK'   initials('Altshop') → 'A'   initials('') → '?'
 *   tone('user-17') → 1…6           the class 'pfx-k' + tone(id) gives the colour pair (--ca/--cb, app.css)
 *
 * The tone comes from the id, never from the name, so a renamed person keeps the colour.
 * Use components/Avatar.js for the face itself.
 */
export function initials(name) {
  const words = String(name || '').trim().split(/[\s\-_.]+/).filter(Boolean);
  if (!words.length) return '?';
  return words.slice(0, 2).map(w => [...w][0]).join('').toUpperCase();
}

export const TONES = 6;
export function tone(id) {
  return 1 + [...String(id ?? '')].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES;
}
