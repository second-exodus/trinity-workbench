'use strict';

const { store } = require('./field-templates');

/**
 * Vorlagen für Module (Einstellungen › Module): which fields a module has, in which groups.
 * One file per template in <brain>/templates/modules (config key
 * "folders.moduleTemplates"). How templates work: engine/lib/field-templates.js.
 */

const F = (id, name, kind, x = {}) => ({ id, name, kind, ...x });
// „Abhängigkeiten“ means one thing (2026-11-24, docs/module.md): this module's code calls or imports the other's. Being
// about the same topic is no dependency. lib/module-findings.js reports cycles through it.
const USES_HINT = 'Modules whose code this one calls or imports. What only belongs together by topic goes into the text.';
const STANDARD = {
  id: 'standard', name: 'Standard', description: 'For everything that fits no other template.', standard: true,
  groups: [
    { name: 'Basics', fields: [F('art', 'Kind', 'choice', { values: ['App', 'Service', 'Library', 'Module', 'Feature', 'Tool/script'] }),
      F('status', 'Status', 'choice', { values: ['planned', 'active', 'legacy', 'superseded', 'copy, original elsewhere'] }), F('paths', 'Where in the code', 'paths'),
      F('owners', 'Owners', 'list', { columns: ['Name', 'Role', 'Link'] })] },
    { name: 'Working on the module', fields: [F('tech', 'Technology', 'section'), F('run', 'Build, run, test', 'section'),
      F('api', 'Interfaces', 'section'), F('uses', 'Dependencies', 'modules', { hint: USES_HINT }), F('env', 'Environments and test data', 'section')] },
    { name: 'Requirements', fields: [F('req', 'Requirements', 'list', { columns: ['Requirement', 'met'] })] },
    // Quelle: optional — written only when a row names one, so older cards keep their three columns (Reibung Module 14)
    { name: 'Knowledge', fields: [F('traps', 'Pitfalls', 'section', { hint: 'One point per pitfall: what happens and why, ending with “Source: …” (doc, commit or file).' }),
      F('why', 'Decisions', 'list', { columns: ['Date', 'Decision', 'Why', 'Source'], optional: ['Source'] }),
      F('terms', 'Glossary', 'list', { columns: ['Term', 'Meaning'] })] },
  ],
};

module.exports = store({ key: 'moduleTemplates', defaultFolder: 'modules', standard: STANDARD, label: 'Modul-Vorlage', i18n: 'tpl.module.' });
