'use strict';

const fs   = require('node:fs');
const path = require('node:path');

const { forProject: textsFor, resolveLang } = require('./i18n');
const flows = require('./flows.js');

/**
 * Puzzles: the pieces of Trinity the AI works with through Trinity's own MCP server
 * (engine/lib/trinity-mcp.js). One puzzle is one tab of the UI — Hooks, Regelwerke, Module,
 * Skills, Agents, Aufgaben, Konventionen, Workflows, Aufgaben-Typen, Übersicht (Seiten, Widgets),
 * Dokumentation, Assets, Aussehen (der eigene Look, gespeicherte Designs), MCP-Server, Einstellungen,
 * Trinitys Gesicht und Stimme (engine/lib/puzzles-chat.js), Werkzeuge (engine/lib/puzzles-tools.js), Fokus-Profile (engine/lib/puzzles-focus.js), PFC, Live und Workspaces (engine/lib/puzzles-more.js), Bereiche und Blaupausen (engine/lib/puzzles-areas.js) —
 * and answers the same four questions, always with the functions the UI uses itself:
 *
 *   list(root)               what there is: [{ id, name, description, file, … }]
 *   read(root, id)           one of them, as fields and as the text of its file
 *   explain(root, opts)      its fields and allowed values, built new on every call from the
 *                            project (sources and events, templates, rule sets), never a fixed file
 *   plan(root, id, input)    would this work, and which files would change? Writes nothing;
 *                            a good plan carries write(), which saves it with the UI's own save
 *   remove(root, id, { how }) take one away, as the UI does (a puzzle without it cannot); how: 'entry' (assets, project
 *                            documents: only off the list, the file stays), 'folder' (a documentation folder without its content)
 *
 * check (trinity_check) shows the plan, save (trinity_save) writes the same plan — normally uncommitted,
 * so it stays under the project's changes and can be thrown away. Pages (seiten) use their engine's commits. A plan takes only the fields that
 * change: for an existing one (id given) the rest stays as it is. What the AI reads is in the work language (lib/i18n.js forProject), errors with the same
 * texts the UI shows.
 */

const slash = s => s.split(path.sep).join('/');
const rel = (root, f) => slash(path.relative(root, f));
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const same = (a, b) => String(a ?? '').replace(/\r\n/g, '\n') === String(b ?? '').replace(/\r\n/g, '\n');

/** A file the change would write: new, changed or same as now. */
function fileState(root, file, text) {
  const now = readText(file);
  return { path: rel(root, file), state: now === null ? 'new' : text === undefined || !same(now, text) ? 'changed' : 'same' };
}

const failed = (t, prefix, code) => ({ ok: false, errors: [{ code, message: t(prefix + code) }] });

/** A name or description longer than cards and lists show (field-doc NAME_MAX, DESC_MAX): kept whole, said as a warning. */
function longWarnings(t, data) {
  const { NAME_MAX, DESC_MAX } = require('./field-doc');
  const len = s => String(s || '').replace(/\s+/g, ' ').trim().length;
  return [['name', NAME_MAX], ['description', DESC_MAX]].filter(([f, max]) => len(data[f]) > max)
    .map(([f, max]) => ({ code: 'long', field: f, message: t('pzai.warn.long.' + f, { n: len(data[f]), max }) }));
}

// ── Hooks ──

const hooksPuzzle = {
  id: 'hooks',
  list(root) {
    return require('./hooks').list(root).map(h => ({ id: h.id, name: h.name, description: h.description, on: h.on, origin: h.origin, when: h.when, sources: h.sources, file: h.file }));
  },
  read(root, id) {
    const hooks = require('./hooks');
    const r = hooks.one(root, id);
    if (!r.ok) return null;
    const { ok, scripts, ...h } = r;
    return { ...h, scripts, text: hooks.render(h) };
  },
  explain(root) {
    const t = textsFor(root);
    const hooks = require('./hooks');
    // every source, as the UI offers them; one that is off keeps the hook but writes it nowhere
    const sources = require('./hook-sources').list(root, resolveLang(root))
      .map(s => ({ id: s.id, name: s.name, on: s.on, events: s.events.map(e => ({ id: e.id, label: e.label, vars: e.vars, blocks: e.blocks })) }));
    return {
      about: t('pzai.p.hooks.about'),
      file: rel(root, require('./paths').paths(root).hooksDir) + '/<id>/HOOK.md',
      fields: {
        name: { required: true },
        description: {},
        sources: { required: true, hint: t('pzai.h.sources'), values: sources.map(s => s.id) },
        when: { required: true, hint: t('pzai.h.when') },
        if: { hint: t('pzai.h.if'), ops: hooks.OPS },
        do: { required: true, hint: t('pzai.h.do'), types: hooks.ACTIONS },
        onError: { values: ['block', 'tell', 'ignore'], standard: 'block' },
        scope: { hint: t('pzai.h.scope'), values: ['always', 'referenced'], standard: 'always' },
        for: { hint: t('pzai.h.for'), values: ['team', 'me'], standard: 'team' },
        notes: {},
      },
      sources,
      examples: hooks.templates(root),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const hooks = require('./hooks');
    const before = id ? hooks.find(root, id) : null;
    if (id && !before) return failed(t, 'shk.err.', 'missing');
    const draft = hooks.clean(before ? { ...before, ...input } : input);
    const bad = hooks.validate(root, draft, id || null);
    if (bad) return failed(t, 'shk.err.', bad);
    const hid = hooks.idFor(draft, id || null);
    const p = hooks.preview(root, draft, hid);
    // a referenced hook changes where it is; any other lands in the project's own folder (a hook of Trinity's gets its copy)
    const file = before && before.origin === 'ref' ? before.abs : path.join(hooks.ownDir(root), hid, hooks.FILE);
    return { ok: true, id: hid, action: before ? 'change' : 'new', warnings: [],
      files: [fileState(root, file, p.text), ...p.targets.map(x => fileState(root, path.resolve(root, x.file)))], text: p.text,
      write: () => { const r = hooks.save(root, draft, { was: id || null }); return r.ok ? r : failed(t, 'shk.err.', r.error); } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const hooks = require('./hooks');
    const h = hooks.find(root, id);
    if (!h) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { id, puzzle: 'hooks' }) }] };
    // Trinity's and referenced hooks are not the project's to delete: they are switched off
    if (h.origin !== 'own') return { ok: false, errors: [{ code: 'shipped', message: t('pzai.err.shipped', { id }) }] };
    const r = hooks.remove(root, id);
    return r.ok ? { ok: true } : failed(t, 'shk.err.', r.error);
  },
};

// ── Regelwerke ──

const rulesPuzzle = {
  id: 'rules',
  list(root) {
    const rules = require('./rules');
    return rules.list(root).map(r => ({ id: r.id, name: r.name, description: r.description, applies: r.applies, tags: r.tags, file: rel(root, rules.fileOf(root, r.id)) }));
  },
  read(root, id) {
    const r = require('./rules').one(root, id);
    if (!r.ok) return null;
    const { ok, abs, ...rs } = r;
    return rs;
  },
  explain(root) {
    const t = textsFor(root);
    const rules = require('./rules');
    const all = rules.list(root);
    return {
      about: t('pzai.p.rules.about'),
      file: rel(root, rules.dir(root)) + '/<id>/RULES.md',
      fields: {
        id: { required: true, hint: t('pzai.r.id') },
        name: { required: true },
        description: {},
        when: {},
        applies: { hint: t('pzai.r.applies') },
        tags: { known: [...new Set(all.flatMap(r => r.tags))] },
        rules: { hint: t('pzai.r.rules'), kinds: Object.fromEntries(rules.KINDS.map(k => [k, t('rl.h.' + k)])) },
        good: {}, bad: {},
        sections: { hint: t('pzai.r.sections'), after: ['', ...rules.BLOCKS, 'end'] },
        aiSources: { hint: t('rl.aiSources.hint') },
        more: { hint: t('pzai.r.more') },
        send: { hint: t('pzai.r.send'), systems: rules.SYSTEMS },
        status: { hint: t('pzai.r.draft'), values: ['draft'] },
        adopt: { hint: t('pzai.r.adopt'), systems: rules.SYSTEMS },
        conventions: { known: require('./conventions').list(root).map(c => c.id) },
        template: { hint: t('pzai.r.template'), values: rules.templates(root).map(x => x.id) },
      },
      known: all.map(r => r.id),
      templates: rules.templates(root).map(x => ({ id: x.id, name: x.name, description: x.description, applies: x.applies, rules: x.rules })),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const rules = require('./rules');
    const before = id ? rules.list(root).find(r => r.id === id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { id, puzzle: 'rules' }) }] };
    // a new one from a template: its rules, where it applies and its examples, then what was given (Einstellungen › Regelwerke › Vorlage)
    const tpl = !before && input.template ? rules.templates(root).find(x => x.id === input.template) : null;
    if (!before && input.template && !tpl) return { ok: false, errors: [{ code: 'template', message: t('pzai.err.missing', { id: String(input.template), puzzle: 'rule-templates' }) }] };
    const start = tpl ? { description: tpl.description, when: tpl.when, applies: tpl.applies, tags: tpl.tags, rules: tpl.rules, good: tpl.good, bad: tpl.bad } : {};
    const { template, ...given } = input;
    const merged = before ? { ...before, ...given, rules: { ...before.rules, ...(isObj(given.rules) ? given.rules : {}) } }
      : { ...start, ...given, rules: { ...(start.rules || {}), ...(isObj(given.rules) ? given.rules : {}) }, id: given.id || flows.toTaskSlug(String(given.name || '')).slice(0, 64) };
    if (!String(merged.name || '').trim()) return failed(t, 'rl.err.', 'name');   // clean() would fall back to "Regelwerk"
    const rs = rules.clean(merged, root);
    const v = rules.validate(root, rs, input, id || null);
    if (v.error) return { ok: false, errors: [{ code: v.error, message: rules.problem(t, v) }] };
    const text = rules.render(root, rs);
    const files = [fileState(root, v.file, text)];
    if (before && path.resolve(rules.fileOf(root, id)) !== path.resolve(v.file)) files.push({ path: rel(root, rules.fileOf(root, id)), state: 'removed' });
    for (const x of rules.targets(root, rs)) if (x.on) files.push(fileState(root, path.resolve(root, x.path)));
    return { ok: true, id: rs.id, action: before ? 'change' : 'new', warnings: [], files, text,
      write: () => { const r = rules.save(root, merged, { was: id || null }); return r.ok ? r : failed(t, 'rl.err.', r.error); } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const r = require('./rules').remove(root, id);
    if (r.ok && r.removed) return { ok: true };
    return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { id, puzzle: 'rules' }) }] };
  },
};

// ── Vorlagen für Regelwerke (Einstellungen › Regelwerke › Vorlagen) ──

const ruleTemplatesPuzzle = {
  id: 'rule-templates',
  list(root) {
    return require('./rules').templates(root).map(x => ({ id: x.id, name: x.name, description: x.description, builtIn: !!x.builtIn, file: x.file }));
  },
  read(root, id) {
    return require('./rules').templates(root).find(x => x.id === id) || null;
  },
  explain(root) {
    const t = textsFor(root);
    const rules = require('./rules');
    return {
      about: t('pzai.p.rule-templates.about'),
      file: rel(root, path.join(require('./paths').paths(root).templatesDir, 'rules')) + '/<id>.md',
      fields: {
        name: { required: true }, description: {}, when: {},
        applies: { hint: t('pzai.r.applies') },
        tags: {},
        rules: { hint: t('pzai.r.rules'), kinds: Object.fromEntries(rules.KINDS.map(k => [k, t('rl.h.' + k)])) },
        good: {}, bad: {},
      },
      known: rules.templates(root).map(x => x.id),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const rules = require('./rules');
    const all = rules.templates(root);
    const before = id ? all.find(x => x.id === id) : null;
    if (id && !before) return missingIn(t, 'rule-templates', id);
    const merged = before ? { ...before, ...input, rules: { ...before.rules, ...(isObj(input.rules) ? input.rules : {}) } } : { ...input };
    if (!String(merged.name || '').trim()) return failed(t, 'rl.err.', 'name');
    const tid = before ? before.id : flows.toTaskSlug(String(merged.name)).slice(0, 60);
    if (!tid) return failed(t, 'rl.err.', 'id');
    const file = path.join(require('./paths').paths(root).templatesDir, 'rules', tid + '.md');
    if (!before && all.some(x => x.id === tid)) return failed(t, 'srl.tpl.err.', 'exists');
    const rs = rules.clean({ ...merged, id: tid, author: '', docs: [], conventions: [] }, root);
    const long = rules.tooLong(rs);
    if (long.length) return { ok: false, errors: [{ code: 'long', message: rules.problem(t, { error: 'long', long }) }] };
    const text = rules.render(root, rs);
    // a template Trinity ships becomes the project's own copy (same id) when changed
    return { ok: true, id: tid, action: before ? 'change' : 'new', warnings: [], files: [fileState(root, file, text)], text,
      write: () => { const r = rules.saveTemplate(root, merged, { was: before ? tid : null }); return r.ok ? r : failed(t, r.error === 'exists' ? 'srl.tpl.err.' : 'rl.err.', r.error); } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const r = require('./rules').removeTemplate(root, id);
    return r.ok ? { ok: true } : missingIn(t, 'rule-templates', id);
  },
};

// ── Module ──

const modulesPuzzle = {
  id: 'modules',
  remove(root, id) {
    const r = require('./puzzle-delete').removeModule(root, id);
    return r.ok ? removedOk(r) : missingIn(textsFor(root), 'modules', id);
  },
  list(root) {
    const modules = require('./modules');
    return modules.options(root).map(m => ({ id: m.id, name: m.name, way: m.way, description: m.description, choices: m.choices,
      file: rel(root, path.join(modules.folderOf(root, m.id), modules.FILE)) }));
  },
  read(root, id) {
    const r = require('./modules').one(root, id);
    if (!r.ok) return null;
    return { id: r.id, name: r.name, description: r.description, template: r.template, values: r.values, rules: r.rules, docs: r.docs, conventions: r.conventions,
      local: r.local, parent: r.parent, subs: r.subs.map(s => s.id), file: r.file, usedBy: r.usedBy, text: r.raw };
  },
  explain(root, { template } = {}) {
    const t = textsFor(root);
    const modules = require('./modules');
    const all = require('./module-templates').list(root);
    const pick = template ? all.filter(x => x.id === template) : all;
    return {
      about: t('pzai.p.modules.about'),
      file: rel(root, modules.dir(root)) + '/<id>/MODULE.md',
      fields: {
        id: { hint: t('pzai.m.id') },
        parent: { known: modules.options(root).map(m => m.id) },
        name: { required: true },
        description: {},
        template: { values: all.map(x => x.id), standard: (all.find(x => x.standard) || {}).id },
        values: { hint: t('pzai.m.values') },
        rules: { known: require('./rules').list(root).map(r => r.id) },
        conventions: { known: require('./conventions').list(root).map(c => c.id) },
        docs: { known: require('./documentation').options(root).map(d => d.path || d.id).filter(Boolean) },
        local: { hint: t('pzai.m.local') },
      },
      kinds: t('pzai.m.kinds'),
      templates: pick.map(x => ({ id: x.id, name: x.name, description: x.description, standard: x.standard, groups: x.groups })),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const modules = require('./modules');
    const templates = require('./module-templates');
    let mid = id, action = 'change', data;
    if (id) {
      const before = modules.read(root, id);
      const base = typeof input.text === 'string' ? modules.parse(root, input.text) : before;
      data = { ...base, ...input, values: { ...base.values, ...(isObj(input.values) ? input.values : {}) } };
      for (const [k, v] of Object.entries(data.values)) if (v === null) delete data.values[k];
      const bad = modules.validate(root, id, data);
      if (bad) return failed(t, 'md.err.', bad);
    } else {
      const plan = modules.planNew(root, input);
      if (plan.error) return failed(t, 'md.err.', plan.error);
      mid = plan.id; action = 'new';
      data = { values: {}, rules: [], docs: [], conventions: [], local: [], ...input, name: plan.name, template: plan.template };
    }
    // the same fields the UI offers: the template's, then the module's own
    const tpl = templates.get(root, data.template);
    const fields = [...templates.fieldsOf(tpl), ...templates.clean({ groups: [{ fields: data.local || [] }] }).groups[0].fields];
    const warnings = [];
    for (const k of Object.keys(data.values || {})) if (!fields.some(x => x.id === k)) warnings.push({ code: 'field', message: t('pzai.warn.field', { field: k, template: tpl.id }) });
    // what the module page names too: unknown modules, paths without a file, choices, docs, links, requirement states,
    // rule sets and conventions (modules.check) — with their place
    for (const w of modules.check(root, mid, data)) warnings.push({ code: w.code, ...(w.field ? { field: w.field } : {}), ...(w.line ? { line: w.line } : {}), ...(w.row ? { row: w.row } : {}), message: modules.say(t, w) });
    // a name or description longer than cards and lists show (field-doc NAME_MAX, DESC_MAX): kept whole, but said
    warnings.push(...longWarnings(t, data));
    const text = modules.full(root, mid, data);
    // a new one is made the way „Neues Modul“ makes it, then gets its fields like „Speichern“ does
    const write = () => {
      if (action === 'new') { const c = modules.create(root, { name: data.name, description: data.description, template: data.template, parent: data.parent }); if (!c.ok) return failed(t, 'md.err.', c.error); }
      const r = modules.save(root, mid, text);
      return r.ok ? r : failed(t, 'md.err.', r.error);
    };
    return { ok: true, id: mid, action, template: tpl.id, warnings, files: [fileState(root, path.join(modules.folderOf(root, mid), modules.FILE), text)], text, write };
  },
  // the UI has no way to delete a module; neither has the AI
};

// ── Skills ──

const LINKS = ['rules', 'modules', 'docs', 'conventions', 'hooks', 'mcp'];
const linksOf = input => Object.fromEntries(LINKS.filter(k => Array.isArray(input[k])).map(k => [k, input[k]]));
const thrown = e => ({ ok: false, errors: [{ code: 'skill', message: String(e && e.message || e) }] });

const failShipped = (t, id) => ({ ok: false, errors: [{ code: 'shipped', message: t('pzai.err.shipped', { id }) }] });
const removedOk = r => ({ ok: true, ...(r.error ? { warning: r.error } : {}) });

const skillsPuzzle = {
  id: 'skills',
  remove(root, id) {
    const t = textsFor(root);
    const r = require('./puzzle-delete').removeSkill(root, id);
    if (r.ok) return removedOk(r);
    return r.error === 'shipped' ? failShipped(t, id) : missingIn(t, 'skills', id);
  },
  list(root) {
    return require('./skills').list(root).map(x => ({ id: x.id, description: x.description, origin: x.origin, area: x.area || '', file: rel(root, x.file) }));
  },
  read(root, id) {
    const skills = require('./skills');
    const x = skills.find(root, id);
    if (!x) return null;
    const links = skills.readConfig(root).skills[id] || {};
    return { id, description: x.description, origin: x.origin, area: x.area || '', file: rel(root, x.file), usedBy: require('./references').users(root, 'skill', id), ...Object.fromEntries(LINKS.map(k => [k, links[k] || []])),
      // what it makes: name, kind, format, weight, parts (its template), place — as Brain › Skills shows it
      outputs: x.outputs.map(({ name, kind, what, location, format, weight, template, parts }) => ({ name, kind, what, location, format, weight, template, parts })), text: readText(x.file) };
  },
  explain(root) {
    const t = textsFor(root);
    const o = require('./workflows').agentOptions(root);
    return {
      about: t('pzai.p.skills.about'),
      file: rel(root, require('./skills').ownDir(root)) + '/<id>/SKILL.md',
      fields: {
        id: { required: true, hint: t('pzai.s.id') },
        description: { required: true },
        text: { hint: t('pzai.s.text') },
        sections: { hint: t('pzai.s.sections') },
        author: {}, version: {},
        rules: { known: o.rules.map(r => r.id) }, modules: { known: o.modules.map(m => m.id) }, docs: { known: o.docs.map(d => d.path || d.id).filter(Boolean) },
        conventions: { known: o.conventions.map(c => c.id) }, hooks: { known: o.hooks.map(h => h.id) }, mcp: { known: o.mcp, hint: t('pzai.s.mcp') },
        outputs: { hint: t('er.pz.outputs'), kind: ['hist', 'state', 'file'], format: require('./skills').FORMATS, weight: require('./skills').OUT_WEIGHTS },
      },
      links: t('pzai.s.links'),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const skills = require('./skills');
    const links = linksOf(input);
    if (!id) {
      // a new one: the same look-before-creating the UI's „Neuer Skill“ does
      const draft = { ...input, id: String(input.id || '').trim(), ...(typeof input.text === 'string' ? { raw: input.text } : {}) };
      let p;
      try { p = skills.planCreate(root, draft); } catch (e) { return thrown(e); }
      const files = p.rows.map(r => ({ path: r.path, state: r.kind === 'add' ? 'new' : 'changed' }));
      return { ok: true, id: draft.id, action: 'new', warnings: p.warning ? [{ code: 'shadows', message: p.warning }] : [], files, text: p.skillmd,
        write: () => {
          try { skills.create(root, draft); } catch (e) { return thrown(e); }
          const r = Object.keys(links).length ? skills.edit(root, draft.id, links) : { ok: true };
          return r.ok ? r : failed(t, 'pzai.err.', 'missing');
        } };
    }
    const x = skills.find(root, id);
    if (!x) return { ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { id, puzzle: 'skills' }) }] };
    let text = typeof input.text === 'string' ? input.text : readText(x.file);
    // results from fields: the Output table is written anew, the templates go next to SKILL.md
    const outs = Array.isArray(input.outputs) ? input.outputs : undefined;
    if (outs) text = skills.patchText(text, { outputs: outs });
    // a skill of a work area gets the project's own copy, the others change in place (skills.edit)
    const src = x.origin === 'area' ? path.join(skills.ownDir(root), id, 'SKILL.md') : x.file;
    const files = [fileState(root, src, text)];
    if (Object.keys(links).length) files.push(fileState(root, skills.configFile(root)));
    return { ok: true, id, action: 'change', warnings: [], files, text,
      write: () => { const r = skills.edit(root, id, { raw: text, ...links, ...(outs ? { outputs: outs } : {}) }); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('pzai.err.missing', { id, puzzle: 'skills' }) }] }; } };
  },
};

// ── Agents ──

const AGENT_FIELDS = ['description', 'when', 'skills', 'rules', 'modules', 'docs', 'conventions', 'hooks', 'tools', 'model', 'body', 'role', 'delegates', 'delegateSessions'];
const agentError = (t, code, id) => ({ ok: false, errors: [{ code, message: code === 'missing' ? t('pzai.err.missing', { id, puzzle: 'agents' }) : t('ag.add.err.' + code) }] });

const agentsPuzzle = {
  id: 'agents',
  list(root) {
    return require('./workflows').agents(root).map(a => ({ id: a.name, description: a.description, when: a.when, model: a.model, origin: a.origin, area: a.area, off: !!a.off, file: a.file, ...(a.origin === 'own' ? {} : { shipped: true }), ...(a.overrides ? { overrides: a.overrides } : {}) }));
  },
  read(root, id) {
    const r = require('./workflows').agentOne(root, id);
    if (!r.ok) return null;
    const { ok, abs, name, ...a } = r;
    // one Trinity brings (Modus agents, testing …) lies in its program, which an update replaces: the AI changes it
    // with trinity_save, which writes an own copy into the brain (workflows.saveAgent), never the file itself
    const shipped = a.origin === 'own' ? {} : { shipped: true, change: textsFor(root)('pzai.a.shipped', { own: rel(root, path.join(require('./paths').paths(root).agentsDir, name + '.md')) }) };
    // the sessions of its Delegierte as they are on this machine (fixed id, last one) — never in the file
    return { id: name, ...a, ...shipped, delegateState: require('./delegates').sessionsOf(root, name).delegates, usedBy: require('./references').users(root, 'agent', name) };
  },
  explain(root) {
    const t = textsFor(root);
    const w = require('./workflows');
    const o = w.agentOptions(root);
    let roles = [];
    try { roles = require('./agent-roles').roles(root).map(r => ({ id: r.id, name: r.name, description: r.description })); } catch { /* none */ }
    return {
      about: t('pzai.p.agents.about'),
      file: rel(root, require('./paths').paths(root).agentsDir) + '/<id>.md',
      fields: {
        id: { required: true, hint: t('pzai.a.id') },
        description: {}, when: {},
        role: { hint: t('pzai.a.role'), known: roles },
        skills: { known: o.skills.map(x => x.id) }, rules: { known: o.rules.map(r => r.id) }, modules: { known: o.modules.map(m => m.id) },
        docs: { known: o.docs.map(d => d.path || d.id).filter(Boolean) }, conventions: { known: o.conventions.map(c => c.id) }, hooks: { known: o.hooks.map(h => h.id) },
        tools: { hint: t('pzai.a.tools'), values: o.tools, mcp: o.mcp },
        model: { hint: t('pzai.a.model'), suggestions: o.models },
        body: { hint: t('pzai.a.body') },
        delegates: { hint: t('pzai.a.delegates'), known: w.agents(root).map(a => a.name) },
        delegateSessions: { hint: t('pzai.a.delegateSessions'), values: require('./delegates').MODES },
        delegateFixed: { hint: t('pzai.a.delegateFixed') },
      },
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const w = require('./workflows'), D = require('./delegates');
    const name = String(input.id || id || '').trim().toLowerCase();
    const before = id ? w.agentOne(root, id) : null;
    if (id && !before.ok) return agentError(t, 'missing', id);
    const bad = w.validateAgent(root, { name, was: id || null });
    if (bad) return agentError(t, bad, name);
    // the fields not given stay as they are
    const base = before ? Object.fromEntries(AGENT_FIELDS.map(k => [k, before[k]])) : {};
    const draft = { ...base, ...Object.fromEntries(AGENT_FIELDS.filter(k => input[k] !== undefined).map(k => [k, input[k]])), name, was: id || null };
    const target = path.join(require('./paths').paths(root).agentsDir, name + '.md');
    const files = [fileState(root, target)];
    if (before && before.file && path.resolve(root, before.file) !== path.resolve(target) && before.origin === 'own') files.push({ path: before.file, state: 'removed' });
    // Delegierte: unknown ones and circles are said, not refused (an agent may come later)
    const warnings = [];
    const dl = D.clean(draft.delegates || [], draft.delegateSessions || {}, name), all = w.agents(root);
    for (const x of dl.delegates.filter(x => !all.some(a => a.name === x))) warnings.push({ code: 'delegate', message: t('pzai.warn.agent', { agent: x }) });
    const graph = Object.fromEntries(all.map(a => [a.name, a.delegates || []]));
    for (const c of D.circles(graph, name, dl.delegates)) warnings.push({ code: 'circle', message: t('dlg.circle', { path: c.join(' → ') }) });
    // the fixed session of a delegate (its id or session file): private, on this machine (lib/delegates.js)
    const fixed = input.delegateFixed && typeof input.delegateFixed === 'object' ? input.delegateFixed : null;
    return { ok: true, id: name, action: before ? 'change' : 'new', warnings, files, fields: draft,
      write: () => {
        const r = w.saveAgent(root, draft);
        if (!r.ok) return agentError(t, r.error, name);
        for (const [to, v] of Object.entries(fixed || {})) { const f = D.setFixed(root, { agent: name, delegate: to, fixed: v }); if (!f.ok) return { ok: false, errors: [{ code: 'session', message: t('dlg.err.' + f.error, { name: to }) }] }; }
        return r;
      } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const r = require('./puzzle-delete').removeAgent(root, id);
    if (r.ok) return removedOk(r);
    return r.error === 'shipped' ? failShipped(t, id) : missingIn(t, 'agents', id);
  },
};

// ── Rollen: templates for new agents (Einstellungen › Agents) ──

const agentRolesPuzzle = {
  id: 'agent-roles',
  list(root) {
    return require('./agent-roles').roles(root).map(r => ({ id: r.id, name: r.name, description: r.description, origin: r.origin, file: r.file }));
  },
  read(root, id) {
    return require('./agent-roles').role(root, id);
  },
  explain(root) {
    const t = textsFor(root);
    const R = require('./agent-roles');
    const known = lib => { try { return lib(); } catch { return []; } };
    return {
      about: t('pzai.p.agent-roles.about'),
      file: rel(root, R.ownDir(root)) + '/<id>/' + R.FILE,
      fields: {
        name: { required: true }, description: {}, model: { standard: 'inherit' },
        tools: { values: [...R.TOOLS, 'mcp:<server>'] },
        skills: { known: known(() => require('./skills').list(root).map(s => s.id)) },
        rules: { known: known(() => require('./rules').list(root).map(r => r.id)) },
        conventions: { known: known(() => require('./conventions').list(root).map(c => c.id)) },
        modules: { known: known(() => require('./modules').tree(root).map(m => m.id)) },
        weights: {}, body: {},
      },
      known: R.roles(root).map(r => r.id),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const R = require('./agent-roles');
    const before = id ? R.role(root, id) : null;
    if (id && !before) return missingIn(t, 'agent-roles', id);
    const merged = before ? { ...before, ...input } : { ...input };
    const r = R.clean(merged);
    if (!r.name) return failed(t, 'sag.err.', 'name');
    const rid = before ? before.id : flows.toTaskSlug(r.name).slice(0, 60);
    if (!rid) return failed(t, 'sag.err.', 'name');
    if (!before && R.roles(root).some(x => x.id === rid && x.origin === 'own')) return failed(t, 'sag.err.', 'exists');
    // a role of Trinity's becomes the project's own copy when changed
    const file = path.join(R.ownDir(root), rid, R.FILE);
    const text = R.render(r);
    return { ok: true, id: rid, action: before ? 'change' : 'new', warnings: [], files: [fileState(root, file, text)], text,
      write: () => { const x = R.saveRole(root, merged, { was: before ? rid : null }); return x.ok ? x : failed(t, 'sag.err.', x.error); } };
  },
  remove(root, id) {
    const r = require('./agent-roles').removeRole(root, id);
    return r.ok ? { ok: true } : missingIn(textsFor(root), 'agent-roles', id);
  },
};

// ── Aufgaben ──

const tasksPuzzle = {
  id: 'tasks',
  remove(root, id) {
    const r = require('./task-archive').remove(root, id);
    return r.ok ? removedOk(r) : missingIn(textsFor(root), 'tasks', id);
  },
  // filter: the same as above board and list (lib/task-filter.js): { q, person: [name | 'ich' | '-'], kind: [id], fields: { id: [value] } }
  // and the order of the page's „Sortieren“: sort { by: '' | 'new' | 'title' | 'f:<field>', desc }
  list(root, filter = null) {
    const flows = require('./flows.js');
    if (filter && filter.archived) return require('./task-archive').list(root).map(x => ({ id: x.id, title: x.title, kind: x.kind, flow: x.flow, step: x.stepName, archived: x.at, file: x.rel }));
    const tf = require('./task-filter');
    const kinds = require('./kinds').loadAllTaskTypes(root);
    const me = filter && (filter.person || []).some(p => String(p).toLowerCase() === 'ich') ? flows.me(root) : '';
    // parent: the tasks directly below one ('-' = those below none); iteration: a sprint id ('-' = in none)
    const up = s => String(s || '').trim().toUpperCase();
    const below = x => !filter || filter.parent == null || (filter.parent === '-' ? !x.fields.parent : up(x.fields.parent) === up(filter.parent));
    const H = require('./hierarchy');
    // the sprint as the filter of the page has it: an id, '-' for none, „aktuell“ for the one of today
    if (filter && filter.iteration) filter = { ...filter, iteration: filter.iteration === '-' ? '-' : /^(aktuell|current)$/i.test(filter.iteration) ? ((H.current(root) || {}).id || '-') : flows.toTaskSlug(filter.iteration) };
    const all = flows.scanAllTasks(root, flows.loadWorkflowConfig(root));
    const kids = H.index(all).kids;
    return tf.sortTasks(all.filter(x => (!filter || tf.match(x, filter, { kinds, me })) && below(x)), filter && filter.sort, { kinds })
      .map(x => { const who = tf.people(x, kinds); return { id: x.id || x.key, title: x.title, kind: x.kind, flow: x.flow, step: x.stepName, ...(who.length ? { people: who } : {}),
        ...(x.fields.parent ? { parent: up(x.fields.parent) } : {}), ...(x.fields.iteration ? { iteration: x.fields.iteration } : {}), ...((kids.get(x.id) || []).length ? { children: kids.get(x.id).length } : {}), file: x.rel }; });
  },
  read(root, id) {
    const flows = require('./flows.js');
    let x;
    try { x = flows.lookupTaskById(root, id); } catch {
      const a = require('./task-archive').one(root, id);   // archived: to read, with archived: true
      return a.ok ? { ...a.task, text: (a.files[0] || {}).text || '', files: a.files.slice(1) } : null;
    }
    if (!x || !x.file) return null;
    const { dir, file: f, ...meta } = x;
    let others = [];
    try { others = fs.readdirSync(dir).filter(n => n.endsWith('.md') && n !== path.basename(f)).sort(); } catch { /* a single file */ }
    // the block „Ergebnisse“ as the UI shows it: per skill expected / made, every run (lib/results.js)
    let ergebnisse = null;
    try { ergebnisse = require('./results').forTask(root, meta.id); } catch { /* no runs */ }
    // where it stands in the tree: the tasks above, below, linked, its sprint (lib/hierarchy.js)
    let hierarchy = null;
    try { hierarchy = meta.id ? require('./hierarchy').about(root, meta.id) : null; } catch { /* without it */ }
    return { ...meta, file: rel(root, f), text: readText(f), files: others.map(n => ({ name: n, text: readText(path.join(dir, n)) })), ergebnisse, ...(hierarchy ? { hierarchy } : {}) };
  },
  explain(root) {
    const t = textsFor(root);
    const flows = require('./flows.js');
    const cfg = flows.loadWorkflowConfig(root);
    return {
      about: t('pzai.p.tasks.about'),
      fields: {
        title: { required: true },
        kind: { hint: t('pzai.t.kind') },
        flow: { hint: t('pzai.t.flow'), standard: (flows.selectWorkflowFlow(cfg) || {}).id || null },
        body: { hint: t('pzai.t.body') },
        step: { hint: t('pzai.t.step') },
        fields: { hint: t('pzai.t.fields') },
        archived: { hint: t('pzai.t.archived') },
        // every task, whatever its type: new with them, or later in fields
        parent: { hint: t('pzai.t.parent') },
        iteration: { hint: t('pzai.t.iteration') },
        links: { hint: t('pzai.t.links') },
        // without id: the releases and sprints of the project, or a sprint closed (the open tasks into another one)
        iterations: { hint: t('pzai.t.iterations') },
        sprint: { hint: t('pzai.t.sprint') },
      },
      flows: cfg.flows.filter(f => f.on).map(f => ({ id: f.id, name: f.name, steps: f.steps.map(x => ({ id: flows.stepFolderName(x), name: x.name })) })),
      kinds: require('./kinds').loadAllTaskTypes(root).map(k => ({ id: k.id, name: k.name, when: k.when, flow: k.flow, parts: k.parts, fields: k.fields, card: k.card, ...(k.contains && k.contains.length ? { contains: k.contains } : {}) })),
      iterations: require('./hierarchy').readIterations(root).releases,
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const flows = require('./flows.js');
    const thrownTask = e => ({ ok: false, errors: [{ code: 'task', message: String(e && e.message || e) }] });
    // archived: true puts a task into the archive, false brings it back to its status
    if (id && typeof input.archived === 'boolean') {
      const A = require('./task-archive');
      const go = input.archived ? A.archive : A.restore;
      return { ok: true, id, action: input.archived ? 'archive' : 'restore', warnings: [], files: [],
        write: () => { const r = go(root, id); return r.ok ? { ok: true, id: r.id } : { ok: false, errors: [{ code: r.error, message: t('pzai.err.missing', { id, puzzle: 'tasks' }) }] }; } };
    }
    // the project's iterations (iterations.json), the same as Einstellungen › Aufgaben › Iterationen
    if (!id && input.iterations) {
      const H = require('./hierarchy');
      const p = H.planIterations(root, input.iterations);
      if (p.problems.length) return { ok: false, errors: p.problems.map(x => ({ code: x.code, message: t('hier.err.' + x.code, { id: x.id || '' }) })) };
      return { ok: true, id: 'iterations', action: fs.existsSync(p.file) ? 'change' : 'new', warnings: [], files: [fileState(root, p.file, p.text)], text: p.text,
        write: () => { const r = H.saveIterations(root, input.iterations); return r.ok ? { ok: true } : { ok: false, errors: r.problems }; } };
    }
    // a sprint closed: { from, to } — the open tasks get the other sprint ('' = none), the sprint is marked closed
    if (!id && input.sprint) {
      const H = require('./hierarchy');
      const s = input.sprint || {};
      const p = H.planSprint(root, s.from, s.to || '');
      if (!p.ok) return { ok: false, errors: [{ code: p.error, message: H.message(root, { code: p.error, id: p.id, known: p.known }) }] };
      return { ok: true, id: p.from, action: 'change', warnings: [], files: [...p.open.map(x => ({ path: rel(root, x.file), state: 'changed' })), { path: rel(root, H.file(root)), state: 'changed' }], open: p.open.map(x => x.id), done: p.done,
        write: () => { const r = H.closeSprint(root, s.from, s.to || '', { commit: false }); return r.ok ? { ok: true, moved: r.moved } : { ok: false, errors: [{ code: r.error, message: H.message(root, { code: r.error, id: r.id, known: r.known }) }] }; } };
    }
    if (!id) {
      let p;
      const hier = { parent: input.parent, iteration: input.iteration, links: input.links };
      try { p = flows.planTask(root, { title: input.title, flow: input.flow, kind: input.kind, ...hier }); } catch (e) { return thrownTask(e); }
      return { ok: true, id: p.id, action: 'new', warnings: [], files: [{ path: rel(root, path.join(p.dir, 'task.md')), state: 'new' }],
        // the number is drawn again when it is written; the answer names the one it got
        write: () => { try { return { ok: true, id: flows.addNewTask(root, { title: String(input.title), flow: input.flow || '', kind: input.kind || '', body: input.body || '', ...hier }).id }; } catch (e) { return thrownTask(e); } } };
    }
    // parent/iteration/links given on their own (not in fields) for an existing task: the same as in fields
    const H = require('./hierarchy');
    const top = Object.fromEntries(H.FIELDS.filter(f => input[f] !== undefined).map(f => [f, input[f]]));
    if (Object.keys(top).length) input = { ...input, fields: { ...(input.fields || {}), ...top } };
    // the UI changes a task by moving it and by its fields (each in its type); its text the AI writes into its task.md
    if (input.fields && !input.step) {
      let p;
      try { p = flows.planFields(root, id, input.fields); } catch (e) { return thrownTask(e); }
      const errors = p.problems.map(x => (H.FIELDS.includes(x.field) || x.code === 'kind-unknown' ? { code: x.code, field: x.field, message: H.message(root, x) } : { code: x.code === 'unknown' ? 'field' : 'value', field: x.field,
        message: x.code === 'unknown' ? t('pzai.t.nofield', { field: x.field }) : t('pzai.t.badvalue', { field: x.field, type: t('ftype.' + (x.code === 'choice' ? 'choice' : x.code)), values: (x.values || []).join(' | ') }) }));
      if (errors.length) return { ok: false, errors };
      return { ok: true, id: p.task.id, action: 'change', warnings: [], files: [fileState(root, p.file, p.text)], values: p.values,
        write: () => { try { flows.setTaskFields(root, id, input.fields, { commit: false }); return { ok: true }; } catch (e) { return thrownTask(e); } } };
    }
    if (!input.step) return { ok: false, errors: [{ code: 'step', message: t('pzai.t.change') }] };
    let m;
    try { m = flows.planMove(root, id, String(input.step)); } catch (e) { return thrownTask(e); }
    const files = path.resolve(m.to) === path.resolve(m.task.dir) ? [] : [{ path: rel(root, m.task.dir), state: 'removed' }, { path: rel(root, m.to), state: 'new' }];
    return { ok: true, id: m.task.id, action: 'change', warnings: [], files, step: m.step.name,
      // the step may start the type's workflow (TYPE.md start-at:): the AI reads its job in the answer
      write: () => { try { const r = flows.moveTaskToStep(root, id, String(input.step), { commit: false }); return r.auftrag ? { ok: true, auftrag: r.auftrag.text } : { ok: true }; } catch (e) { return thrownTask(e); } } };
  },
  // the UI has no way to delete a task; neither has the AI
};

const missingIn = (t, puzzle, id) => ({ ok: false, errors: [{ code: 'missing', message: t('pzai.err.missing', { id, puzzle }) }] });

// ── Konventionen ──

const conventionsPuzzle = {
  id: 'conventions',
  list(root) {
    const cv = require('./conventions');
    return cv.list(root).map(c => ({ id: c.id, name: c.name, description: c.description, tags: c.tags, applies: c.applies, everywhere: c.everywhere, status: c.status, file: rel(root, cv.fileOf(root, c.id)) }));
  },
  read(root, id) {
    const cv = require('./conventions');
    const r = cv.one(root, id);
    if (!r.ok) return null;
    const { ok, ...c } = r;
    return { ...c, file: rel(root, cv.fileOf(root, id)), text: readText(cv.fileOf(root, id)) };
  },
  explain(root) {
    const t = textsFor(root);
    const cv = require('./conventions');
    const all = cv.list(root);
    return {
      about: t('pzai.p.conventions.about'),
      file: rel(root, cv.dir(root)) + '/<id>/' + cv.FILE,
      // kind and ui are for the form in Einstellungen › Konventionen (components/PuzzleFields.js): how a field is shown and the UI's own label
      fields: {
        // the id only for a new one (the editor asks for it itself, outside the form)
        id: { hint: t('pzai.c.id') },
        name: { required: true, kind: 'text', ui: 'cv.f.name', ph: 'cv.f.name.ph' },
        description: { kind: 'text', ui: 'cv.f.desc', ph: 'cv.f.desc.ph' },
        tags: { known: [...new Set(all.flatMap(c => c.tags))], kind: 'tags', ui: 'cv.f.tags' },
        // where it applies without anyone naming it (the part trinity:conventions in every instruction file)
        everywhere: { hint: t('pzai.c.everywhere'), kind: 'switch', ui: 'cv.f.everywhere', ph: 'cv.f.everywhere.ph' },
        applies: { hint: t('pzai.c.applies'), kind: 'lines', ui: 'cv.f.applies', ph: 'cv.f.applies.ph', note: 'cv.f.applies.note' },
        status: { hint: t('pzai.c.status'), values: ['draft'] },
        parts: { hint: t('pzai.c.parts'), kind: 'parts', ui: 'cv.parts' },
      },
      form: [{ fields: ['name', 'description', 'tags'] }, { box: 'cv.where', fields: ['everywhere', 'applies'] }, { box: 'cv.parts', fields: ['parts'] }],
      examples: cv.templates(root).map(x => ({ id: x.id, name: x.name, description: x.description, parts: x.parts })),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const cv = require('./conventions');
    const before = id ? cv.list(root).find(c => c.id === id) : null;
    if (id && !before) return missingIn(t, 'conventions', id);
    const merged = before ? { ...before, ...input } : input;
    const c = cv.clean(merged);
    const want = id ? '' : input.id;
    const bad = cv.validate(root, c, id || null, want);
    if (bad) return failed(t, 'cv.err.', bad);
    const cid = cv.idFor(c, id || null, want);
    const text = cv.render(cv.hostApplies(root, c));
    return { ok: true, id: cid, action: before ? 'change' : 'new', warnings: [], files: [fileState(root, cv.fileOf(root, cid), text)], text,
      write: () => { const r = cv.save(root, merged, { was: id || null }); return r.ok ? r : failed(t, 'cv.err.', r.error); } };
  },
  remove(root, id) {
    const r = require('./conventions').remove(root, id);
    return r.ok ? { ok: true } : missingIn(textsFor(root), 'conventions', id);
  },
};

// ── Workflows ──

const WF_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const wfFile = (root, id) => path.join(require('./workflows').dir(root), id + '.md');

const workflowsPuzzle = {
  id: 'workflows',
  list(root) {
    return require('./workflows').list(root).map(w => ({ id: w.id, name: w.name, description: w.description, when: w.when, agents: [...new Set(w.nodes.map(n => n.agent))], file: rel(root, wfFile(root, w.id)) }));
  },
  read(root, id) {
    const w = require('./workflows').list(root).find(x => x.id === id);
    return w ? { ...w, missingAgents: require('./references').missingAgents(root, w.nodes.map(n => n.agent)), file: rel(root, wfFile(root, id)), text: readText(wfFile(root, id)) } : null;
  },
  explain(root) {
    const t = textsFor(root);
    const w = require('./workflows');
    return {
      about: t('pzai.p.workflows.about'),
      file: rel(root, w.dir(root)) + '/<id>.md',
      fields: {
        id: { hint: t('pzai.w.id') }, name: { required: true }, description: {}, when: {},
        nodes: { hint: t('pzai.w.nodes'), agents: w.agents(root).map(a => a.name) },
        edges: { hint: t('pzai.w.edges'), types: ['next', 'lead'] },
        relations: { hint: t('pzai.w.relations') },
        notes: { hint: t('pzai.w.notes') },
      },
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const w = require('./workflows');
    const before = id ? w.list(root).find(x => x.id === id) : null;
    if (id && !before) return missingIn(t, 'workflows', id);
    const merged = before ? { ...before, ...input, id } : { ...input, id: String(input.id || '') || flows.toTaskSlug(String(input.name || '')).slice(0, 60) };
    // nodes without a place are set side by side, so the drawing in the UI is readable
    if (Array.isArray(merged.nodes)) merged.nodes = merged.nodes.map((n, i) => (n && (n.x === undefined || n.y === undefined) ? { ...n, x: 60 + i * 240, y: 120 } : n));
    const wf = w.clean(merged);
    if (!WF_ID.test(wf.id)) return { ok: false, errors: [{ code: 'id', message: t('pzai.err.id') }] };
    // the UI's save would write over one of the same id; a new one from the AI must not
    if (!before && fs.existsSync(wfFile(root, wf.id))) return { ok: false, errors: [{ code: 'exists', message: t('pzai.err.exists', { id: wf.id, puzzle: 'workflows' }) }] };
    const known = w.agents(root).map(a => a.name);
    const warnings = [...new Set(wf.nodes.map(n => n.agent))].filter(a => !known.includes(a)).map(a => ({ code: 'agent', message: t('pzai.warn.agent', { agent: a }) }));
    const text = w.render(root, wf);
    return { ok: true, id: wf.id, action: before ? 'change' : 'new', warnings, files: [fileState(root, wfFile(root, wf.id), text)], text,
      write: () => { const r = w.save(root, merged, { was: id || null }); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('pzai.err.id') }] }; } };
  },
  remove(root, id) {
    const r = require('./workflows').remove(root, id);
    return r.ok && r.removed ? { ok: true } : missingIn(textsFor(root), 'workflows', id);
  },
};

// ── Checklists (Aufgaben › Checklists; lib/checklists.js): one folder per list with CHECKLIST.md, shared like every puzzle ──

const checklistsPuzzle = {
  id: 'checklists',
  list(root) {
    return require('./checklists').list(root).map(x => ({ id: x.id, name: x.title, description: x.description, file: x.file }));
  },
  read(root, id) { return require('./checklists').one(root, id); },
  explain(root) {
    const t = textsFor(root), C = require('./checklists');
    return { about: t('pzai.p.checklists.about'), file: rel(root, C.dirOf(root)) + '/<id>/' + C.FILE };
  },
  remove(root, id) {
    const r = require('./checklists').act(root, id, { act: 'remove' });
    return r.ok ? { ok: true } : missingIn(textsFor(root), 'checklists', id);
  },
};

// ── Aufgaben-Typen ──

const taskTypesPuzzle = {
  id: 'task-types',
  list(root) {
    const k = require('./kinds');
    return k.loadAllTaskTypes(root).map(x => ({ id: x.id, name: x.name, when: x.when, flow: x.flow, builtIn: !!x.builtin, file: x.builtin ? '' : rel(root, path.join(k.taskTypesFolder(root), x.id, 'TYPE.md')) }));
  },
  read(root, id) {
    const k = require('./kinds');
    const x = k.loadAllTaskTypes(root).find(y => y.id === id);
    if (!x) return null;
    const f = path.join(k.taskTypesFolder(root), id, 'TYPE.md');
    const source = require('./sources').loadSourcesConfig(root).sources.find(s => s.kind === id) || null;
    return { ...x, file: x.builtin ? '' : rel(root, f), text: x.builtin ? '' : readText(f), source };
  },
  explain(root) {
    const t = textsFor(root);
    const k = require('./kinds');
    const flowsLib = require('./flows');
    const S = require('./sources');
    return {
      about: t('pzai.p.task-types.about'),
      file: rel(root, k.taskTypesFolder(root)) + '/<id>/TYPE.md',
      fields: {
        name: { required: true }, when: {},
        flow: { known: flowsLib.loadWorkflowConfig(root).flows.filter(f => f.on).map(f => f.id) },
        workflow: { hint: t('pzai.k.workflow'), known: require('./workflows').list(root).map(w => w.id) },
        startAt: { hint: t('pzai.k.startAt') },
        jobFor: { hint: t('pzai.k.jobFor'), known: require('./kinds').JOB_FOR },
        parts: { hint: t('pzai.k.parts'), standard: k.PARTS, about: k.ABOUT },
        // Phasen (lib/phases.js): per section its Modus agent and whether it is checked; the agent at the end; start the next Modus
        modes: { hint: t('pzai.k.modes'), standard: k.MODES, known: require('./workflows').agents(root).map(a => a.name) },
        check: { hint: t('pzai.k.check') },
        abschluss: { hint: t('pzai.k.abschluss') },
        autoStart: { hint: t('pzai.k.autoStart') },
        fields: { hint: t('pzai.k.fields'), types: k.TYPES },
        card: { hint: t('pzai.k.card') },
        body: { hint: t('pzai.k.body') },
        source: { hint: t('pzai.k.source'), types: S.TYPES, auth: S.AUTH, triggers: S.TRIGGERS, presets: S.PRESETS,
          // for type mcp: the servers it can call (trinity_read with mcp shows a server's tools once it was tested)
          mcp: { hint: t('pzai.k.mcp'), servers: require('./mcp').list(root).filter(s => s.on).map(s => ({ id: s.id, name: s.name, tested: !!s.tested })) } },
      },
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const k = require('./kinds');
    // Trinity's own "Standard" can be changed too: it becomes the project's own type
    const found = id ? k.loadAllTaskTypes(root).find(x => x.id === id) : null;
    if (id && !found) return missingIn(t, 'task-types', id);
    const before = found && !found.builtin ? found : null;
    // source: a connected source saved with the type (Einstellungen › Aufgaben) — undefined leaves it, null takes it away
    let { source, ...given } = input;
    const merged = found ? { ...found, ...given } : given;
    const S = require('./sources');
    let warnings = [];
    if (source) {
      try { source = S.normalizeSourceEntry(source); } catch (e) { return { ok: false, errors: [{ code: 'source', message: String(e && e.message || e) }] }; }
      if (source.type === 'mcp' && !require('./mcp').find(root, String(source.connect.server || ''))) return { ok: false, errors: [{ code: 'source', message: t('pzai.k.nomcp', { id: String(source.connect.server || '') }) }] };
      // only whether each .env name is set, never its value: the human types it in
      warnings = S.checkSourceEnv(root, source).filter(e => !e.set).map(e => ({ code: 'key', message: t('pzai.k.nokey', { name: e.name }) }));
    }
    let p;
    try { p = S.planKind(root, merged, { previousId: before ? id : undefined, source }); } catch (e) { return { ok: false, errors: [{ code: 'type', message: String(e && e.message || e) }] }; }
    for (const a of require('./references').missingAgents(root, [...Object.values(p.clean.modes || {}), p.clean.abschluss])) warnings.push({ code: 'agent', message: t('pzai.warn.agent', { agent: a }) });
    const text = k.taskTypeToText(p.clean);
    // the type, its old folder when renamed, sources.json, and the instruction files whose task section changes (like the UI)
    const files = p.files.map(x => (x.removed ? { path: rel(root, x.file), state: 'removed' } : fileState(root, x.file, x.text)));
    return { ok: true, id: p.id, action: before ? 'change' : 'new', warnings, files, text,
      write: () => { try { S.saveKind(root, merged, { previousId: before ? id : undefined, source }); return { ok: true }; } catch (e) { return { ok: false, errors: [{ code: 'type', message: String(e && e.message || e) }] }; } } };
  },
  remove(root, id) {
    const k = require('./kinds');
    if (!k.loadAllTaskTypes(root).some(x => x.id === id && !x.builtin)) return missingIn(textsFor(root), 'task-types', id);
    require('./sources').removeKind(root, id);
    return { ok: true };
  },
};

// ── Übersicht: Seiten ──

// a page lives in one of two lists: the team's (in git) or one's own (this machine only)
const SCOPES = ['team', 'me'];
const pageList = (root, scope) => require('./overview').readPages(root)[scope] || [];
const findPage = (root, id) => { for (const scope of SCOPES) { const p = pageList(root, scope).find(x => x.id === id); if (p) return { scope, page: p }; } return null; };
// own folders under "Eigene Seiten" are entries of this puzzle too: id "ordner:<id>" (same files, list "folders")
const FOLDER = 'ordner:';
const folderList = (root, scope) => (require('./overview').readPages(root).folders || {})[scope] || [];
const findFolder = (root, id) => { for (const scope of SCOPES) { const x = folderList(root, scope).find(f => f.id === id); if (x) return { scope, folder: x }; } return null; };
const rawPages = (root, scope) => { const o = require('./overview'); try { const d = JSON.parse(fs.readFileSync(scope === 'me' ? o.meFile(root) : o.teamFile(root), 'utf8')); return Array.isArray(d.pages) ? d.pages : []; } catch { return []; } };

const pagesPuzzle = {
  id: 'pages',
  list(root) {
    const o = require('./overview');
    const file = scope => rel(root, scope === 'me' ? o.meFile(root) : o.teamFile(root));
    return [
      ...SCOPES.flatMap(scope => folderList(root, scope).map(x => ({ id: FOLDER + x.id, name: x.name, scope, folder: true, file: file(scope) }))),
      ...SCOPES.flatMap(scope => pageList(root, scope).map(p => ({ id: p.id, name: p.name, scope, items: p.items.length, ...(p.folder ? { folder: p.folder } : {}), file: file(scope) }))),
    ];
  },
  read(root, id) {
    if (String(id).startsWith(FOLDER)) { const x = findFolder(root, id.slice(FOLDER.length)); return x ? { ...x.folder, id: FOLDER + x.folder.id, scope: x.scope, pages: SCOPES.flatMap(sc => pageList(root, sc).filter(p => p.folder === x.folder.id).map(p => p.id)) } : null; }
    const f = findPage(root, id);
    return f ? { ...f.page, scope: f.scope } : null;
  },
  explain(root) {
    const t = textsFor(root);
    const o = require('./overview');
    return {
      about: t('pzai.p.pages.about'),
      file: rel(root, o.teamFile(root)) + ' · ' + rel(root, o.meFile(root)),
      fields: {
        name: { required: true },
        scope: { values: SCOPES, standard: 'team', hint: t('pzai.o.scope') },
        nav: { values: ['own'], hint: t('pzai.o.nav') },
        folder: { values: SCOPES.flatMap(sc => folderList(root, sc).map(x => x.id)), hint: t('pzai.o.folder') },
        items: { hint: t('pzai.o.items'), spans: o.SPANS,
          ready: o.STANDARD.items.filter(x => x.id).map(x => x.id),
          code: o.listBlocks(root).map(b => b.id),
          built: { src: ['tasks', 'commits', 'runs'], what: ['done', 'new'], by: ['week', 'kind', 'person', 'none'], view: ['bars', 'line', 'hbars', 'number'] } },
      },
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const o = require('./overview');
    // a folder: new with input.folder === true, or an id "ordner:…"; it has only a name
    if (String(id || '').startsWith(FOLDER) || (!id && input.folder === true)) {
      const fid = id ? id.slice(FOLDER.length) : '';
      const got = fid ? findFolder(root, fid) : null;
      if (fid && !got) return missingIn(t, 'pages', id);
      const scope = got ? got.scope : (input.scope === 'me' ? 'me' : 'team');
      const name = String(input.name || (got && got.folder.name) || '').trim();
      if (!name) return { ok: false, errors: [{ code: 'name', message: t('cv.err.name') }] };
      const list = folderList(root, scope);
      const next = got ? list.map(x => (x.id === fid ? { ...x, name } : x)) : [...list, { id: 'ordner-' + Date.now().toString(36), name }];
      const clean = o.cleanFolders(next);
      const saved = got ? clean.find(x => x.id === fid) : clean[clean.length - 1];
      const pages = rawPages(root, scope);
      const text = JSON.stringify({ ...(scope === 'me' ? {} : { version: 1 }), pages: o.cleanPages(pages), folders: clean }, null, 2) + '\n';
      const target = scope === 'me' ? o.meFile(root) : o.teamFile(root);
      return { ok: true, id: FOLDER + saved.id, scope, action: got ? 'change' : 'new', warnings: [], files: [fileState(root, target, text)], text,
        write: () => { o.savePages(root, scope, pages, { folders: clean }); return { ok: true }; } };
    }
    const found = id ? findPage(root, id) : null;
    if (id && !found) return missingIn(t, 'pages', id);
    const scope = found ? found.scope : (input.scope === 'me' ? 'me' : 'team');
    const list = pageList(root, scope);
    const page = found ? { ...found.page, ...input } : { name: input.name, items: input.items || [], ...(input.nav ? { nav: input.nav } : {}), ...(input.folder ? { folder: input.folder } : {}) };
    if (!String(page.name || '').trim()) return { ok: false, errors: [{ code: 'name', message: t('cv.err.name') }] };
    const next = found ? list.map(p => (p.id === id ? page : p)) : [...list, page];
    const clean = o.cleanPages(next);
    const saved = found ? clean.find(p => p.id === id) || clean[list.findIndex(p => p.id === id)] : clean[clean.length - 1];
    // what the page shows must be there: a code block that exists, a ready item Trinity knows
    const blocks = o.listBlocks(root).map(b => b.id), ready = o.STANDARD.items.filter(x => x.id).map(x => x.id);
    const warnings = [];
    for (const it of saved.items) {
      if (it.type === 'code' && !blocks.includes(it.block)) warnings.push({ code: 'block', message: t('pzai.warn.block', { id: it.block }) });
      if (!it.type && !ready.includes(it.id)) warnings.push({ code: 'item', message: t('pzai.warn.item', { id: it.id }) });
    }
    const target = scope === 'me' ? o.meFile(root) : o.teamFile(root);
    // the whole file as savePages writes it, so nobody has to open it to see the result
    const folders = folderList(root, scope);
    const text = JSON.stringify({ ...(scope === 'me' ? {} : { version: 1 }), pages: clean, ...(folders.length ? { folders } : {}) }, null, 2) + '\n';
    return { ok: true, id: saved.id, scope, action: found ? 'change' : 'new', warnings, files: [fileState(root, target, text)], page: saved, text,
      write: () => { o.savePages(root, scope, next); return { ok: true }; } };
  },
  remove(root, id) {
    const o = require('./overview');
    // a folder goes, its pages stay (loose under "Eigene Seiten")
    if (String(id).startsWith(FOLDER)) {
      const fid = id.slice(FOLDER.length);
      const got = findFolder(root, fid);
      if (!got) return missingIn(textsFor(root), 'pages', id);
      for (const scope of SCOPES) {
        const pages = rawPages(root, scope);
        const loose = pages.map(p => { if (p.folder !== fid) return p; const { folder: _f, ...rest } = p; return rest; });
        o.savePages(root, scope, loose, scope === got.scope ? { folders: folderList(root, scope).filter(x => x.id !== fid) } : {});
      }
      return { ok: true };
    }
    const f = findPage(root, id);
    if (!f) return missingIn(textsFor(root), 'pages', id);
    o.savePages(root, f.scope, pageList(root, f.scope).filter(p => p.id !== id));
    return { ok: true };
  },
};

// ── Übersicht: Widgets (Code-Blöcke) ──

// where a block shows: the pages whose items name it
const pagesWith = (root, id) => SCOPES.flatMap(scope => pageList(root, scope).filter(pg => pg.items.some(x => x.type === 'code' && x.block === id)).map(pg => ({ id: pg.id, name: pg.name, scope })));
/**
 * The page a block is put on when saved. A new block goes on a page at once (onPage, else the Übersicht's first
 * page of its scope; a block only for me never on a team page in git). A changed block keeps its pages unless
 * onPage names one. onPage "none": only the library. Returns { target, list, scope } to save, or { error }.
 */
function placeOn(root, t, p, want) {
  if (want === 'none') return {};
  if (!want && !p.isNew) return {};
  let scope = p.scope, target = null;
  const list = JSON.parse(JSON.stringify(pageList(root, scope)));
  if (want) {
    const f = findPage(root, String(want));
    if (!f) return { error: { code: 'onPage', message: t('pzai.o.onpage.missing', { id: String(want) }) } };
    if (p.scope === 'me' && f.scope === 'team') return { error: { code: 'onPage', message: t('pzai.o.onpage.me') } };
    scope = f.scope;
    const l2 = JSON.parse(JSON.stringify(pageList(root, scope)));
    target = l2.find(pg => pg.id === f.page.id);
    return finish(l2, target, scope);
  }
  target = list.find(pg => !pg.nav);
  if (!target) { target = { id: 'meine', name: t('ov.page.mine'), items: [] }; list.push(target); }
  return finish(list, target, scope);
  function finish(l, pg, sc) {
    const already = pg.items.some(x => x.type === 'code' && x.block === p.id);
    if (!already) pg.items.push({ type: 'code', block: p.id, span: p.meta.span });
    return { list: l, target: pg, scope: sc, already };
  }
}

const widgetsPuzzle = {
  id: 'widgets',
  list(root) {
    return require('./overview').listBlocks(root).map(b => ({ id: b.id, title: b.title, scope: b.scope, kind: b.kind, span: b.span, needs: b.needs, has: b.has }));
  },
  read(root, id) {
    const b = require('./overview').listBlocks(root).find(x => x.id === id);
    if (!b) return null;
    const { html, ...rest } = b;
    return { ...rest, widget: html };
  },
  explain(root) {
    const t = textsFor(root);
    const o = require('./overview');
    return {
      about: t('pzai.p.widgets.about'),
      fields: {
        title: { required: true },
        scope: { values: SCOPES, standard: 'team', hint: t('pzai.o.scope') },
        widget: { required: true, hint: t('pzai.o.widget') },
        page: { hint: t('pzai.o.page') },
        modal: { hint: t('pzai.o.modal') },
        span: { values: o.SPANS, standard: 6 },
        onPage: { values: [...SCOPES.flatMap(sc => pageList(root, sc).map(pg => pg.id)), 'none'], hint: t('pzai.o.onpage') },
        needs: { values: o.NEEDS, hint: t('pzai.o.needs') },
        triggers: { hint: t('pzai.o.triggers'), parts: Object.keys(o.PART_FILES),
          // what a part can listen to, and what a Bedingung sees (lib/channels.js), so nobody has to look it up in the code
          hooks: require('./channels').hooks(root).map(h => ({ id: h.id, name: h.name, what: h.what })),
          conditions: { saved: require('./channels').readConditions(root).map(c => ({ id: c.id, name: c.name })), code: t('pzai.o.cond') },
          example: { modal: { hook: 'git:commit', condition: { code: "neu.some(c => /^task: new /.test(c.subject || ''))" } } } },
      },
      // how a block is written: the kit for own code in a frame and the rules for blocks
      rules: o.rulesText(root),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const o = require('./overview');
    const before = id ? o.listBlocks(root).find(x => x.id === id) : null;
    if (id && !before) return missingIn(t, 'widgets', id);
    // a block Trinity brings keeps its id and becomes the team's copy
    const base = before ? { id: before.id, scope: before.scope === 'app' ? 'team' : before.scope, title: before.title, kind: before.kind, span: before.span, needs: before.needs, triggers: before.triggers, html: before.html, page: before.page, modal: before.modal } : {};
    const b = { ...base, ...input };
    if (typeof input.widget === 'string') b.html = input.widget;
    delete b.widget;
    let p;
    try { p = o.planBlock(root, b); } catch (e) { return { ok: false, errors: [{ code: 'widget', message: String(e && e.message || e) }] }; }
    // a trigger must listen to a Hook there is, and its Bedingung must be readable code
    const K = require('./channels');
    const known = K.hooks(root).map(h => h.id);
    const warnings = [];
    for (const [part, x] of Object.entries(p.meta.triggers || {})) {
      if (!known.includes(x.hook)) warnings.push({ code: 'hook', message: t('pzai.o.nohook', { hook: x.hook, part }) });
      if (x.condition && x.condition.code) { try { K.compile(x.condition.code); } catch (e) { return { ok: false, errors: [{ code: 'condition', message: String(e && e.message || e) }] }; } }
      if (x.condition && x.condition.saved && !K.readConditions(root).some(c => c.id === x.condition.saved)) warnings.push({ code: 'condition', message: t('pzai.o.nocond', { id: x.condition.saved }) });
    }
    const place = placeOn(root, t, p, input.onPage);
    if (place.error) return { ok: false, errors: [place.error] };
    const files = Object.entries(o.PART_FILES).filter(([part]) => p.parts[part].trim()).map(([part, f]) => fileState(root, path.join(p.dir, f), p.parts[part]));
    files.push(fileState(root, path.join(p.dir, 'block.json')));
    if (place.target && !place.already) files.push(fileState(root, place.scope === 'me' ? o.meFile(root) : o.teamFile(root)));
    // where it shows after saving, so the AI can tell the person (and sees a block that stands on no page)
    const onPages = place.target ? [...pagesWith(root, p.id).filter(x => x.id !== place.target.id), { id: place.target.id, name: place.target.name, scope: place.scope }] : pagesWith(root, p.id);
    if (!onPages.length) warnings.push({ code: 'onPage', message: t('pzai.o.onpage.none') });
    return { ok: true, id: p.id, scope: p.scope, action: p.isNew ? 'new' : 'change', warnings, files, onPages,
      write: () => {
        try { o.saveBlock(root, b); } catch (e) { return { ok: false, errors: [{ code: 'widget', message: String(e && e.message || e) }] }; }
        if (place.target && !place.already) o.savePages(root, place.scope, place.list);
        return { ok: true, id: p.id };
      } };
  },
  remove(root, id) {
    const o = require('./overview');
    const b = o.listBlocks(root).find(x => x.id === id);
    if (!b) return missingIn(textsFor(root), 'widgets', id);
    try { o.removeBlock(root, id, b.scope); } catch (e) { return { ok: false, errors: [{ code: 'shipped', message: String(e && e.message || e) }] }; }
    // off every page that showed it, like the UI does
    for (const scope of SCOPES) {
      const list = pageList(root, scope);
      if (!list.some(pg => pg.items.some(x => x.type === 'code' && x.block === id))) continue;
      o.savePages(root, scope, list.map(pg => ({ ...pg, items: pg.items.filter(x => !(x.type === 'code' && x.block === id)) })));
    }
    return { ok: true };
  },
};

// ── Dokumentation ──

// every piece is named by its path from the project: a Doku-Typ (its folder), a folder in it, a document
const docFail = (t, code) => ({ ok: false, errors: [{ code, message: t('dc.err.' + code) }] });
function docWhere(root, id) {
  const d = require('./documentation');
  const want = slash(String(id || '')).replace(/\/+$/, '');
  const type = d.types(root).filter(x => want === x.path || want.startsWith(x.path + '/')).sort((a, b) => b.path.length - a.path.length)[0];
  if (!type) return null;
  const rest = want === type.path ? '' : want.slice(type.path.length + 1);
  const kind = !rest ? 'type' : /\.(md|markdown|txt)$/i.test(rest) ? 'doc' : 'folder';
  return { type, rest, kind };
}
const walkDocs = (base, items, out = []) => { for (const x of items || []) { out.push({ ...x, id: base + '/' + x.id }); walkDocs(base, x.children, out); } return out; };

const docsPuzzle = {
  id: 'docs',
  remove(root, id, { how = '' } = {}) {
    const t = textsFor(root);
    const D = require('./documentation');
    const w = docWhere(root, id);
    if (!w) return missingIn(t, 'docs', id);
    if (w.type.ref && w.kind !== 'type') return { ok: false, errors: [{ code: 'readonly', message: t('pzai.err.docref') }] };
    const r = w.kind === 'type' ? D.removeType(root, w.type.path, { commit: false })
      : w.kind === 'doc' ? D.removeDoc(root, w.type.path, w.rest, { commit: false })
        : D.removeFolder(root, w.type.path, w.rest, { contents: how !== 'folder', commit: false });
    if (r.ok) return removedOk(r);
    if (r.error === 'project') return { ok: false, errors: [{ code: 'project', message: t('pzai.err.docproject') }] };
    return r.error === 'exists' ? { ok: false, errors: [{ code: 'exists', message: t('dc.err.exists') }] } : missingIn(t, 'docs', id);
  },
  list(root) {
    const d = require('./documentation');
    // file: where it lies, so it can be shared (platform-share): a type travels with its folder (DOCS.md), a folder with
    // AREA.md, a document alone. A referenced type (ref) lies elsewhere and is not the project's to share.
    const fileOf = x => (x.kind === 'type' ? x.id + '/DOCS.md' : x.kind === 'folder' ? x.id + '/AREA.md' : x.id);
    return d.types(root).flatMap(t => [
      { id: t.path, kind: 'type', name: t.name, description: t.description, ai: t.ai, readOnly: t.ref, ...(t.ref ? { ref: true } : { file: fileOf({ kind: 'type', id: t.path }) }) },
      ...walkDocs(t.path, (d.typeOne(root, t.path).children || [])).map(x => ({ id: x.id, kind: x.kind, name: x.name, ...(t.ref ? { ref: true } : { file: fileOf(x) }), ...(x.description ? { description: x.description } : {}) })),
    ]);
  },
  read(root, id) {
    const d = require('./documentation');
    const w = docWhere(root, id);
    if (!w) return null;
    if (w.kind === 'doc') { const r = d.docOne(root, w.type.path, w.rest); if (!r.ok) return null; const { ok, history, ...x } = r; return { kind: 'doc', type: w.type.path, ...x, id: w.type.path + '/' + x.id, text: x.raw }; }
    const t = d.typeOne(root, w.type.path);
    if (w.kind === 'type') { const { ok, children, ...x } = t; return { kind: 'type', ...x, contents: walkDocs(t.path, children).map(c => ({ id: c.id, kind: c.kind, name: c.name })) }; }
    const f = walkDocs(t.path, t.children).find(c => c.id === w.type.path + '/' + w.rest && c.kind === 'folder');
    return f ? { kind: 'folder', type: t.path, ...f, children: undefined, contents: walkDocs(t.path, f.children).map(c => ({ id: c.id, kind: c.kind, name: c.name })) } : null;
  },
  explain(root) {
    const t = textsFor(root);
    const d = require('./documentation');
    return {
      about: t('pzai.p.docs.about'),
      remove: t('pzai.d.remove'),
      fields: {
        kind: { values: ['doc', 'folder', 'type'], standard: 'doc', hint: t('pzai.d.kind') },
        type: { hint: t('pzai.d.type'), known: d.types(root).filter(x => !x.ref).map(x => x.path) },
        folder: { hint: t('pzai.d.folder') },
        title: { hint: t('pzai.d.title') }, name: { hint: t('pzai.d.name') },
        template: { known: require('./doc-templates').list(root).map(x => x.id) },
        preset: { hint: t('pzai.d.preset'), known: d.presets(root).map(p => p.id) },
        text: { hint: t('pzai.d.text') },
        to: { hint: t('pzai.d.to') },
        description: {}, ai: { values: ['all', 'need', 'no'], hint: t('pzai.d.ai') },
      },
      types: d.types(root).map(x => ({ path: x.path, name: x.name, templates: x.templates, default: x.default, ai: x.ai, readOnly: x.ref })),
      templates: require('./doc-templates').list(root).map(x => ({ id: x.id, name: x.name, description: x.description, groups: x.groups })),
      presets: d.presets(root).map(p => ({ id: p.id, name: p.name, description: p.description })),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const d = require('./documentation');
    const off = { commit: false };
    if (!id) {
      const kind = input.kind || 'doc';
      if (kind === 'type') {
        const p = d.planType(root, input);
        if (!p.ok) return docFail(t, p.error);
        return { ok: true, id: p.want, action: 'new', warnings: [], files: [fileState(root, path.join(p.folder, 'DOCS.md'))],
          write: () => { const r = d.createType(root, input, off); return r.ok ? { ok: true, id: r.id } : docFail(t, r.error); } };
      }
      const w = docWhere(root, input.type);
      if (!w || w.kind !== 'type') return missingIn(t, 'docs', String(input.type || ''));
      if (kind === 'folder') {
        const p = d.planFolder(root, w.type.path, input.folder || '', input.name);
        if (!p.ok) return docFail(t, p.error);
        return { ok: true, id: rel(root, p.fd), action: 'new', warnings: [], files: [fileState(root, path.join(p.fd, 'AREA.md'))],
          write: () => { const r = d.addFolder(root, w.type.path, input.folder || '', input.name, off); return r.ok ? { ok: true, id: w.type.path + '/' + r.id } : docFail(t, r.error); } };
      }
      const p = d.planDoc(root, w.type.path, input.folder || '', input);
      if (!p.ok) return docFail(t, p.error);
      // its first text from the template, or the text the AI wrote
      const own = typeof input.text === 'string' ? d.planDocText(root, p.base, path.relative(p.base, p.file), input.text) : null;
      if (own && !own.ok) return docFail(t, own.error);
      const text = own ? own.text : p.text;
      return { ok: true, id: rel(root, p.file), action: 'new', warnings: [], files: [fileState(root, p.file, text)], text,
        write: () => {
          const r = d.addDoc(root, w.type.path, input.folder || '', input, off);
          if (!r.ok) return docFail(t, r.error);
          if (own) { const s2 = d.save(root, w.type.path, { docs: { [r.id]: input.text } }, off); if (!s2.ok) return docFail(t, s2.error); }
          return { ok: true, id: w.type.path + '/' + r.id };
        } };
    }
    const w = docWhere(root, id);
    if (!w) return missingIn(t, 'docs', id);
    if (w.type.ref) return { ok: false, errors: [{ code: 'readonly', message: t('pzai.d.readonly') }] };
    // a document or folder moves with to; a document's text changes with text; the head of a type or folder with its fields
    if (input.to !== undefined && w.kind !== 'type') {
      const dest = docWhere(root, input.to);
      const toRest = dest && dest.type.path === w.type.path && dest.kind !== 'doc' ? dest.rest : null;
      if (toRest === null) return docFail(t, 'outside');
      const to = path.join(root, w.type.path, toRest, path.basename(w.rest));
      return { ok: true, id: rel(root, to), action: 'change', warnings: [], files: [{ path: w.type.path + '/' + w.rest, state: 'removed' }, fileState(root, to)],
        write: () => { const r = d.moveItem(root, w.type.path, w.rest, toRest, off); return r.ok ? { ok: true, id: w.type.path + '/' + r.id } : docFail(t, r.error); } };
    }
    if (w.kind === 'doc') {
      if (typeof input.text !== 'string') return { ok: false, errors: [{ code: 'text', message: t('pzai.d.needtext') }] };
      const p = d.planDocText(root, path.resolve(root, w.type.path), w.rest, input.text);
      if (!p.ok) return docFail(t, p.error);
      return { ok: true, id, action: 'change', warnings: [], files: [fileState(root, p.file, p.text)], text: p.text,
        write: () => { const r = d.save(root, w.type.path, { docs: { [w.rest]: input.text } }, off); return r.ok ? { ok: true } : docFail(t, r.error); } };
    }
    // the head of a type (DOCS.md) or a folder (AREA.md): what is given changes, the rest stays; not moved from here
    const cur = this.read(root, id);
    const { path: _p, ...fields } = input;
    const head = { name: cur.name, description: cur.description, templates: cur.templates, default: cur.default, ai: cur.ai, notes: cur.notes, ...fields };
    if (!String(head.name || '').trim()) return docFail(t, 'name');
    const target = path.join(root, w.type.path, w.rest, w.kind === 'type' ? 'DOCS.md' : 'AREA.md');
    const body = w.kind === 'type' ? { type: { ...head, path: w.type.path } } : { folders: { [w.rest]: head } };
    return { ok: true, id, action: 'change', warnings: [], files: [fileState(root, target)],
      write: () => { const r = d.save(root, w.type.path, body, off); return r.ok ? { ok: true } : docFail(t, r.error); } };
  },
  // the UI has no way to delete documentation; neither has the AI
};

// ── Assets ──

const assetFail = (t, code) => ({ ok: false, errors: [{ code, message: t('pzai.as.err.' + code) }] });
const isUrl = v => /^https?:\/\/\S+$/i.test(String(v || '').trim());

const assetsPuzzle = {
  id: 'assets',
  remove(root, id, { how = '' } = {}) {
    const A = require('./assets');
    const r = A.remove(root, { ...(isUrl(id) ? { url: id } : { file: id }), keep: how === 'entry' });
    if (!r.ok) return missingIn(textsFor(root), 'assets', id);
    flows.saved(root, false, r.touched, '', false);
    return { ok: true };
  },
  list(root) {
    return require('./assets').list(root).map(a => ({ id: a.url || a.file, title: a.title, type: a.type, folder: a.folder, description: a.description, ...(a.url ? { url: a.url, file: a.file } : { file: a.file }) }));
  },
  read(root, id) {
    const A = require('./assets');
    const all = A.list(root);
    const a = all.find(x => (x.url || x.file) === id);
    if (!a) return null;
    return { id, ...a, usedIn: A.usedIn(root, [a])[a.url || a.file] || [] };
  },
  explain(root) {
    const t = textsFor(root);
    const A = require('./assets');
    const cfg = A.config(root);
    return {
      about: t('pzai.p.assets.about'),
      fields: {
        from: { hint: t('pzai.as.from') }, url: { hint: t('pzai.as.url') },
        title: {}, description: {}, task: { hint: t('pzai.as.task') },
        folder: { hint: t('pzai.as.folder'), roots: A.roots(root) },
        type: { values: cfg.types.map(x => x.id) },
        to: { hint: t('pzai.as.to') },
      },
      // where things are kept, as set in Einstellungen › Assets: "" on a type = as for all types
      local: cfg.local, keep: cfg.keep,
      types: cfg.types.map(x => ({ id: x.id, ext: x.ext, store: x.store, max: x.max, over: x.over, with: x.with, local: x.local, keep: x.keep })),
      rules: cfg.rules,
      containers: A.containers(root).map(c => ({ folder: c.folder, name: c.name, about: c.about, describe: c.describe, keep: c.keep })),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const A = require('./assets');
    if (!id) {
      // a file of the project put into the library (instead of an upload), or a link to something elsewhere
      if (isUrl(input.url)) {
        const p = A.planPlace(root, { via: 'linked', url: String(input.url).trim(), title: input.title || '', type: input.type || '', folder: input.folder || '', task: input.task || '', description: input.description || '' });
        if (!p.ok) return assetFail(t, p.error);
        return { ok: true, id: String(input.url).trim(), action: 'new', warnings: [], files: [fileState(root, p.file)],
          write: () => { const r = A.place(root, { via: 'linked', url: String(input.url).trim(), title: input.title || '', type: input.type || '', folder: input.folder || '', task: input.task || '', description: input.description || '', who: 'Trinity' }); return r.ok ? { ok: true, id: String(input.url).trim() } : assetFail(t, r.error); } };
      }
      const from = path.resolve(root, String(input.from || ''));
      const back = path.relative(root, from);
      if (!input.from || back.startsWith('..') || path.isAbsolute(back) || !fs.existsSync(from) || !fs.statSync(from).isFile()) return assetFail(t, 'from');
      const place = { via: 'uploaded', name: path.basename(from), from, title: input.title || '', task: input.task || '', folder: input.folder || '', description: input.description || '' };
      const p = A.planPlace(root, place);
      if (!p.ok) return assetFail(t, p.error);
      return { ok: true, id: rel(root, p.file), action: 'new', warnings: p.local ? [{ code: 'local', message: t('pzai.as.local') }] : [], files: [fileState(root, p.file)],
        write: () => { const r = A.place(root, place); return r.ok ? { ok: true, id: r.file } : assetFail(t, r.error); } };
    }
    const a = A.list(root).find(x => (x.url || x.file) === id);
    if (!a) return missingIn(t, 'assets', id);
    const where = a.url ? { file: a.file, url: a.url } : { file: a.file };
    if (input.to !== undefined) {
      const toDir = path.resolve(root, String(input.to));
      if (!A.roots(root).some(r => rel(root, toDir) === r || rel(root, toDir).startsWith(r + '/'))) return assetFail(t, 'outside');
      return { ok: true, id, action: 'change', warnings: [], files: [{ path: a.file, state: a.url ? 'changed' : 'removed' }, fileState(root, path.join(toDir, a.url ? 'ASSETS.md' : path.basename(a.file)))],
        write: () => { const r = A.move(root, { ...where, to: input.to }); return r.ok ? { ok: true, id: a.url || r.file } : assetFail(t, r.error); } };
    }
    if (typeof input.description !== 'string') return { ok: false, errors: [{ code: 'what', message: t('pzai.as.what') }] };
    return { ok: true, id, action: 'change', warnings: [], files: [fileState(root, path.join(path.dirname(path.resolve(root, a.file)), 'ASSETS.md'))],
      write: () => { const f = A.describe(root, { ...where, text: input.description }); return f ? { ok: true } : assetFail(t, 'missing'); } };
  },
  // the UI has no way to delete an asset; neither has the AI
};

// ── Projekt-Dokumente (Memory › Projekt) ──

const projectDocsPuzzle = {
  id: 'project-docs',
  list(root) { return require('./project-docs').list(root).map(d => ({ id: d.id, name: d.name, file: d.path, linked: d.linked, required: d.id === 'description' })); },
  read(root, id) { const r = require('./project-docs').one(root, id); return r.ok ? { id: r.id, name: r.name, file: r.path, linked: r.linked, text: r.raw, required: id === 'description' } : null; },
  explain(root) {
    const t = textsFor(root);
    return { about: t('pzai.p.project-docs.about'), fields: { text: { hint: t('pzai.pd.text') } }, remove: t('pzai.pd.remove') };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const D = require('./project-docs');
    const before = id ? D.one(root, id) : null;
    if (!before || !before.ok) return missingIn(t, 'project-docs', id);
    if (typeof input.text !== 'string') return { ok: false, errors: [{ code: 'text', message: t('pzai.pd.text') }] };
    // a description longer than cards and lists show (field-doc DESC_MAX) is kept whole: the AI is told before
    const warnings = /^---\r?\n[\s\S]*?^template:/m.test(input.text) ? longWarnings(t, D.parseText(root, input.text)) : [];
    return { ok: true, id, action: 'change', warnings, files: [fileState(root, path.resolve(root, before.path), input.text)], text: input.text,
      write: () => { const r = D.save(root, id, input.text); return r.ok ? r : missingIn(t, 'project-docs', id); } };
  },
  remove(root, id, { how = '' } = {}) {
    const t = textsFor(root);
    const r = require('./project-docs').removeEntry(root, id, { file: how !== 'entry' });
    if (r.ok) return removedOk(r);
    return r.error === 'required' ? { ok: false, errors: [{ code: 'required', message: t('pzai.err.required', { id }) }] } : missingIn(t, 'project-docs', id);
  },
};

// ── Aussehen ──

// the design types of Einstellungen › Aussehen with their versions (ui/app/themes/design/types.json)
function designTypes(root) {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(require('./paths').paths(root).uiDir, 'app', 'themes', 'design', 'types.json'), 'utf8'));
    return { types: (t.types || []).map(x => ({ id: x.id, versions: (x.versions || []).map(v => v.id) })), suggest: t.suggest || [] };
  } catch { return { types: [], suggest: [] }; }
}
/** What a design names that Trinity does not have: a type or a version of it. */
function designWarnings(root, t, d) {
  if (!d) return [];
  const known = designTypes(root).types.find(x => x.id === d.type);
  if (!known) return [{ code: 'design', message: t('pzai.l.type', { type: d.type }) }];
  return known.versions.includes(d.version) ? [] : [{ code: 'design', message: t('pzai.l.version', { type: d.type, version: d.version }) }];
}
/** What the cleaning dropped: the AI is told instead of it vanishing quietly. */
function dropped(t, input, kept, keys) {
  return keys.filter(k => input[k] !== undefined && kept[k] === undefined).map(k => ({ code: 'dropped', field: k, message: t('pzai.l.dropped', { field: k }) }));
}

const lookPuzzle = {
  id: 'look',
  list() {
    const l = require('./look-file').read();
    return [{ id: 'me', file: l.path, mode: l.look && l.look.mode, design: l.look && l.look.design }];
  },
  read(root, id) {
    if (id !== 'me') return null;
    const l = require('./look-file').read();
    return { id: 'me', file: l.path, ...(l.look || {}) };
  },
  explain(root) {
    const t = textsFor(root);
    const dt = designTypes(root);
    return {
      about: t('pzai.p.look.about'),
      fields: {
        lang: { hint: t('pzai.l.lang'), values: require('./i18n').LANGS },
        mode: { values: ['light', 'dark', 'system'] },
        motion: { values: ['on', 'off'] },
        scale: { hint: t('pzai.l.scale') }, space: { hint: t('pzai.l.scale') },
        design: { hint: t('pzai.l.design') + ' ' + t('pzai.l.usetheme') },
      },
      types: dt.types, suggest: dt.suggest,
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const lf = require('./look-file');
    if (id && id !== 'me') return missingIn(t, 'look', id);
    const cur = lf.read();
    const merged = { ...(cur.look || {}), ...input };
    // a value that does not hold is not taken: the one before stays, and the AI hears about it
    const lost = dropped(t, input, lf.clean(merged), ['lang', 'mode', 'motion', 'scale', 'space', 'design']);
    for (const { field: k } of lost) { if (cur.look && cur.look[k] !== undefined) merged[k] = cur.look[k]; else delete merged[k]; }
    const kept = lf.clean(merged);
    const warnings = [...lost, ...designWarnings(root, t, kept.design)];
    return { ok: true, id: 'me', action: cur.look ? 'change' : 'new', warnings, files: [{ path: cur.path, state: cur.look ? 'changed' : 'new' }], look: kept,
      write: () => ({ ok: true, ...lf.write(merged) }) };
  },
  // one's own look is changed, never deleted
};

// a saved design is named <scope>/<id>: team (in the project) or me (this person, every project)
const themeRef = id => { const m = /^(team|me)\/([a-z0-9][a-z0-9-]{0,47})$/.exec(String(id || '')); return m ? { scope: m[1], id: m[2] } : null; };

const themesPuzzle = {
  id: 'designs',
  list(root) {
    const th = require('./themes').list(root);
    return [...th.team, ...th.me].map(x => ({ ...x, id: x.scope + '/' + x.id, design: x.design || null }));
  },
  read(root, id) {
    const r = themeRef(id);
    if (!r) return null;
    const x = require('./themes').read(root, r.id, r.scope);
    return x ? { ...x, id: r.scope + '/' + x.id } : null;
  },
  explain(root) {
    const t = textsFor(root);
    const dt = designTypes(root);
    return {
      about: t('pzai.p.themes.about'),
      fields: {
        id: { hint: t('pzai.l.themeid') }, name: { required: true },
        scope: { values: ['team', 'me'], standard: 'team', hint: t('pzai.o.scope') },
        design: { hint: t('pzai.l.design') },
        brand: { hint: t('pzai.l.brand') },
        light: { hint: t('pzai.l.colors') }, dark: { hint: t('pzai.l.colors') },
        font: { display: require('./themes').FONT_NAMES, body: require('./themes').FONT_NAMES, ...require('./themes').LIMITS.font },
        layout: { nav: require('./themes').LAYOUTS, ...require('./themes').LIMITS.layout },
        icons: { values: ['trinity', 'classic'], standard: 'trinity' },
        images: { background: ['png', 'jpg', 'webp', 'mp4', 'webm'], logo: ['png', 'jpg', 'webp'], favicon: ['png', 'jpg', 'webp'], cover: ['png', 'jpg', 'webp'] },
        modes: { values: ['light', 'dark'], hint: t('pzai.l.modes') },
      },
      shipped: require('./themes').builtin(root),
      types: dt.types, suggest: dt.suggest,
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const th = require('./themes');
    const before = id ? this.read(root, id) : null;
    if (id && !before) return missingIn(t, this.id, id);
    const ref = before ? themeRef(id) : { scope: input.scope === 'me' ? 'me' : 'team', id: String(input.id || '') || flows.toTaskSlug(String(input.name || '')).slice(0, 48) };
    const bad = th.check(root, ref.id, ref.scope);
    if (bad) return { ok: false, errors: [{ code: bad, message: t('pzai.l.err.' + bad) }] };
    if (!before && th.list(root)[ref.scope].some(x => x.id === ref.id)) return { ok: false, errors: [{ code: 'exists', message: t('pzai.err.exists', { id: ref.scope + '/' + ref.id, puzzle: this.id }) }] };
    const def = before ? { ...before, ...input } : { ...input };
    // a design that does not hold is not taken: the one before stays, and the AI hears about it
    const lost = dropped(t, def, th.clean(def), ['design']);
    if (lost.length) { if (before && before.design) def.design = before.design; else delete def.design; }
    const clean = th.clean(def);
    const warnings = [...lost, ...dropped(t, input, clean, ['font', 'layout', 'images', 'icons']), ...designWarnings(root, t, clean.design)];
    const fonts = [clean.font?.display, clean.font?.body].filter(name => name && !th.FONT_NAMES.includes(name));
    const images = Object.values(clean.images || {});
    if (fonts.some(name => !th.asset(root, ref.scope, ref.id, 'fonts', name)) || images.some(name => !th.asset(root, ref.scope, ref.id, 'images', name))) {
      return { ok: false, errors: [{ code: 'asset', message: t('dp.uploadFail') }] };
    }
    const file = th.fileOf(root, ref.scope, ref.id);
    const text = JSON.stringify(clean, null, 2) + '\n';
    return { ok: true, id: ref.scope + '/' + ref.id, action: before ? 'change' : 'new', warnings, files: [ref.scope === 'team' ? fileState(root, file, text) : { path: file, state: before ? 'changed' : 'new' }], text,
      write: () => { const r = th.save(root, { id: ref.id, scope: ref.scope, def }); return r.ok ? { ok: true } : { ok: false, errors: [{ code: r.error, message: t('pzai.l.err.' + r.error) }] }; } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const r = themeRef(id);
    if (!r) return missingIn(t, this.id, String(id || ''));
    const x = require('./themes').remove(root, r);
    return x.ok && x.removed ? { ok: true } : missingIn(t, this.id, id);
  },
};

const designsPuzzle = { ...themesPuzzle };
themesPuzzle.id = 'themes';

// ── MCP-Server ──

// a key written out instead of ${NAME}: it would land in git and in every AI system's file
const LITERAL_KEY = /(token|key|secret|passw(or)?d|bearer)\b["']?\s*[:=\s]\s*["']?(?!\$\{)[^\s"'$]{8,}/i;
function keyWarnings(t, x) {
  const out = [];
  if (LITERAL_KEY.test(x.command || '')) out.push({ code: 'secret', message: t('pzai.m2.secret', { where: 'command' }) });
  for (const [k, v] of Object.entries(x.headers || {})) if (!/\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(v) && /bearer|token|key|secret|^[A-Za-z0-9._-]{20,}$/i.test(String(v))) out.push({ code: 'secret', message: t('pzai.m2.secret', { where: 'headers.' + k }) });
  return out;
}

const mcpPuzzle = {
  id: 'mcp',
  list(root) {
    return require('./mcp').list(root).map(x => ({ id: x.id, name: x.name, description: x.description, on: x.on, origin: x.origin, kind: x.kind, for: x.for,
      keys: x.keys.map(k => ({ name: k.name, set: k.set })), tested: x.tested, file: x.file }));
  },
  read(root, id) {
    const r = require('./mcp').one(root, id);
    if (!r.ok) return null;
    const { ok, ...x } = r;
    // what „Testen“ found, without the long schemas: name, what it does, whether it is released
    return { ...x, keys: x.keys.map(k => ({ name: k.name, hint: k.hint, set: k.set })),
      report: x.report ? { at: x.report.at, tools: (x.report.tools || []).map(tl => ({ name: tl.name, description: String(tl.description || '').split('\n')[0].slice(0, 200), allowed: tl.allowed })) } : null };
  },
  explain(root) {
    const t = textsFor(root);
    const M = require('./mcp');
    return {
      about: t('pzai.p.mcp.about'),
      fields: {
        name: { required: true }, description: {},
        kind: { values: ['program', 'http'], standard: 'program' },
        command: { hint: t('pzai.m2.command') }, url: { hint: t('pzai.m2.url') }, headers: { hint: t('pzai.m2.keys') },
        env: { hint: t('pzai.m2.env') },
        tools: { hint: t('pzai.m2.tools') },
        for: { values: ['team', 'me'], standard: 'team', hint: t('pzai.o.scope') },
        on: { hint: t('pzai.m2.on') },
        notes: { hint: t('pzai.m2.notes') },
      },
      templates: M.templates(root).map(x => ({ id: x.id, name: x.name, description: x.description, kind: x.kind, command: x.command, url: x.url, env: x.env, keys: x.keys })),
      keys: t('pzai.m2.keys'),
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const M = require('./mcp');
    const before = id ? M.find(root, id) : null;
    if (id && !before) return { ok: false, errors: [{ code: 'missing', message: t('mcp.err.missing') }] };
    const { on, ...fields } = input;
    const def = before ? { ...before, ...fields } : fields;
    const x = M.clean(def);
    const bad = M.validate(root, x, id || null);
    if (bad) return { ok: false, errors: [{ code: bad, message: t('mcp.err.' + bad) }] };
    const sid = M.idFor(x, id || null);
    // a key written out is never saved: it would land in git and in every AI system's file
    const secrets = keyWarnings(t, x);
    if (secrets.length) return { ok: false, errors: secrets };
    // keys only ever live in the .env: the AI names them, the person types them in Einstellungen › MCP-Server
    const env = require('./env-file').fields(root).fields;
    const missingKeys = M.needs(x).filter(k => !(env.find(f => f.name === k) || {}).set);
    const warnings = [...missingKeys.map(k => ({ code: 'key', message: t('pzai.m2.nokey', { name: k }) }))];
    // a server of Trinity's or one from elsewhere: Trinity's gets the project's own copy, a referenced one changes where it is
    const file = before && before.origin === 'ref' ? before.abs : path.join(M.dir(root), sid, M.FILE);
    const text = M.render(x);
    // what saving writes besides MCP.md: each AI system's file it goes to, and .env.example for a key it does not name yet
    const files = [fileState(root, file, text)];
    const tgs = M.preview(root, def, id || null).targets;
    for (const tg of tgs) files.push(fileState(root, path.resolve(root, tg.file)));
    // the project config remembers which servers Trinity wrote where (mcp.written) — a new one adds to it
    if (tgs.length && sid !== id) files.push(fileState(root, require('./paths').paths(root).projectConfigFile));
    const ex = require('./env-file').files(root).example;
    if (M.needs(x).some(k => !new RegExp('^' + k + '=', 'm').test(readText(ex) || ''))) files.push(fileState(root, ex));
    return { ok: true, id: sid, action: before ? 'change' : 'new', warnings, files: files.filter((f, i, a) => a.findIndex(g => g.path === f.path) === i), text,
      write: () => {
        const r = M.save(root, def, { was: id || null });
        if (!r.ok) return { ok: false, errors: [{ code: r.error, message: t('mcp.err.' + r.error) }] };
        if (typeof on === 'boolean') M.setOn(root, sid, on);
        return { ok: true, id: sid };
      } };
  },
  remove(root, id) {
    const t = textsFor(root);
    const r = require('./mcp').remove(root, id);
    if (r.ok) return { ok: true };
    return { ok: false, errors: [{ code: r.error, message: r.error === 'builtIn' ? t('mcp.builtIn.hint') : t('mcp.err.missing') }] };
  },
};

// ── Einstellungen ──

/**
 * The settings the other puzzles do not hold, each one entry with its value: { id, value, … }.
 * Sharing (what goes into git, and the push) stays with the person: the AI reads it, never sets it.
 */
const SETTINGS = {
  storage: {
    read: root => ({ value: Object.fromEntries(require('./storage-location').list(root).map(k => [k.id, k.where])), for: 'team' }),
    plan(root, t, value) {
      const S = require('./storage-location');
      if (!isObj(value) || !Object.keys(value).length) return { error: 'value' };
      for (const [kind, where] of Object.entries(value)) { const c = S.validate(kind, where, root); if (!c.ok) return { error: c.error }; }
      const files = [fileState(root, require('./paths').paths(root).projectConfigFile)];
      if (Object.hasOwn(value, 'runs')) {
        const p = S.planMove(root, 'runs', value.runs);
        if (p.ok === false) return { error: p.error };
        if (p.from !== p.to) for (const f of S.runFiles(root, p.from, p.to)) files.push({ path: rel(root, f.from), state: 'removed' }, { path: rel(root, f.to), state: 'new' });
      }
      return { files, write: () => {
        // Migrate first so a conflict cannot partially apply the other settings.
        if (Object.hasOwn(value, 'runs')) { const r = S.move(root, 'runs', value.runs); if (!r.ok) return r; }
        for (const [kind, where] of Object.entries(value)) if (kind !== 'runs') { const r = S.set(root, kind, where); if (!r.ok) return r; }
        return { ok: true };
      } };
    },
  },
  'work-language': {
    read: root => { const L = require('./languages'); return { value: L.work(root), source: require('./i18n').langSource(root), for: 'team' }; },
    plan(root, t, value) {
      const code = require('./i18n').LANGS.find(l => l.toLowerCase() === String(value || '').toLowerCase());
      if (!code) return { error: 'value' };
      return { files: [fileState(root, require('./paths').paths(root).projectConfigFile)], warnings: [{ code: 'rewrite', message: t('pzai.st.rewrite') }],
        write: () => (require('./languages').setWork(root, code) ? { ok: true } : { error: 'value' }) };
    },
  },
  'chat-language': {
    read: root => ({ value: require('./languages').chatSet(root), for: 'me' }),
    plan(root, t, value) {
      const code = value ? require('./i18n').LANGS.find(l => l.toLowerCase() === String(value).toLowerCase()) : '';
      if (value && !code) return { error: 'value' };
      return { files: [], write: () => { const r = require('./languages').setChat(root, code); return r.ok ? { ok: true } : { error: 'value' }; } };
    },
  },
  'language-check': {
    read: root => ({ value: require('./languages').checkMode(root), for: 'team' }),
    plan(root, t, value) {
      if (!['off', 'tell'].includes(value)) return { error: 'value' };
      return { files: [fileState(root, require('./paths').paths(root).projectConfigFile)], write: () => { require('./languages').setCheck(root, value); return { ok: true }; } };
    },
  },
  'ai-systems': {
    read: root => ({ value: require('./skills-place').readSettingsDraft(root).systems, for: 'team' }),
    plan(root, t, value) {
      const place = require('./skills-place');
      if (!isObj(value)) return { error: 'value' };
      const draft = place.readSettingsDraft(root);
      draft.systems = { ...draft.systems, ...Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'boolean')) };
      const p = place.plan(root, draft);
      return { files: p.rows.map(r => ({ path: r.path, state: r.kind === 'add' ? 'new' : r.kind === 'del' ? 'removed' : 'changed' })),
        write: () => { place.apply(root, draft); return { ok: true }; } };
    },
  },
  'hook-sources': {
    read: root => ({ value: Object.fromEntries(require('./hook-sources').list(root).map(x => [x.id, x.on])), for: 'team' }),
    plan(root, t, value) {
      const known = require('./hook-sources').list(root).map(x => x.id);
      if (!isObj(value) || Object.keys(value).some(k => !known.includes(k) || typeof value[k] !== 'boolean')) return { error: 'value' };
      return { files: [fileState(root, require('./paths').paths(root).projectConfigFile)],
        write: () => { for (const [id, on] of Object.entries(value)) require('./hooks').setSourceOn(root, id, on); return { ok: true }; } };
    },
  },
  agents: {
    read: root => { const { defaultPaths, ...v } = require('./agent-roles').settings(root); return { value: v, for: 'team' }; },
    plan(root, t, value) {
      if (!isObj(value)) return { error: 'value' };
      // the same rule as agent-roles.setSettings: a path inside the project
      for (const v of Object.values(isObj(value.paths) ? value.paths : {})) {
        const p = String(v || '').trim().replace(/\\/g, '/');
        if (!p || path.isAbsolute(p) || p.split('/').includes('..')) return { error: 'target', message: t('sag.err.target') };
      }
      return { files: [fileState(root, require('./paths').paths(root).projectConfigFile)],
        write: () => { const r = require('./agent-roles').setSettings(root, value); return r.ok ? { ok: true } : { error: r.error }; } };
    },
  },
  'rules-folder': {
    read: root => ({ value: rel(root, require('./rules').dir(root)), for: 'team' }),
    plan(root, t, value) {
      const R = require('./rules');
      if (typeof value !== 'string') return { error: 'value' };
      const p = R.planDir(root, value);
      if (p.error) return { error: p.error, message: t('srl.dir.err.' + p.error) };
      const files = [fileState(root, require('./paths').paths(root).projectConfigFile)];
      for (const id of p.ids) files.push({ path: rel(root, path.join(p.from, id)) + '/', state: 'removed' }, { path: rel(root, path.join(p.to, id)) + '/', state: 'new' });
      return { files, value: p.dir, write: () => { const r = R.setDir(root, value); return r.ok ? { ok: true } : { error: r.error }; } };
    },
  },
  flows: {
    read: root => ({ value: require('./flows').loadWorkflowConfig(root), for: 'team' }),
    plan(root, t, value) {
      const F = require('./flows');
      if (!isObj(value) || !Array.isArray(value.flows)) return { error: 'value' };
      const p = F.planWorkflow(root, value);
      // a renamed flow or step moves its task folders: said before, not found out after
      const warnings = p.renames.map(([from, to]) => ({ code: 'move', message: t('pzai.st.move', { from: rel(root, from), to: rel(root, to) }) }));
      // workflow.json and the instruction files whose task section changes
      const files = [fileState(root, path.join(require('./paths').paths(root).projectDir, 'workflow.json')), ...F.planInstructions(root, p.cfg).map(x => fileState(root, x.file, x.text))];
      return { files, warnings, value: p.cfg,
        write: () => { F.storeWorkflowConfig(root, value); return { ok: true }; } };
    },
  },
  sharing: {
    read: root => { const st = require('./sharing').sharingStatus(root); return { value: st, for: 'team', onlyUi: true }; },
    plan: (root, t) => ({ error: 'sharing' }),
  },
};

const settingsPuzzle = {
  id: 'settings',
  list(root) {
    const t = textsFor(root);
    return Object.keys(SETTINGS).map(id => ({ id, name: t('pzai.st.' + id), ...(SETTINGS[id].read(root).onlyUi ? { onlyUi: true } : {}) }));
  },
  read(root, id) {
    const x = SETTINGS[id];
    return x ? { id, name: textsFor(root)('pzai.st.' + id), ...x.read(root) } : null;
  },
  explain(root) {
    const t = textsFor(root);
    return {
      about: t('pzai.p.settings.about'),
      fields: { value: { required: true, hint: t('pzai.st.value') } },
      settings: {
        storage: { shape: '{ <kind>: <where> }', kinds: ['runs', 'pages', 'databases', 'tasks'], values: ['git', 'local'], fixed: { tasks: 'git' }, internalReady: false, for: 'team', hint: t('pzai.st.storage.hint') },
        'work-language': { values: require('./i18n').LANGS, for: 'team', hint: t('pzai.st.work-language.hint') },
        'chat-language': { values: ['', ...require('./i18n').LANGS], for: 'me', hint: t('pzai.st.chat-language.hint') },
        'language-check': { values: ['off', 'tell'], for: 'team', hint: t('pzai.st.language-check.hint') },
        'ai-systems': { shape: '{ claude, copilot, cursor }: true | false', for: 'team', hint: t('pzai.st.ai-systems.hint') },
        'hook-sources': { values: require('./hook-sources').list(root).map(x => x.id), shape: '{ <id>: true | false }', for: 'team' },
        agents: { shape: '{ paths: { claude, copilot }, off: [<shipped agent id>], defaults: { model, tools } } — each part optional', for: 'team', hint: t('pzai.st.agents.hint') },
        'rules-folder': { shape: '"<path in the project>"', for: 'team', hint: t('pzai.st.rules-folder.hint') },
        flows: { shape: '{ flows: [{ name, on, steps: [{ name }] }] }', for: 'team', hint: t('pzai.st.flows.hint') },
        sharing: { onlyUi: t('pzai.st.sharing.only') },
      },
    };
  },
  plan(root, id, input) {
    const t = textsFor(root);
    const x = SETTINGS[id];
    if (!x) return missingIn(t, 'settings', String(id || ''));
    const p = x.plan(root, t, input.value);
    if (p.error) return { ok: false, errors: [{ code: p.error, message: p.message || (p.error === 'sharing' ? t('pzai.st.sharing.only') : t('pzai.st.bad', { id })) }] };
    const { write, ...rest } = p;
    return { ok: true, id, action: 'change', warnings: [], ...rest,
      write: () => { const r = write(); return r.ok ? r : { ok: false, errors: [{ code: r.error, message: t('pzai.st.bad', { id }) }] }; } };
  },
  // a setting is changed, never deleted
};

const { facePuzzle, voicePuzzle } = require('./puzzles-chat');
const { toolsPuzzle } = require('./puzzles-tools');
const { windowsPuzzle } = require('./puzzles-windows');
const { cardsPuzzle } = require('./puzzles-cards');
const { commandsPuzzle } = require('./puzzles-commands');
const { promptsPuzzle } = require('./puzzles-prompts');
const { callExtPuzzle } = require('./puzzles-call-ext');
const { iconsPuzzle } = require('./puzzles-icons');
const { fokusPuzzle, fokusPlaylistsPuzzle, fokusSettingsPuzzle } = require('./puzzles-focus');
const { pfcPuzzle, livePuzzle, workspacesPuzzle } = require('./puzzles-more');
const { backgroundAgentsPuzzle, agentRunsPuzzle, agentFormatsPuzzle, agentStoragesPuzzle } = require('./puzzles-agent-runs');
const { secretsPuzzle, secretVaultsPuzzle } = require('./puzzles-secrets');
const { areasPuzzle, blueprintsPuzzle } = require('./puzzles-areas');
const { aiSystemsPuzzle } = require('./puzzles-ai-systems');
const { aiSyncPuzzle } = require('./puzzles-ai-sync');         // T-C3RC step 2: the sync   // T-C3RC: the AIs as entries
const { datenbankenPuzzle } = require('./puzzles-databases');
const { seitenPuzzle } = require('./puzzles-pages');

const PUZZLES = [hooksPuzzle, rulesPuzzle, ruleTemplatesPuzzle, modulesPuzzle, skillsPuzzle, agentsPuzzle, agentRolesPuzzle, tasksPuzzle, conventionsPuzzle, workflowsPuzzle, taskTypesPuzzle, checklistsPuzzle, pagesPuzzle, widgetsPuzzle, docsPuzzle, projectDocsPuzzle, assetsPuzzle, lookPuzzle, designsPuzzle, themesPuzzle, mcpPuzzle, settingsPuzzle, facePuzzle, voicePuzzle, cardsPuzzle, commandsPuzzle, promptsPuzzle, callExtPuzzle, toolsPuzzle, windowsPuzzle, fokusPuzzle, fokusPlaylistsPuzzle, fokusSettingsPuzzle, pfcPuzzle, livePuzzle, workspacesPuzzle, iconsPuzzle, areasPuzzle, blueprintsPuzzle, seitenPuzzle, datenbankenPuzzle, aiSystemsPuzzle, aiSyncPuzzle, backgroundAgentsPuzzle, agentRunsPuzzle, agentFormatsPuzzle, agentStoragesPuzzle, secretsPuzzle, secretVaultsPuzzle];

/** The puzzles there are, in the work language: [{ id, name, about }]. */
function all(root) {
  const t = textsFor(root);
  return PUZZLES.map(p => ({ id: p.id, name: t(`pzai.p.${p.id}`), about: t(`pzai.p.${p.id}.about`) }));
}

const ids = () => PUZZLES.map(p => p.id);

/** The puzzle with this id, or an answer that names the ones there are. */
function get(root, id) {
  const p = PUZZLES.find(x => x.id === id);
  return p ? { puzzle: p } : { error: textsFor(root)('pzai.err.puzzle', { puzzle: String(id || ''), known: ids().join(', ') }) };
}

module.exports = { all, ids, get };
