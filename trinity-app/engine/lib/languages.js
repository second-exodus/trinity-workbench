'use strict';

const path = require('node:path');
const fs = require('node:fs');

const i18n = require('./i18n');

/**
 * Drei Sprachen (design entwicklung/design/sprachen.html):
 *
 *   app    Trinity's menus and buttons — per person, ~/.trinity/look.json (lib/look-file.js)
 *   work   everything that goes into the repository and what the AI writes — the team's,
 *          config.json → language (lib/i18n.js resolveLang; forProject renders in it)
 *   chat   how the AI talks to one person — per person, personal.json → chat (not in git);
 *          empty = like the app language
 *
 * The AI learns the work language from a part of its instructions (CLAUDE.md and friends),
 * written in the work language itself; the chat language reaches it at the start of each
 * session through a silent hook entry (hook.js --chat), because the instruction files are
 * the team's.
 */

const BEGIN = '<!-- trinity:language (managed by Trinity, do not edit by hand) -->';
const END = '<!-- /trinity:language -->';

const nameOf = code => (i18n.LANGUAGES.find(l => l.code === code) || {}).name || code;
const known = code => i18n.LANGS.find(l => l.toLowerCase() === String(code || '').trim().toLowerCase()) || '';

/** The team's work language: config.json → language (or what overrides it), else German. */
function work(root) { return i18n.resolveLang(root); }

/** The app language of this person (look.json), or '' when none was picked. */
function app() { try { return known(require('./look-file').read().lang); } catch { return ''; } }

/** This person's chat language as set ('' = like the app language). */
function chatSet(root) { try { return known(require('./sharing').loadPersonalSettings(root).chat); } catch { return ''; } }

/** The chat language that applies: the one set, else the app language, else the work language. */
function chat(root) { return chatSet(root) || app() || work(root); }

/** Set (or with '' clear) this person's chat language. → the value now set */
function setChat(root, code) {
  const c = code ? known(code) : '';
  if (code && !c) return { ok: false, error: 'unknown' };
  require('./sharing').storePersonalSettings(root, { chat: c });
  return { ok: true, chat: chatSet(root) };
}

/**
 * Doc types and task types that write in another language than the work language:
 * [{ kind: 'doc' | 'task', id, name, language, also: [...] }].
 */
function exceptions(root) {
  const out = [];
  try {
    for (const d of require('./documentation').types(root)) {
      const lang = known(d.language);
      const also = (d.also || []).map(known).filter(Boolean);
      if (lang || also.length) out.push({ kind: 'doc', id: d.id, name: d.name, language: lang || '', also });
    }
  } catch { /* no documentation */ }
  try {
    for (const k of require('./kinds').loadAllTaskTypes(root)) {
      const lang = known(k.language);
      if (lang) out.push({ kind: 'task', id: k.id, name: k.name, language: lang, also: [] });
    }
  } catch { /* no task types */ }
  return out;
}

/** The part of the instructions that says which language to write in — in the work language. */
function instructions(root) {
  const w = work(root), t = i18n.translator(w);
  const lines = [t('lang.ai.title'), '', t('lang.ai.work', { lang: `${nameOf(w)} (${w})` })];
  const ex = exceptions(root).filter(e => (e.language && e.language !== w) || e.also.length);
  // commits in another language (Puzzle-Regel „Sprache der Commits“): one more exception, it alone does not make the part
  let commits = w;
  try { commits = require('./puzzle-rules').commitLang(root); } catch { /* the work language */ }
  if (ex.length || commits !== w) {
    lines.push('', t('lang.ai.except'));
    for (const e of ex) {
      const own = e.language && e.language !== w ? `${nameOf(e.language)} (${e.language})` : `${nameOf(w)} (${w})`;
      const also = e.also.length ? ' · ' + t('lang.ai.also', { langs: e.also.map(c => `${nameOf(c)} (${c})`).join(', ') }) : '';
      lines.push(`- ${t('lang.ai.' + e.kind, { name: e.name })}: ${own}${also}`);
    }
    if (commits !== w) lines.push(`- ${t('lang.ai.commits')}: ${nameOf(commits)} (${commits})`);
  }
  return lines.join('\n');
}

/** What the AI is told at the start of a session: talk in the chat language. '' when it is the work language. */
function chatLine(root) {
  const c = chat(root), w = work(root);
  if (!c || c === w) return '';
  return i18n.translator(c)('lang.ai.chat', { chat: `${nameOf(c)} (${c})`, work: `${nameOf(w)} (${w})` });
}

/** The instruction files the language part goes into (Cursor gets its own rule file next to the workflow rule). */
function instructionFiles(projectRoot) {
  return require('./flows').listAgentInstructionFiles(projectRoot).map(f => (f.endsWith('trinity-workflow.mdc') ? path.join(path.dirname(f), 'trinity-language.mdc') : f));
}

/** Put the part into every instruction file that is there. Returns the files changed. */
function syncInstructions(root) {
  const text = instructions(root);
  const changed = [];
  for (const target of instructionFiles(root)) {
    const mdcRule = /\.mdc$/.test(target);
    let cur = '';
    try { cur = fs.readFileSync(target, 'utf8'); } catch { /* a switched-on system without its file yet: made, like the other parts */ }
    const eol = /\r\n/.test(cur) ? '\r\n' : '\n';
    const block = [BEGIN, text, END].join('\n').split('\n').join(eol);
    const b = cur.indexOf(BEGIN), en = b >= 0 ? cur.indexOf(END, b) : -1;
    let next;
    if (b >= 0 && en >= 0) next = cur.slice(0, b) + block + cur.slice(en + END.length);
    else if (mdcRule && !cur) next = ['---', 'description: Language of this project', 'alwaysApply: true', '---', '', block, ''].join(eol);
    else { const kept = cur.trimEnd(); next = (kept ? kept + eol + eol : '') + block + eol; }
    if (next !== cur) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, next, 'utf8'); changed.push(target); }
  }
  return changed;
}

/** Keep the part up to date where it is used: already in a file, or a type has its own language. */
function syncIfUsed(root) {
  const there = instructionFiles(root).some(f => { try { return fs.readFileSync(f, 'utf8').includes(BEGIN); } catch { return false; } });
  return there || exceptions(root).length ? syncInstructions(root) : [];
}

/** After the work language changed: every part Trinity writes into the instructions, anew. → files changed */
function resyncAll(root) {
  const out = new Set(syncInstructions(root));
  const each = [() => require('./flows').updateInstructionFiles(root), () => require('./documentation').syncInstructions(root),
    () => require('./project-docs').syncInstructions(root), () => require('./skills').syncInstructions(root), () => require('./assets-ai').syncInstructions(root),
    () => require('./conventions').syncInstructions(root)];
  for (const f of each) { try { for (const x of f() || []) out.add(x); } catch { /* that part is not set up */ } }
  return [...out];
}

// ── the reminder: a text written in another language than it should be ──

const WORDS = {
  de: 'der die das und ist nicht mit für auf ein eine dem den des sich auch wird werden wenn oder aber nach bei aus wie zum zur über',
  en: 'the and is are not with for on this that to of in it be will when or but after by from as at which have has',
  es: 'el la los las y es no con para por una un que del se como pero cuando más este esta son está',
  fr: 'le la les et est pas avec pour sur une un que des du qui dans ce cette sont mais quand plus être',
  it: 'il lo la gli le e è non con per su una un che del della di sono ma quando più questo questa',
  pt: 'o a os as e é não com para por uma um que do da dos das se como mas quando mais este esta são',
};
const SCRIPT = { ru: /[Ѐ-ӿ]/g, ar: /[؀-ۿ]/g, hi: /[ऀ-ॿ]/g, ja: /[぀-ヿ]/g, ko: /[가-힯]/g, zh: /[一-鿿]/g };

/** The language of a prose text, or '' when it is too short or not clear. Code and front matter are left out. */
function detect(text) {
  const prose = String(text || '').replace(/^---[\s\S]*?\n---/, '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  const scripts = Object.entries(SCRIPT).map(([c, re]) => [c, (prose.match(re) || []).length]).sort((a, b) => b[1] - a[1]);
  // kana means Japanese even with kanji; kanji alone means Chinese
  if (scripts.find(([c]) => c === 'ja')[1] >= 20) return 'ja';
  if (scripts[0][1] >= 40) return scripts[0][0];
  const words = prose.toLowerCase().match(/[a-zäöüßàâçéèêëîïôûùüÿñæœáíóúãõì]+/g) || [];
  if (words.length < 40) return '';
  const score = Object.entries(WORDS).map(([c, list]) => { const set = new Set(list.split(' ')); return [c, words.filter(w => set.has(w)).length]; }).sort((a, b) => b[1] - a[1]);
  return score[0][1] >= 6 && score[0][1] >= score[1][1] * 1.6 ? score[0][0] : '';
}

/** Which language a file in the project should be in: its doc type's, its task type's, else the work language. */
function expected(root, file) {
  const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
  // puzzle files (skills, agents, rules, conventions, templates) follow the puzzle rule „language“ (English by default)
  try {
    const p = require('./paths').paths(root), abs = path.resolve(root, file);
    const inDir = d => { const r = path.relative(d, abs); return !!d && !!r && !r.startsWith('..') && !path.isAbsolute(r); };
    if ([p.skillsDir, p.agentsDir, p.rulesDir, p.conventionsDir, p.templatesDir].some(inDir) && !/(^|\/)REGISTRY\.md$/.test(rel)) {
      const v = require('./puzzle-rules').values(root).language;
      return v === 'work' ? work(root) : (v || 'en');
    }
  } catch { /* no brain */ }
  try {
    for (const d of require('./documentation').types(root)) if (d.language && (rel === d.path || rel.startsWith(d.path + '/'))) return d.language;
  } catch { /* no documentation */ }
  try {
    const m = /(?:^|\/)(T-[0-9A-Z]{4})(?:\/|$)/.exec(rel);
    if (m) { const t = require('./flows').lookupTaskById(root, m[1]); const k = require('./kinds').lookupTaskType(root, t.kind || ''); if (k && k.language) return k.language; }
  } catch { /* not a task */ }
  return work(root);
}

/** config.json → languageCheck: 'tell' (default) or 'off'. */
function checkMode(root) { try { return JSON.parse(fs.readFileSync(require('./paths').paths(root).projectConfigFile, 'utf8')).languageCheck === 'off' ? 'off' : 'tell'; } catch { return 'tell'; } }
/**
 * The team's work language: config.json, the workflows' texts and every managed language part. Returns
 * the files written, or null when the code is not a shipped language. Einstellungen › Sprachen and the AI use it.
 */
function setWork(root, code) {
  const written = i18n.setProjectLang(root, String(code || ''));
  if (!written) return null;
  return [written, ...require('./workflows').rewriteAll(root), ...resyncAll(root)];
}

/** The reminder after writing (off | tell): config.json plus the hook entries it needs. Returns the files written in the project. */
function setCheck(root, mode) {
  const touched = [setCheckMode(root, mode)];
  const a = require('./hooks').apply(root);
  touched.push(...a.touched.filter(f => !a.local.includes(f)));
  const inside = f => { const r = path.relative(root, f); return !r.startsWith('..') && !path.isAbsolute(r); };
  return [...new Set(touched)].filter(inside);
}

function setCheckMode(root, mode) {
  const file = require('./paths').paths(root).projectConfigFile;
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
  if (mode === 'off') cfg.languageCheck = 'off'; else delete cfg.languageCheck;
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return file;
}

/** After the AI wrote a text file: the reminder (in the expected language), or '' when it fits or is not clear. */
function checkWritten(root, file) {
  if (checkMode(root) === 'off' || !/\.(md|mdx|txt)$/i.test(String(file || ''))) return '';
  let text = '';
  try { text = fs.readFileSync(path.resolve(root, file), 'utf8'); } catch { return ''; }
  const got = detect(text), want = expected(root, file);
  if (!got || got === want) return '';
  const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
  return i18n.translator(want)('lang.ai.wrong', { file: rel, got: `${nameOf(got)} (${got})`, want: `${nameOf(want)} (${want})` });
}

// ── what is already there: texts in another language than they should be ──

const SKIP = /(^|\/)(\.git|\.cache|node_modules|runs|laeufe)(\/|$)/;

/** Every .md in the brain and the memory whose language is clear and not the one it should be. → [{ file, got, want }] */
function scan(root) {
  const p = require('./paths').paths(root), out = [], seen = new Set();
  const runs = require('./storage-location').folder(root, 'runs');
  const walk = dir => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const abs = path.join(dir, ent.name), rel = path.relative(root, abs).split(path.sep).join('/');
      if (SKIP.test(rel) || (ent.isDirectory() && ent.name === runs) || seen.has(abs)) continue;
      seen.add(abs);
      if (ent.isDirectory()) walk(abs);
      else if (/\.md$/i.test(ent.name) && !/\.[a-z]{2}(-[A-Z]{2})?\.md$/.test(ent.name)) {   // a translation (x.en.md) is meant to differ
        let text = '';
        try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
        const got = detect(text), want = got ? expected(root, rel) : '';
        if (got && got !== want) out.push({ file: rel, got, want });
      }
    }
  };
  walk(p.brainDir);
  walk(p.memoryDir);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** Hand what was found to the AI: one task that says what to translate into which language. → the task */
function scanTask(root, found = scan(root)) {
  if (!found.length) return { ok: false, error: 'none' };
  const w = work(root), t = i18n.translator(w);
  const byWant = {};
  for (const f of found) (byWant[f.want] = byWant[f.want] || []).push(f);
  const lines = [t('lang.task.intro'), ''];
  for (const [want, list] of Object.entries(byWant)) {
    lines.push(`### ${nameOf(want)} (${want})`, '', ...list.map(f => `- [ ] \`${f.file}\` (${nameOf(f.got)})`), '');
  }
  lines.push(t('lang.task.rules'));
  const task = require('./flows').addNewTask(root, { title: t('lang.task.title', { n: found.length }), body: lines.join('\n'), commit: true, push: false });
  return { ok: true, task: { id: task.id, title: task.title, stepName: task.stepName } };
}

/** Everything the settings page shows. */
function view(root) {
  return { work: work(root), source: i18n.langSource(root), app: app(), chat: chatSet(root), chatNow: chat(root), check: checkMode(root),
    languages: i18n.LANGUAGES.map(l => ({ code: l.code, name: l.name })), exceptions: exceptions(root) };
}

module.exports = { work, app, chat, chatSet, setChat, setWork, setCheck, exceptions, instructions, chatLine, syncInstructions, syncIfUsed, resyncAll, detect, expected, checkMode, setCheckMode, checkWritten, scan, scanTask, instructionFiles, view, nameOf, BEGIN, END };
