import { t } from './i18n.js';

/**
 * A hook as a sentence (engine/lib/hooks.js): Wenn <sources> · <event> · nur wenn … · dann … ·
 * bei Fehler …. Brain › Hooks and Einstellungen › Hooks show it the same way.
 */

export const sourceName = (sources, id) => (sources.find(s => s.id === id) || { name: id }).name;

/** The event's label, from the first chosen source that has it. */
export function eventLabel(sources, ids, when) {
  for (const id of ids || []) {
    const e = ((sources.find(s => s.id === id) || {}).events || []).find(x => x.id === when);
    if (e) return e.label;
  }
  return when;
}

export const condText = c => ['empty', 'not-empty'].includes(c.op) ? `{${c.var}} ${t('hk.op.' + c.op)}` : `{${c.var}} ${t('hk.op.' + c.op)} ${c.value}`;
export const actText = a => a.type === 'block' ? t('hk.do.block') + (a.value ? `: ${a.value}` : '') : `${t('hk.do.' + a.type)}: ${a.value}${a.toAi ? ' · ' + t('hk.toAi') : ''}`;

export function sentence(h, sources) {
  return {
    when: `${(h.sources || []).map(id => sourceName(sources, id)).join(' + ')} · ${eventLabel(sources, h.sources, h.when)}`,
    if: (h.if || []).map(condText).join(` ${t('hk.and')} `),
    do: (h.do || []).map(actText).join(' → '),
    onError: t('hk.err.' + h.onError),
  };
}

/** One line: "Wenn … · nur wenn … → …" for lists. */
export function oneLine(h, sources) {
  const s = sentence(h, sources);
  return `${t('hk.k.when')} ${s.when}${s.if ? ` · ${t('hk.k.if')} ${s.if}` : ''} → ${s.do}`;
}

// ── what the hook editor and the page of a shared script both need ──
export const hookSlug = s => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const stripExt = (name, lang) => String(name || '').replace(new RegExp(`\\.(js|cjs|mjs|ps1|sh|py|cmd|bat|${lang || 'js'})$`, 'i'), '');
/** The file name as the engine makes it (pruefe-tests.ps1). */
export const scrFile = e => `${hookSlug(stripExt(e.name, e.lang)) || '…'}.${e.lang || '…'}`;
/** The brain folder as the project has it, from where Git's source writes. */
export const brainRelOf = sources => ((sources.find(s => s.id === 'git') || {}).target || 'trinity-brain/hooks/git/').replace(/hooks\/git\/?$/, '').replace(/\/$/, '');
/** Where a hook's file lives. */
export const hookPath = (h, sources) => (h.origin === 'ref' ? h.file : h.file || (h.origin === 'trinity' ? '' : `${brainRelOf(sources)}/hooks/${h.id}/HOOK.md`));
/** The script languages: langs() is the list from the server. */
export function scriptLangs(langs) {
  const starterOf = lang => (langs().find(l => l.id === lang) || {}).starter || '';
  // an ending Trinity does not know itself: it needs a start command (empty: the system's program)
  const builtIn = lang => langs().some(l => l.id === lang && !l.own);
  const ownLang = lang => !!lang && !builtIn(lang);
  const runOfLang = lang => (langs().find(l => l.id === lang && l.own) || {}).run || '';
  /** Another ending (a button or typed): a script still untouched gets that language's starter. */
  function setLangOf(e, id) {
    id = String(id || '').trim().replace(/^\./, '').toLowerCase();
    if (!e.code.trim() || e.code === starterOf(e.lang)) e.code = starterOf(id);
    if (ownLang(id) && !String(e.run || '').trim()) e.run = runOfLang(id);
    e.lang = id;
  }
  return { starterOf, ownLang, setLangOf };
}
