'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const assets = require('./assets');
const meta = require('./asset-meta');
const i18n = require('./i18n');

/**
 * Assets and the AI (lib/assets.js):
 *   instructions()  a part "Assets" in CLAUDE.md & co., in the work language: where material goes,
 *                   the containers and what goes in them, the sentences in ASSETS.md
 *   collect()       after each answer (hook --assets at Stop): images pasted into the chat and the
 *                   material links the AI named (hosts in Einstellungen › Assets), from the
 *                   session's transcript, put where the rules say
 *   toDescribe()    what was just placed in a container whose agent writes the sentence
 *   checkWritten()  after the AI wrote a file of a known type: move it, or tell it, where its rule wants it
 *
 * Pasted pictures are read from Claude Code's, Copilot's (CLI and VS Code) and other transcripts
 * (lib/transcripts.js, checked on real files); Cursor also hands its attachments to beforeSubmitPrompt.
 */

const BEGIN = '<!-- trinity:assets (managed by Trinity, do not edit by hand) -->';
const END = '<!-- /trinity:assets -->';

function instructions(root) {
  const t = i18n.forProject(root), cfg = assets.config(root);
  const name = id => { const ty = cfg.types.find(x => x.id === id); return (ty && ty.name) || t('as.type.' + id); };
  // the instruction files are the team's: rules only for me stay out
  const rules = cfg.rules.filter(r => r.for !== 'me' && (r.via === 'written' || r.via === 'any'));
  const lines = [t('asai.title'), '', t('asai.intro'), ''];
  for (const r of rules) lines.push(t(r.if === 'task' ? 'asai.rule.task' : 'asai.rule', { type: r.type === '*' ? t('asai.any') : name(r.type), to: r.to.replace('{local}', assets.localOf(cfg)), name: r.name }));
  // what never goes into git, per local folder: types kept locally (or uploaded), and above their limit
  const local = new Map();
  for (const x of cfg.types) {
    const what = x.store !== 'git' ? name(x.id) : x.max && x.over && x.over !== 'git' ? `${name(x.id)} > ${x.max} MB` : '';
    if (what) { const d = assets.localOf(cfg, x); local.set(d, [...(local.get(d) || []), what]); }
  }
  lines.push('', t('asai.place'));
  for (const [folder, types] of local) lines.push(t('asai.local', { types: types.join(', '), folder }));
  lines.push(t('asai.links'), t('asai.refs'));
  // the containers: folders with a sentence what goes in
  const boxes = assets.containers(root);
  if (boxes.length) {
    lines.push('', t('asai.boxes'));
    for (const b of boxes) lines.push(t('asai.box', { folder: b.folder, name: b.name, about: b.about || '–' }));
  }
  lines.push('', t('asai.meta'), t('asai.describe.how'));
  return lines.join('\n');
}

const instructionFiles = root =>
  require('./flows').listAgentInstructionFiles(root).map(f => (f.endsWith('trinity-workflow.mdc') ? path.join(path.dirname(f), 'trinity-assets.mdc') : f));
function syncInstructions(root) {
  const text = instructions(root), changed = [];
  for (const target of instructionFiles(root)) {
    let cur = '';
    try { cur = fs.readFileSync(target, 'utf8'); } catch { /* made, like the other parts */ }
    const eol = /\r\n/.test(cur) ? '\r\n' : '\n';
    const block = [BEGIN, text, END].join('\n').split('\n').join(eol);
    const b = cur.indexOf(BEGIN), stop = b >= 0 ? cur.indexOf(END, b) : -1;
    let next;
    if (b >= 0 && stop >= 0) next = cur.slice(0, b) + block + cur.slice(stop + END.length);
    else if (!cur && target.endsWith('.mdc')) next = ['---', 'description: Where assets go in this project', 'alwaysApply: true', '---', '', block, ''].join(eol);
    else { const kept = cur.trimEnd(); next = (kept ? kept + eol + eol : '') + block + eol; }
    if (next !== cur) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, next, 'utf8'); changed.push(target); }
  }
  return changed;
}

// ── from the session's transcript ──

const stateFile = (root, sid) => path.join(root, '.cache', 'assets', 'sessions', String(sid).replace(/[^\w.-]/g, '') + '.json');
const words = (s, n = 8) => String(s || '').replace(/\s+/g, ' ').trim().split(' ').slice(0, n).join(' ');
// the title of a pasted picture: the first sentence of what you said about it, without the request after it
const firstSentence = s => { const t = String(s || '').replace(/\s+/g, ' ').trim(); const m = /^.*?[.!?](?=\s|$)/.exec(t); return m ? m[0] : t; };

/** Put pictures where the rules say (bytes, or a file that is still there). → placed results */
function placePictures(root, images, said, { task, agent, sid, at }) {
  const placed = [];
  images.forEach((img, n) => {
    if (!img.ext || (!img.data && !(img.from && fs.existsSync(img.from)))) return;
    const r = assets.place(root, { via: 'pasted', name: 'screenshot' + (n ? '-' + (n + 1) : '') + img.ext, ...(img.data ? { data: img.data } : { from: img.from }),
      title: words(firstSentence(said)), description: words(said, 40), task, agent, session: sid, now: at ? new Date(at) : new Date() });
    if (r.ok) placed.push(r);
  });
  return placed;
}

/**
 * New pasted images and named material links since the last call, put where the rules say. The
 * transcript may be Claude Code's, Copilot's (CLI or VS Code) or another system's (lib/transcripts.js).
 * → { files: [rel], local: [rel], touched: [abs], format }   (never throws; a broken transcript gives nothing)
 */
// a bare link's title: the words on its line before it (or the line before, when the link stands alone), without
// markdown; "Der Entwurf: **https://…**" → "Der Entwurf". Empty when there are none.
function titleNear(text, at, url) {
  const start = text.lastIndexOf('\n', at) + 1;
  const clean = s => s.replace(url, '').replace(/[*_`#>]+/g, '').replace(/https?:\/\/\S+/g, '').replace(/^[\s\-–•\d.)]+/, '').replace(/[\s:→—–-]+$/, '').trim();
  let t = clean(text.slice(start, text.indexOf('\n', at) < 0 ? undefined : text.indexOf('\n', at)));
  if (!t) { const prev = text.slice(0, start).trimEnd(); t = clean(prev.slice(prev.lastIndexOf('\n') + 1)); }
  return t.length > 90 ? t.slice(0, 88).replace(/\s+\S*$/, '') + ' …' : t;
}

function collect(root, sid, transcriptPath, { task = '', agent = '' } = {}) {
  const out = { files: [], local: [], touched: [], format: '' };
  if (!sid || !transcriptPath) return out;
  const { format, entries } = require('./transcripts').read(transcriptPath);
  out.format = format;
  if (!entries.length) return out;
  const sf = stateFile(root, sid);
  let done = {};
  try { done = JSON.parse(fs.readFileSync(sf, 'utf8')); } catch { done = {}; }
  const seen = new Set(done.seen || []);
  const cfg = assets.config(root), material = u => assets.isMaterial(cfg, u);
  for (const ent of entries) {
    if (!ent.id || seen.has(ent.id)) continue;
    if (ent.role === 'user') {
      for (const r of placePictures(root, ent.images.filter(i => !seen.has('img:' + i.key)), ent.said, { task, agent, sid, at: ent.at })) { (r.local ? out.local : out.files).push(r.file); out.touched.push(...r.touched); }
      for (const i of ent.images) seen.add('img:' + i.key);
    }
    if (ent.role === 'assistant') {
      const found = new Map();
      for (const m of ent.said.matchAll(/\[([^\]]{1,120})\]\((https:\/\/[^)\s]+)\)/g)) if (material(m[2])) found.set(m[2], m[1]);
      // a link at the end of a sentence: the full stop (or comma …) after it is not part of the address
      for (const m of ent.said.matchAll(/https:\/\/[^\s)>\]"'`]+/g)) { const u = m[0].replace(/[.,;:!?*]+$/, ''); if (material(u) && !found.has(u)) found.set(u, titleNear(ent.said, m.index, u) || new URL(u).hostname); }
      for (const [url, title] of found) {
        const r = assets.place(root, { via: 'linked', url, title, task, who: agent || 'AI', session: sid });
        if (r.ok && !r.existed) { out.files.push(r.file); out.touched.push(...r.touched); }
      }
    }
    seen.add(ent.id);
  }
  try { fs.mkdirSync(path.dirname(sf), { recursive: true }); fs.writeFileSync(sf, JSON.stringify({ seen: [...seen].slice(-5000) })); } catch { /* next time again */ }
  out.files = [...new Set(out.files)];
  out.touched = [...new Set(out.touched)];
  return out;
}

/**
 * Pictures sent along with a prompt (Cursor's beforeSubmitPrompt: attachments [{ type, file_path }]),
 * each only once per session. → { files, local, touched }
 */
function attached(root, sid, attachments, said, { task = '', agent = '' } = {}) {
  const out = { files: [], local: [], touched: [] };
  const imgs = (Array.isArray(attachments) ? attachments : []).map(a => a && (a.file_path || a.filePath || a.path)).filter(f => f && /\.(png|jpe?g|gif|webp)$/i.test(f));
  if (!sid || !imgs.length) return out;
  const sf = stateFile(root, sid);
  let done = {};
  try { done = JSON.parse(fs.readFileSync(sf, 'utf8')); } catch { done = {}; }
  const seen = new Set(done.seen || []);
  const fresh = imgs.filter(f => !seen.has('img:' + f));
  for (const r of placePictures(root, fresh.map(f => ({ key: f, from: f, ext: path.extname(f).toLowerCase().replace('.jpeg', '.jpg') })), said, { task, agent, sid })) { (r.local ? out.local : out.files).push(r.file); out.touched.push(...r.touched); }
  for (const f of fresh) seen.add('img:' + f);
  try { fs.mkdirSync(path.dirname(sf), { recursive: true }); fs.writeFileSync(sf, JSON.stringify({ seen: [...seen].slice(-5000) })); } catch { /* next time again */ }
  return out;
}

/** The files just placed that wait for the agent's sentence (their container says the agent describes). → [rel] */
function toDescribe(root, files) {
  const cfg = assets.config(root);
  return files.filter(f => {
    // only pictures: a links file has its title per line already
    const ty = assets.typeOf(cfg, f);
    if (!ty || ty.preview !== 'image') return false;
    const box = assets.containerOf(root, path.posix.dirname(f));
    if (!box || box.describe !== 'agent') return false;
    const row = meta.read(path.dirname(path.resolve(root, f))).rows.find(r => r.target === path.basename(f));
    return !row || !row.description;
  });
}
/** What the AI is asked once at the end of its answer: one sentence per picture, with the command. */
function describeAsk(root, files) {
  return i18n.forProject(root)('asai.describe.ask', { list: files.map(f => '- ' + f).join('\n') });
}

/** After the AI wrote a file: where its rule wants it, if elsewhere. → { moved, tell } */
function checkWritten(root, file, { task = '' } = {}) {
  const cfg = assets.config(root);
  const abs = path.resolve(root, String(file || ''));
  const type = assets.typeOf(cfg, abs);
  if (!type || type.preview === 'link') return { moved: '', tell: '' };
  const rule = assets.ruleFor(cfg, type.id, 'written', { task });
  if (!rule || rule.elsewhere === 'nothing') return { moved: '', tell: '' };
  // Markdown and JSON are also docs, tasks and settings (package.json): only a rule that names their type moves them
  if (assets.TEXT_PREVIEWS.includes(type.preview) && rule.type === '*') return { moved: '', tell: '' };
  const want = assets.fill(root, rule.to, { task }, type.id);
  const r = path.relative(root, abs).split(path.sep).join('/');
  if (r.startsWith(want + '/')) return { moved: '', tell: '' };
  // a file in a container is where somebody put it on purpose
  if (assets.containerOf(root, path.posix.dirname(r))) return { moved: '', tell: '' };
  const t = i18n.forProject(root);
  if (rule.elsewhere === 'move') {
    const p = assets.place(root, { via: 'written', from: abs, move: true, name: path.basename(abs), task });
    return p.ok ? { moved: p.file, tell: t('asai.moved', { from: r, to: p.file }) } : { moved: '', tell: '' };
  }
  return { moved: '', tell: t('asai.wrong', { file: r, to: want }) };
}

module.exports = { titleNear, instructions, syncInstructions, instructionFiles, collect, attached, checkWritten, toDescribe, describeAsk, BEGIN, END };
