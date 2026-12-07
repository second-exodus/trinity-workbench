/**
 * The names 中文, 日本語 and 한국어 in every language list (Einstellungen › Sprachen, the look, the setup …), also on a
 * computer without a font for these letters: app.css brings „Trinity Sprachnamen“, three tiny parts of Noto Sans
 * SC/JP/KR with only these eight letters (unicode-range, ui/app/fonts/LICENSE-noto-cjk.txt). Every font stack the app
 * writes (core/theme.js, core/design.js, core/design-parts.js) gets that family before its generic one; any other
 * letter goes on to the next family as before.
 */
export const NAMES_FONT = '"Trinity Sprachnamen"';
export function withNames(stack) {
  const s = String(stack || '').trim();
  if (!s || s.includes(NAMES_FONT)) return s;
  const m = /,\s*(sans-serif|serif|monospace|cursive|fantasy)\s*$/.exec(s);
  return m ? s.slice(0, m.index) + ', ' + NAMES_FONT + s.slice(m.index) : s + ', ' + NAMES_FONT;
}
