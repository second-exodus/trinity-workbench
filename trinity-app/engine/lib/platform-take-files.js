'use strict';

/**
 * platform-take-files — G (design entwicklung/design/trinity-internal-rest-v1.html, „Updates im Brain, entfallene
 * Dateien, Mischen mit KI“): an update file by file, before anything is written.
 *
 *   files(root, id)                          { latest, taken, parts: { [key]: [File] } } | { error }
 *       File { rel, state, target }  state: new (kommt dazu) · changed (only the new version changed it) ·
 *       merged (both changed, git merges it cleanly) · conflict (both changed the same lines) · gone (the new version
 *       no longer has it; it lies here). Own files that never belonged to the package are not listed: they stay.
 *   updates(root)                            { [partKey]: { item, name, kind, have, latest, project? } } — what this
 *                                            project took (taken.json), for „Update auf vN“ on the Brain cards
 *   mergeAi(root, id, key, rel, opts)        { ok, text, lines: [{ text, from: '' | new | mine }], connection } —
 *       the AI merges both versions of one file (base = the version taken then, from the chain); nothing is written.
 *       from: new = a line from the new version (green), mine = an own change kept (blue), '' = as before.
 *
 * What the person chooses goes to take() as choice.files { [key]: { [rel]: mine | theirs | remove | keep | { text } } }
 * (engine/lib/platform-take.js). The AI is the connection „Mit KI übernehmen“ uses (platform-take-ai connectionOf).
 */

const fs = require('node:fs');
const path = require('node:path');
const take = require('./platform-take');
const platform = require('./platform');

const MAX_FILE = 60000;
const WAIT = 180000;

// the chain of the item as a bare clone, for fn(clone); removed again afterwards
async function withChain(root, id, latest, fn) {
  const build = path.join(root, '.cache', 'platform');
  fs.mkdirSync(build, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(build, 'files-'));
  try {
    const b = await take.raw(root, 'GET', `/items/${id}/versions/${latest}/bundle`);
    if (b.status !== 200) return { error: take.why(b.status) };
    fs.writeFileSync(path.join(tmp, 'v.bundle'), b.buf);
    const clone = path.join(tmp, 'chain');
    require('node:child_process').execFileSync('git', ['clone', '-q', '--bare', path.join(tmp, 'v.bundle'), clone], { stdio: 'ignore' });
    return await fn(clone, tmp);
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
}

// a part's files now and as taken then (as platform-take reads them)
function sides(clone, pl, part) {
  const src = pl.item.kind === 'suites' ? part.key : '';
  const own = f => part.form === 'dir' || !f.rel.startsWith('media/');
  const now = take.filesAt(clone, `v${pl.latest}`, src).filter(own);
  const then = take.filesAt(clone, `v${pl.latest}~${pl.latest - pl.taken}`, src).filter(own);
  return { now, then };
}
const into = (abs, part, rel) => (part.form === 'file' ? abs : path.join(abs, rel));
const slash = s => s.split(path.sep).join('/');

/** An update file by file: what comes in, what changes, what clashes, what the new version dropped. */
async function files(root, id) {
  const pl = await take.plan(root, id);
  if (pl.error) return { error: pl.error };
  if (!pl.taken) return { error: 'not-taken' };
  const parts = pl.parts.filter(p => p.state === 'taken' && p.form !== 'entry');
  return withChain(root, id, pl.latest, (clone, tmp) => {
    const out = {};
    for (const part of parts) {
      const abs = take.safeTarget(root, part.target);
      if (!abs) continue;
      const { now, then } = sides(clone, pl, part);
      const list = [];
      for (const f of now) {
        const at = into(abs, part, f.rel);
        const here = fs.existsSync(at) ? fs.readFileSync(at) : null;
        const base = then.find(b => b.rel === f.rel);
        const target = slash(path.relative(root, at));
        if (!here) { list.push({ rel: f.rel, state: 'new', target }); continue; }
        if (here.equals(f.text) || (base && base.text.equals(f.text))) continue;   // nothing new, or only own changes
        if (!base || here.equals(base.text)) { list.push({ rel: f.rel, state: 'changed', target }); continue; }
        const m = take.merge3(tmp, here, base.text, f.text);
        list.push({ rel: f.rel, state: m.conflicts ? 'conflict' : 'merged', target });
      }
      for (const b of then) {
        if (now.some(f => f.rel === b.rel)) continue;
        const at = into(abs, part, b.rel);
        if (fs.existsSync(at)) list.push({ rel: b.rel, state: 'gone', target: slash(path.relative(root, at)), mine: !fs.readFileSync(at).equals(b.text) });
      }
      out[part.key] = list;
    }
    return { latest: pl.latest, taken: pl.taken, parts: out };
  });
}

/** What this project took, part by part, with the newest version on the platform (for the Brain cards). */
async function updates(root) {
  const all = take.taken(root);
  const ids = Object.keys(all);
  if (!ids.length || !platform.connection(root).url) return { parts: {} };
  const names = new Map();
  try { const r = await platform.ask(root, '/projects'); for (const p of (r.body && r.body.projects) || []) names.set(p.id, p.name); } catch { /* ids then */ }
  const parts = {};
  await Promise.all(ids.map(async id => {
    const r = await platform.item(root, id);
    const it = r.item;
    if (!it) return;
    for (const [key, target] of Object.entries(all[id].parts || {})) {
      parts[key] = { item: id, name: it.name, kind: key.split('/')[0], target, have: all[id].version || 0, latest: it.latest, ...(it.project ? { project: names.get(it.project) || it.project } : {}) };
    }
  }));
  return { parts };
}

// which lines came from where: in the base = as before, else in the new version = new, else = an own change kept
function tag(base, theirs, merged) {
  const was = new Set(base.split(/\r?\n/));
  const neu = new Set(theirs.split(/\r?\n/));
  return merged.split(/\r?\n/).map(text => ({ text, from: was.has(text) ? '' : neu.has(text) ? 'new' : 'mine' }));
}

function prompt(rel, base, ours, theirs) {
  const system = [
    'You merge two versions of one text file. Both started from the same base.',
    'OURS has the changes made in this project, THEIRS is the new shared version.',
    'Keep every change from both sides. Where both changed the same place, combine them so that the new content of THEIRS comes in and the intent of the change in OURS stays.',
    'Do not use tools. Answer with the merged file only: no explanation, no code fences, no conflict markers.',
  ].join('\n');
  const user = `File: ${rel}\n\n=== BASE ===\n${base}\n=== OURS ===\n${ours}\n=== THEIRS ===\n${theirs}\n=== END ===`;
  return { system, user };
}

/** The AI merges one file of an update; the result comes back for the preview, nothing is written. */
async function mergeAi(root, id, key, rel, opts = {}) {
  const pl = await take.plan(root, id);
  if (pl.error) return { ok: false, error: pl.error };
  if (!pl.taken) return { ok: false, error: 'not-taken' };
  const part = pl.parts.find(p => p.key === key && p.state === 'taken' && p.form !== 'entry');
  const abs = part && take.safeTarget(root, part.target);
  if (!abs) return { ok: false, error: 'missing' };
  const conn = require('./platform-take-ai').connectionOf(root, opts.connection);
  if (!conn) return { ok: false, error: 'no-ai' };
  const got = await withChain(root, id, pl.latest, clone => {
    const { now, then } = sides(clone, pl, part);
    const f = now.find(x => x.rel === rel);
    const at = into(abs, part, rel);
    if (!f || !fs.existsSync(at)) return { error: 'missing' };
    const text = b => (b.includes(0) ? null : b.toString('utf8'));
    const base = text((then.find(x => x.rel === rel) || { text: Buffer.alloc(0) }).text), theirs = text(f.text), ours = text(fs.readFileSync(at));
    if (base === null || theirs === null || ours === null) return { error: 'binary' };
    if ([base, theirs, ours].some(s => s.length > MAX_FILE)) return { error: 'too-large' };
    return { base, theirs, ours };
  });
  if (got.error) return { ok: false, error: got.error };
  const { system, user } = prompt(rel, got.base, got.ours, got.theirs);
  const chat = opts.chat || require('./ai').chat;
  let out = '', failed = null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.wait || WAIT);
  try {
    await chat(root, { id: conn.id, model: opts.model, system, messages: [{ role: 'user', content: user }], signal: ctl.signal }, ev => {
      if (ev.type === 'text') out += ev.text;
      else if (ev.type === 'ask') { try { require('./ai-acp').answer(ev.id, null); } catch { /* nothing to answer */ } }
      else if (ev.type === 'error') failed = ev;
    });
  } finally { clearTimeout(timer); }
  if (failed) return { ok: false, error: 'ai', code: failed.code || '', detail: failed.detail || '' };
  if (ctl.signal.aborted && !out.trim()) return { ok: false, error: 'timeout' };
  // a fence around the whole answer is taken off; the file keeps its own last line ending
  let text = out.replace(/^\s*```[\w-]*\r?\n/, '').replace(/\r?\n```\s*$/, '');
  const eol = /\r\n/.test(got.ours) ? '\r\n' : '\n';
  text = text.replace(/\r?\n/g, eol);
  if (got.ours.endsWith(eol) && !text.endsWith(eol)) text += eol;
  if (!text.trim()) return { ok: false, error: 'ai' };
  return { ok: true, text, lines: tag(got.base, got.theirs, text.replace(/\r?\n$/, '')), connection: { id: conn.id, name: conn.name } };
}

module.exports = { files, updates, mergeAi, tag };
