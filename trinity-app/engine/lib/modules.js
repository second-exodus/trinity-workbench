'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { paths } = require('./paths.js');
const { forProject: textsFor } = require('./i18n');
const flows = require('./flows.js');
const templates = require('./module-templates');
const uses = require('./uses');

/**
 * Module (Memory › Module): the pieces of the project's software, as folders.
 *
 *   <modules>/                    defaults to <memory>/modules, can be moved in the project config
 *     engine/                     a module: a folder with its MODULE.md
 *       MODULE.md
 *       skills/                   a sub-module: a folder with a MODULE.md inside a module's folder
 *         MODULE.md
 *
 * Whether something is a sub-module, and of what, comes from where its folder lies — the file
 * says nothing about it. A module's id is its folder path below <modules>, e.g. "engine/skills".
 * Every folder directly in <modules> is a module (older projects keep only spec.md there);
 * deeper down only folders with a MODULE.md count.
 *
 * Which fields a module has comes from its template (module-templates.js). The file:
 *
 *   ---
 *   name: "Skills"
 *   description: "Skills lesen, anlegen und verteilen."
 *   template: "standard"
 *   status: "aktiv"                     choice, paths, modules and file fields: one JSON value per line
 *   paths: ["engine/lib/skills.js"]      from Trinity's folder ("../apps/mobile/src" when the code lies above it);
 *                                        "*" and "?" also inside a name ("Atlas*.tsx"), "**" across folders; a path
 *                                        with "!" in front takes files out again ("!**\/__tests__/**",
 *                                        registry.pathRules)
 *   rules: ["node-stil"]                 the rule sets linked to this module
 *   local: [{"id":"kunden","name":"Kunden","kind":"section"}]   fields only this module has
 *   ---
 *
 *   # Skills
 *
 *   Skills lesen, anlegen und verteilen.
 *
 *   ## Technik                          section and text fields: their text
 *   Node 20 …
 *
 *   ## Verantwortlich                   list fields: a table
 *   | Name | Rolle |
 *   | --- | --- |
 *   | Max | baut |
 *
 *   <!-- trinity:uses --> … the parent, the modules it depends on, its rule sets, with paths <!-- /trinity:uses -->
 *
 * Sections no field knows stay in the file as they are.
 *
 * A path written from the start folder ("apps/mobile/src" with hostDir "..") matches nothing; check() says so and
 * names the "../" path it probably means (lib/host-paths.js › rootGlob).
 * „Abhängigkeiten“ (the field uses, kind "modules") means one thing: this module's code calls or imports the other's
 * (a function, a package, an endpoint, a table it reads). Being about the same topic is no dependency; that goes into
 * the text. A file several modules name belongs to the deepest, else to the one with the more exact path; what the
 * cards say together (code without a module, overlaps, cycles, broken links) is lib/module-findings.js.
 */

const FILE = 'MODULE.md';
const SEG = /^[^./\\][^/\\]{0,63}$/;
const slash = s => s.split(path.sep).join('/');
const line = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };

function dir(root) {
  const set = (readJson(paths(root).projectConfigFile).folders || {}).modules;
  return typeof set === 'string' && set.trim() ? path.resolve(root, set.trim()) : paths(root).modulesDir;
}

// the folder, then the folders under „Gelesen aus“ (Einstellungen › Module › Ordner); a module lives where its top folder is
const bases = root => [dir(root), ...require('./puzzle-map').readDirs(root, 'modules')];

/** "engine/skills" → its folder, or null when it is not a path below <modules> (or a folder under „Gelesen aus“). */
function folderOf(root, id) {
  const segs = String(id || '').split('/');
  if (!segs.length || !segs.every(s => SEG.test(s))) return null;
  const all = bases(root);
  const base = all.find(b => fs.existsSync(path.join(b, segs[0], FILE))) || all.find(b => fs.existsSync(path.join(b, segs[0]))) || dir(root);
  return path.join(base, ...segs);
}
const fileRel = (root, id) => slash(path.relative(root, path.join(folderOf(root, id), FILE)));

// ── the text: fields ↔ MODULE.md (engine/lib/field-doc.js) ──

const { fieldsFor, parse, render, has } = require('./field-doc').doc(templates);

/** Trinity's part below the text: the parent, the modules it depends on, its rule sets — with paths. */
function usesBlock(root, id, data) {
  const t = textsFor(root);
  const { fields } = fieldsFor(root, data);
  const mods = [];
  const parent = id && id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '';
  if (parent && fs.existsSync(folderOf(root, parent))) mods.push(`- ${read(root, parent).name} (${t('md.uses.parent')}): ${fileRel(root, parent)}`);
  for (const x of fields.filter(f => f.kind === 'modules')) {
    for (const dep of (data.values || {})[x.id] || []) {
      if (folderOf(root, dep) && fs.existsSync(path.join(folderOf(root, dep), FILE))) mods.push(`- ${read(root, dep).name} (${x.name}): ${fileRel(root, dep)}`);
    }
  }
  const { rules, docs } = uses.targets(root, { rules: data.rules || [], docs: data.docs || [] });
  // its own conventions, then the ones its parents keep (a sub-module keeps them too)
  const own = data.conventions || [];
  const convs = [...uses.targets(root, { conventions: own }).conventions,
    ...inheritedConventions(root, id).filter(c => !own.includes(c.id))];
  if (!mods.length && !rules.length && !docs.length && !convs.length) return '';
  const parts = [];
  if (mods.length) parts.push(`${t('md.uses.modules')}\n${mods.join('\n')}\n`);
  if (docs.length) parts.push(uses.docsPart(t, docs));
  if (rules.length) parts.push(`${t('uses.rules')}\n` + rules.map(r => `- ${r.name}: ${r.file}`).join('\n') + '\n');
  if (convs.length) parts.push(`${t('uses.conventions')}\n` + convs.map(c => `- ${c.name}${c.from ? ' (' + t('md.conv.from', { name: c.from }) + ')' : ''}: ${c.file}`).join('\n') + '\n');
  return `${uses.BEGIN}\n## ${t('uses.title')}\n\n` + parts.join('\n') + uses.END + '\n';
}

function full(root, id, data) {
  const b = usesBlock(root, id, data);
  return render(root, data) + (b ? '\n' + b : '');
}

// ── the folders ──

function read(root, id) {
  let raw = '';
  try { raw = fs.readFileSync(path.join(folderOf(root, id), FILE), 'utf8'); } catch { /* an older module without MODULE.md */ }
  const data = parse(root, raw);
  return { id, ...data, name: data.name || id.split('/').pop(), raw, hasFile: !!raw };
}

/** Every module with its sub-modules, sorted by name; with its choice values (for filters). */
function tree(root) {
  const walk = (rel, top) => {
    const list = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
    const entries = rel ? list(folderOf(root, rel)) : bases(root).flatMap(list);
    return entries
      .filter((e, i, all) => e.isDirectory() && SEG.test(e.name) && all.findIndex(x => x.name === e.name) === i)
      .map(e => (rel ? rel + '/' : '') + e.name)
      .filter(id => top || fs.existsSync(path.join(folderOf(root, id), FILE)))
      .map(id => {
        const m = read(root, id);
        const { fields } = fieldsFor(root, m);
        const choices = fields.filter(x => x.kind === 'choice' && has(m.values[x.id])).map(x => ({ id: x.id, name: x.name, value: String(m.values[x.id]) }));
        return { id, name: m.name, description: m.description, template: m.template, choices, folder: slash(path.relative(root, folderOf(root, id))), subs: walk(id, false) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  };
  return walk('', true);
}

const flat = list => list.flatMap(m => [m, ...flat(m.subs)]);

/** The choice fields of all templates (one per id) — the list's filters. */
function filters(root) {
  const seen = new Map();
  for (const t of templates.list(root)) for (const x of templates.fieldsOf(t)) {
    if (x.kind !== 'choice') continue;
    const had = seen.get(x.id);
    seen.set(x.id, { id: x.id, name: had ? had.name : x.name, values: [...new Set([...(had ? had.values : []), ...x.values])] });
  }
  return [...seen.values()];
}

/**
 * The module's paths ("Wo im Code") as seen from the start folder. Module paths are written from Trinity's folder
 * ("../apps/mobile/src"), rule sets' and conventions' applies from the start folder ("apps/mobile/src/**"); a
 * workbench in its own folder (hostDir "..") needs both on one side to compare them (lib/host-paths.js).
 */
function hostPaths(root, data) {
  const H = require('./host-paths');
  const { fields } = fieldsFor(root, data);
  return fields.filter(x => x.kind === 'paths').flatMap(x => { const v = (data.values || {})[x.id]; return Array.isArray(v) ? v : String(v || '').split('\n'); })
    .map(p => H.fromRoot(root, p)).filter(Boolean);
}

// a rule set fits a module when one of its patterns and one of the module's paths share their fixed folders
function fitting(root, data) {
  const H = require('./host-paths');
  const mine = hostPaths(root, data);
  if (!mine.length) return [];
  let all = [];
  try { all = require('./rules').list(root); } catch { /* none */ }
  return all.filter(r => !(data.rules || []).includes(r.id) && r.applies.some(g => { const h = H.hostGlob(root, g); return h && mine.some(p => H.overlaps(p, h)); }))
    .map(r => r.id);
}

/**
 * Conventions whose paths (applies) meet the module's paths and that it does not keep yet (its own or from a parent).
 * One that applies everywhere reaches the AI anyway and is not suggested, a draft (status: draft) not yet.
 */
function fittingConventions(root, data, id = '') {
  const H = require('./host-paths');
  const mine = hostPaths(root, data);
  if (!mine.length) return [];
  const kept = new Set([...(data.conventions || []), ...inheritedConventions(root, id).map(c => c.id)]);
  let all = [];
  try { all = require('./conventions').list(root); } catch { /* none */ }
  return all.filter(c => !kept.has(c.id) && c.status !== 'draft' && !c.everywhere && c.applies.some(g => mine.some(p => H.overlaps(p, g)))).map(c => c.id);
}

/** The conventions the parents of a module keep, nearest parent last: { id, name, file, from }. Once each. */
function inheritedConventions(root, id) {
  const segs = String(id || '').split('/').filter(Boolean);
  const inherited = [];
  for (let i = 1; i < segs.length; i++) {
    const pid = segs.slice(0, i).join('/');
    const p = read(root, pid);
    for (const c of uses.targets(root, { conventions: p.conventions || [] }).conventions) {
      if (!inherited.some(x => x.id === c.id)) inherited.push({ ...c, from: p.name });
    }
  }
  return inherited;
}

/** One module with all it shows. all: every file its paths match, not only the first ones (registry setting „files“). */
function one(root, id, { all = false } = {}) {
  const folder = folderOf(root, id);
  if (!folder || !fs.existsSync(folder)) return { ok: false, error: 'missing' };
  const m = read(root, id);
  const parent = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '';
  const node = flat(tree(root)).find(x => x.id === id);
  const { template, local, fields } = fieldsFor(root, m);
  // each path field's files with the first sentence of their header comment, as in the registry
  const code = {};
  for (const f of fields.filter(x => x.kind === 'paths' && has((m.values || {})[x.id]))) {
    const list = Array.isArray(m.values[f.id]) ? m.values[f.id] : String(m.values[f.id]).split('\n');
    try { const reg = require('./registry'); code[f.id] = reg.codeFiles(root, list, all ? 5000 : reg.settings(root).files); } catch { /* shown as text */ }
  }
  // requirements per list field with a state column: met and partly met counted apart (lib/req-state.js)
  const RS = require('./req-state');
  const req = Object.fromEntries(fields.map(f => [f.id, RS.count(f, (m.values || {})[f.id])]).filter(([, c]) => c && c.n));
  return { ok: true, ...m, template: template.id, templateDef: template, local, parent, parentName: parent ? read(root, parent).name : '', code, req,
    folder: slash(path.relative(root, folder)), file: fileRel(root, id), subs: node ? node.subs : [],
    suggest: fitting(root, m), suggestConventions: fittingConventions(root, m, id), uses: usesBlock(root, id, m), usedBy: usedBy(root, id), inheritedConventions: inheritedConventions(root, id),
    warnings: check(root, id, m) };
}

/** Where a new module would go: { id, name, template } or { error } (md.err.<error>). create() asks the same. */
function planNew(root, input) {
  const name = line(input?.name).slice(0, 80);
  if (!name) return { error: 'name' };
  const parent = String(input?.parent || '');
  if (parent && !(folderOf(root, parent) && fs.existsSync(folderOf(root, parent)))) return { error: 'parent' };
  const id = (parent ? parent + '/' : '') + flows.toTaskSlug(name).slice(0, 40);
  if (fs.existsSync(folderOf(root, id))) return { error: 'exists' };
  // the template: the one asked for, else the parent's, else the standard one
  const want = String(input?.template || '') || (parent ? read(root, parent).template : '');
  return { id, name, template: templates.get(root, want).id };
}

/** Can a module be saved with this content? '' or why not (md.err.<reason>). save() asks the same. check() names the rest. */
function validate(root, id, data) {
  const folder = folderOf(root, id);
  if (!folder || !fs.existsSync(folder)) return 'missing';
  if (!data.name) return 'name';
  return '';
}

/**
 * What a module says that does not hold — warnings with their place, never a reason not to save:
 * [{ code, field, value, line?, row?, hint?, fix?, message }]. field: the field's name (empty for docs, rules,
 * conventions); message: the sentence in the work language (say below). lib/module-findings.js takes them per card.
 *   uses        an id in a "modules" field (Abhängigkeiten) that is no module; self: the module names itself
 *   path        a path in a "paths" field (Wo im Code) that matches no file, read like the registry reads it (from
 *               Trinity's folder). hint: the same path read from the start folder when that one matches — with
 *               hostDir ".." a module path is written "../apps/…" (lib/host-paths.js)
 *   outside     a path that leads out of the start folder
 *   value       a choice the template does not offer ("status: draft", the draft mark, passes)
 *   doc         a docs entry that leads to no document, folder or doc type (documentation.refOf)
 *   link        a relative link in the text whose target is not there; line: its line in MODULE.md as written; fix:
 *               the same link a level up or down when that exists (lib/module-links.js, when it is there)
 *   req         a value the state column of a requirement list does not know (lib/req-state.js); row: its row
 *   rule, convention   ids that do not exist
 * The module page shows them (one() › warnings), trinity_check and trinity_save pass them on.
 */
function check(root, id, data) {
  const H = require('./host-paths');
  const RS = require('./req-state');
  const out = [];
  const { fields } = fieldsFor(root, data);
  const v = data.values || {};
  const list = val => (Array.isArray(val) ? val : String(val || '').split('\n')).map(line).filter(Boolean);
  const host = paths(root).host;
  for (const f of fields) {
    const val = v[f.id];
    if (!has(val)) continue;
    if (f.kind === 'modules') for (const dep of list(val)) {
      if (dep === id) out.push({ code: 'self', field: f.name, value: dep });
      else if (!folderOf(root, dep) || !fs.existsSync(path.join(folderOf(root, dep), FILE))) out.push({ code: 'uses', field: f.name, value: dep });
    }
    if (f.kind === 'paths') for (const p of list(val)) {
      if (p.startsWith('!')) continue;   // an exclusion pattern matches nothing by itself
      if (H.fromRoot(root, p) === null) { out.push({ code: 'outside', field: f.name, value: p }); continue; }
      if (matches(root, p)) continue;
      const other = path.resolve(host) !== path.resolve(root) ? H.rootGlob(root, p) : '';
      out.push({ code: 'path', field: f.name, value: p, ...(other && other !== p && matches(root, other) ? { hint: other } : {}) });
    }
    // "status: draft" is the draft mark of every puzzle (registry.isDraft), not a choice: it passes
    const draft = f.id === 'status' && line(val) === 'draft';
    if (f.kind === 'choice' && !draft && !(f.values || []).includes(line(val))) out.push({ code: 'value', field: f.name, value: line(val) });
    const col = RS.column(f);
    if (col >= 0) (Array.isArray(val) ? val : []).filter(r => Array.isArray(r) && r.some(c => line(c))).forEach((r, i) => {
      if (RS.state(r[col]) === null) out.push({ code: 'req', field: f.name, value: line(r[col]), row: i + 1 });
    });
  }
  // docs, rule sets, conventions it links
  const D = require('./documentation');
  for (const ref of data.docs || []) { const c = D.cleanRefs([ref])[0]; if (!c || !D.refOf(root, c)) out.push({ code: 'doc', field: '', value: ref }); }
  let rules = [];
  try { rules = require('./rules').list(root).map(r => r.id); } catch { /* none */ }
  for (const r of data.rules || []) if (!rules.includes(r)) out.push({ code: 'rule', field: '', value: r });
  for (const c of unknownConventions(root, data)) out.push({ code: 'convention', field: '', value: c });
  // relative links in the text, from the module's folder, with their line in the file as it will be written and the
  // section they stand in. lib/module-links.js reads them when it is there (one reader for the page, the check page
  // and repairs; its fix: the same link a level up or down), else the plain reading below
  const folder = folderOf(root, id);
  if (folder) {
    const lines = render(root, data).split('\n');
    const sec = [];
    let section = '', fence = false;
    lines.forEach((l, i) => {
      if (/^\s*(```|~~~)/.test(l)) fence = !fence;
      else if (!fence) { const h = l.match(/^##? (.+)$/); if (h) section = line(h[1]); }
      sec[i] = section;
    });
    let LK = null;
    try { LK = require('./module-links'); } catch { /* not in this Trinity: the plain reading */ }
    if (LK && typeof LK.brokenIn === 'function') {
      for (const b of LK.brokenIn(lines.join('\n'), folder)) out.push({ code: 'link', field: sec[b.line - 1] || '', value: b.target, line: b.line, ...(b.fix ? { fix: b.fix } : {}) });
    } else {
      fence = false;
      lines.forEach((l, i) => {
        if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return; }
        if (fence || /^##? /.test(l)) return;
        for (const mm of l.replace(/`[^`]*`/g, '').matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
          const target = mm[1];
          if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#') || target.startsWith('/')) continue;
          let rel = target.split('#')[0].split('?')[0];
          try { rel = decodeURIComponent(rel); } catch { /* as written */ }
          if (rel && !fs.existsSync(path.resolve(folder, rel))) out.push({ code: 'link', field: sec[i], value: target, line: i + 1 });
        }
      });
    }
  }
  // each with its sentence in the work language (lib/module-findings.js and the command show message)
  const t = textsFor(root);
  return out.map(w => ({ ...w, message: say(t, w) }));
}

/** One warning of check() as a sentence (t: lib/i18n.js forProject; the module page has the same keys). */
function say(t, w) {
  if (w.code === 'value') return t('pzai.warn.value', { value: w.value, field: w.field });
  if (w.code === 'rule' || w.code === 'convention') return t('pzai.warn.' + w.code, { id: w.value });
  return t('md.check.' + w.code + (w.hint ? 'Hint' : ''), { field: w.field, value: w.value, line: w.line || '', row: w.row || '', hint: w.hint || '' });
}

/** Does a module path ("../apps/x", "src/**", "a/b*.ts") match a file? Read like the registry reads it. */
function matches(root, p) {
  try { const r = require('./registry').codeFiles(root, [p], 1); return r.found.some(f => !f.missing) || r.more > 0; } catch { return true; }
}

/**
 * A quiet write (an import or a script that writes many cards): create() and save() take
 *   registry false   the registries are not written (no registry.refresh); write them once at the end
 *                    (`node trinity.js registry`, or registry.build)
 *   hooks false      nothing runs after the write that touches other files: the sub-modules' "Nutzt" part is not
 *                    renewed (refreshUses below; call it once at the end). Modules fire no Trinity hook of their own.
 * With both false only the module's own MODULE.md is written. The default stays: both true.
 * files: the files written (relative to the project).
 */
function create(root, input, { commit = false, registry = true } = {}) {
  const plan = planNew(root, input);
  if (plan.error) return { ok: false, error: plan.error };
  const { id, name, template } = plan;
  const folder = folderOf(root, id);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, FILE);
  fs.writeFileSync(file, full(root, id, { name, description: input?.description, template, values: {}, rules: [], local: [] }), 'utf8');
  const r = flows.saved(root, commit, [file], 'trinity: ' + require('./i18n').commitMsg(root, 'module', { name }), false, { registry });
  return { ok: true, id, module: one(root, id), files: [slash(path.relative(root, file))], committed: !!r.committed, error: r.error || null };
}

/**
 * Renew Trinity's part of these modules and all modules below them (after a convention changed).
 * Only MODULE.md files whose text really changes are written. Returns the files written.
 */
function refreshUses(root, ids) {
  const all = flat(tree(root)).map(m => m.id);
  const hit = new Set(all.filter(m => ids.some(id => id && (m === id || m.startsWith(id + '/')))));
  const changed = [];
  for (const id of hit) {
    const m = read(root, id);
    if (!m.hasFile) continue;
    const next = full(root, id, m);
    if (next.replace(/\r\n/g, '\n') === m.raw.replace(/\r\n/g, '\n')) continue;
    const file = path.join(folderOf(root, id), FILE);
    fs.writeFileSync(file, next, 'utf-8');
    changed.push(file);
  }
  return changed;
}

/** Convention ids a module names that do not exist (it is saved anyway; its "Nutzt" part leaves them out). */
function unknownConventions(root, data) {
  let known = [];
  try { known = require('./conventions').list(root).map(c => c.id); } catch { /* none */ }
  return (data.conventions || []).filter(c => !known.includes(c));
}

/**
 * Save a module's text: read back into fields, written in order, Trinity's part renewed.
 * warnings: [{ code: 'convention', ids }] — conventions it names that do not exist (saved anyway, they reach no AI);
 * [{ code: 'long', field, max, was }] — a name or description longer than cards and lists show (kept whole).
 */
function save(root, id, raw, { commit = false, registry = true, hooks = true } = {}) {
  const folder = folderOf(root, id);
  const data = parse(root, raw);
  const bad = validate(root, id, data);
  if (bad) return { ok: false, error: bad };
  const unknown = unknownConventions(root, data);
  const file = path.join(folder, FILE);
  fs.writeFileSync(file, full(root, id, data), 'utf8');
  // its sub-modules keep its conventions too: their "Nutzt" part follows (not in a quiet write: hooks false)
  const subs = hooks ? refreshUses(root, [id]).filter(f => path.resolve(f) !== path.resolve(file)) : [];
  const r = flows.saved(root, commit, [file, ...subs], 'trinity: ' + require('./i18n').commitMsg(root, 'module', { name: data.name }), false, { registry });
  const warnings = [...(unknown.length ? [{ code: 'convention', ids: unknown }] : []), ...(data.tooLong || []).map(l => ({ code: 'long', ...l }))];
  return { ok: true, module: one(root, id), warnings, files: [file, ...subs].map(f => slash(path.relative(root, f))), committed: !!r.committed, error: r.error || null };
}

/**
 * Own fields many modules have alike → into a project template; the modules' text stays as it is (Reibung Module 5:
 * 43 Mnemorya cards carried the same six fields in `local`, a change meant 43 head lines).
 *
 *   liftLocal(root, { ids, template, name, group, min = 2, apply = false, commit = false })
 *   ids       the modules to look at (default: every module with a MODULE.md)
 *   template  the template that takes the fields: an existing one (default: the standard one; the built-in one then
 *             becomes the project's file) or a new id — a copy of the template most of these modules use, with `name`
 *   group     the name of the new group the fields go into, at the end of the template (default: md.lift.group)
 *   min       how many modules must have a field (default 2)
 * A field is lifted when every module (of ids) that has it has it the same (id, name, kind, columns, values, optional,
 * hint, after), at least `min` have it, and the template has no field of that id. They keep the order the modules
 * give them, so the text keeps its order. Modules of ids on the copied template move to a new one; every module that
 * uses the template afterwards is tried first: its text must stay the same but for the head lines template and local.
 * A module that would move but would change stays where it is (skipped); one that is on the template already and would
 * change stops the whole lift (error 'changes'). apply false (default) writes nothing: a plan.
 * → { ok, template, fields, modules, skipped: [{ id, why }], conflicts: [{ id, why }], files, applied }
 */
function liftLocal(root, { ids = null, template = '', name = '', group = '', min = 2, apply = false, commit = false } = {}) {
  const all = flat(tree(root)).map(m => m.id).filter(id => fs.existsSync(path.join(folderOf(root, id), FILE)));
  const pickIds = Array.isArray(ids) && ids.length ? all.filter(id => ids.includes(id)) : all;
  const mods = pickIds.map(id => ({ id, data: read(root, id) }));
  const tplOf = m => templates.get(root, m.data.template);
  // the template that takes them: an existing one, else a copy of the one most of these modules use
  const list = templates.list(root);
  const want = String(template || '').trim() || (list.find(x => x.standard) || {}).id;
  const existing = list.find(x => x.id === want) || null;
  const count = new Map();
  for (const m of mods) count.set(tplOf(m).id, (count.get(tplOf(m).id) || 0) + 1);
  const source = existing || templates.get(root, [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '');
  const known = new Set(templates.fieldsOf(source).map(f => f.id));
  // the own fields alike in every module that has them, in the order the modules give them
  const sig = f => JSON.stringify(f);
  const defs = new Map(), conflicts = [], seen = new Map(), before = new Map();
  for (const m of mods) {
    const own = templates.clean({ groups: [{ fields: m.data.local || [] }] }).groups[0].fields;
    own.forEach((f, i) => {
      if (!seen.has(f.id)) seen.set(f.id, seen.size);
      const had = defs.get(f.id);
      if (!had) defs.set(f.id, { def: f, n: 1 });
      else if (had.def && sig(had.def) !== sig(f)) { had.def = null; conflicts.push({ id: f.id, why: 'different' }); }
      else had.n++;
      for (const g of own.slice(i + 1)) { const k = f.id + '>' + g.id; before.set(k, (before.get(k) || 0) + 1); }
    });
  }
  let lift = [...defs.entries()].filter(([fid, x]) => x.def && x.n >= min && !known.has(fid)).map(([fid]) => fid);
  for (const fid of [...defs.keys()].filter(k => known.has(k))) conflicts.push({ id: fid, why: 'template' });
  // the order: a field another module puts before it comes first (first seen breaks a tie; a ring keeps first seen)
  const order = [];
  const left = new Set(lift);
  while (left.size) {
    const free = [...left].filter(a => ![...left].some(b => b !== a && before.get(b + '>' + a) && !before.get(a + '>' + b)));
    const next = (free.length ? free : [...left]).sort((a, b) => seen.get(a) - seen.get(b))[0];
    order.push(next); left.delete(next);
  }
  lift = order;
  const tid = existing ? existing.id : flows.toTaskSlug(want).slice(0, 40);
  if (!lift.length) return { ok: true, template: tid, fields: [], modules: [], skipped: [], conflicts, files: [], applied: false };
  const t = textsFor(root);
  const next = templates.clean({ ...source, id: tid, name: existing ? existing.name : (line(name) || want), standard: existing ? existing.standard : false,
    groups: [...source.groups, { name: line(group) || t('md.lift.group'), fields: lift.map(fid => defs.get(fid).def) }] });
  next.id = tid;
  // the trial: the text with the new template, without the lifted own fields
  const trialDoc = require('./field-doc').doc({ ...templates, get: (r, id) => (id === tid ? next : templates.get(r, id)) });
  const body = s => s.replace(/^---\n[\s\S]*?\n---\n/, '');
  const headRest = s => (s.match(/^---\n([\s\S]*?)\n---\n/) || ['', ''])[1].split('\n').filter(l => !/^(template|local):/.test(l)).join('\n');
  const lifted = new Set(lift);
  const moving = new Set(mods.filter(m => tplOf(m).id === source.id).map(m => m.id));
  const users = flat(tree(root)).map(m => m.id).filter(id => fs.existsSync(path.join(folderOf(root, id), FILE)) && (moving.has(id) || (existing && templates.get(root, read(root, id).template).id === tid)));
  const changes = [], skipped = [];
  for (const id of users) {
    const data = read(root, id);
    const was = render(root, data);
    const now = trialDoc.render(root, { ...data, template: tid, local: (data.local || []).filter(f => !lifted.has(f && f.id)) });
    const again = trialDoc.render(root, trialDoc.parse(root, now));
    if (body(now) === body(was) && headRest(now) === headRest(was) && again === now) { changes.push({ id, text: now }); continue; }
    const why = body(now) !== body(was) ? 'text' : headRest(now) !== headRest(was) ? 'head' : 'unstable';
    // one on the template already cannot stay off it: the lift stops; one that would move stays where it is
    if (existing && templates.get(root, data.template).id === tid) return { ok: false, error: 'changes', template: tid, fields: lift, modules: [], skipped: [{ id, why }], conflicts, files: [], applied: false };
    skipped.push({ id, why });
  }
  const plan = { ok: true, template: tid, fields: lift, modules: changes.map(c => c.id), skipped, conflicts, files: [], applied: false };
  if (!apply) return plan;
  // write: the template, then each module quietly, then the registries once (one commit when asked)
  const tr = templates.save(root, next, { was: existing ? tid : null });
  if (!tr.ok) return { ...plan, ok: false, error: tr.error };
  const files = [path.join(templates.dir(root), tid + '.json')];
  for (const c of changes) {
    const r = save(root, c.id, c.text, { registry: false, hooks: false });
    if (r.ok) files.push(...r.files.map(f => path.join(root, f)));
  }
  const fr = flows.saved(root, commit, files, 'trinity: ' + require('./i18n').commitMsg(root, 'module.lift', { name: next.name, n: changes.length }), false);
  return { ...plan, files: files.map(f => slash(path.relative(root, f))), applied: true, committed: !!fr.committed, error: fr.error || null };
}

/** How many modules use each template. */
function templateUse(root) {
  const n = {};
  for (const m of flat(tree(root))) { const t = templates.get(root, m.template).id; n[t] = (n[t] || 0) + 1; }
  return n;
}

/** Modules that link this rule set (for "Genutzt von"). */
function usingRule(root, rid) {
  return flat(tree(root)).filter(m => (read(root, m.id).rules || []).includes(rid)).map(m => m.id);
}

/** Modules to pick (at a skill or agent): all of them flat, each with its way ("Engine › Skills"). */
function options(root) {
  const out = [];
  const walk = (list, way, depth) => {
    for (const m of list) {
      const w = way ? way + ' › ' + m.name : m.name;
      out.push({ id: m.id, name: m.name, way: w, depth, description: m.description, choices: m.choices });
      walk(m.subs, w, depth + 1);
    }
  };
  walk(tree(root), '', 0);
  return out;
}

/** Where the MODULE.md of each linked module lies, for Trinity's "Nutzt" part. Unknown ids are skipped. */
function targets(root, ids) {
  const all = options(root);
  return (ids || []).map(id => all.find(m => m.id === id))
    .filter(m => m && fs.existsSync(path.join(folderOf(root, m.id), FILE)))
    .map(m => ({ id: m.id, name: m.way, file: fileRel(root, m.id) }));
}

/** Skills and agents that link this module (for "Genutzt von" on the module page). */
function usedBy(root, id) {
  const out = [];
  try {
    const { loadAgentFile } = require('./agents');
    for (const a of require('./workflows').agents(root)) {
      const meta = loadAgentFile(path.join(root, a.file)).meta;
      if ((Array.isArray(meta['uses-modules']) ? meta['uses-modules'] : []).includes(id)) out.push({ kind: 'agent', name: a.name });
    }
  } catch { /* none */ }
  try {
    const cfg = require('./skills').readConfig(root);
    for (const [sid, v] of Object.entries(cfg.skills || {})) if ((v.modules || []).includes(id)) out.push({ kind: 'skill', name: sid });
  } catch { /* none */ }
  try { out.push(...require('./references').extra(root, 'module', id)); } catch { /* none */ }
  return out;
}

module.exports = { dir, folderOf, tree, read, one, planNew, validate, check, say, create, save, liftLocal, unknownConventions, parse, render, full, usesBlock, refreshUses, filters, fitting, fittingConventions, hostPaths, templateUse, usingRule, options, targets, usedBy, FILE, fieldsFor };
