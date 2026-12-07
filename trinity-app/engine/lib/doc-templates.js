'use strict';

const { store } = require('./field-templates');

/**
 * Vorlagen für Dokumente (Einstellungen › Projekt): the project description and other documents
 * on the Projekt tab. One file per template in <brain>/templates/documents (config key
 * "folders.docTemplates"). How templates work: engine/lib/field-templates.js.
 *
 * The standard one, "Pitch": one look and you know what the project does. Its first group is
 * what the Projekt tab shows on top.
 */

const F = (id, name, kind, x = {}) => ({ id, name, kind, ...x });
const STANDARD = {
  id: 'pitch', name: 'Pitch', description: 'What the project does at a glance; in detail below.', standard: true,
  groups: [
    { name: 'At a glance', fields: [
      F('what', 'What it does', 'text', { hint: 'in one sentence' }),
      F('problem', 'Which problem it solves', 'text', { hint: 'in one sentence' }),
      F('who', 'Who it is for', 'text'),
      // Testphase and teils live (2026-11-24): a project often is partly out, or tested by a few, before it is live;
      // the older four values keep their place and wording, so every PROJECT.md written before stays valid
      F('state', 'State', 'choice', { values: ['idea', 'in progress', 'testing', 'partly live', 'live', 'retired'] })] },
    { name: 'In detail', fields: [
      F('about', 'What the project is', 'section'),
      F('problems', 'Which problems it solves', 'section'),
      F('how', 'How to use it', 'section'),
      F('not', 'What it is not', 'section')] },
  ],
};

// offered too (Memory › Dokumentation): a team can change them, or never use them
const EXTRAS = [
  { id: 'guide', name: 'Guide', description: 'How to do something? Prerequisites and steps.', groups: [
    { name: 'Guide', fields: [F('goal', 'What it is about', 'text', { hint: 'in one sentence' }), F('needs', 'Prerequisites', 'section'),
      F('steps', 'Steps', 'section'), F('trouble', 'When it does not work', 'section')] }] },
  { id: 'decision', name: 'Decision', description: 'What was decided, why, with which consequences.', numbered: true, groups: [
    { name: 'Decision', fields: [F('status', 'State', 'choice', { values: ['proposed', 'decided', 'superseded'] }), F('date', 'Date', 'text'),
      F('context', 'Context', 'section'), F('decision', 'Decision', 'section'), F('why', 'Why', 'section'), F('effects', 'Consequences', 'section')] }] },
  { id: 'runbook', name: 'Runbook', description: 'What to do when …: signs, steps, who helps.', groups: [
    { name: 'Runbook', fields: [F('when', 'When', 'text', { hint: 'how you notice it' }), F('steps', 'Steps', 'section'),
      F('who', 'Who helps', 'list', { columns: ['Name', 'Role', 'Contact'] })] }] },
];

module.exports = store({ key: 'docTemplates', defaultFolder: 'documents', standard: STANDARD, label: 'Dokument-Vorlage', extras: EXTRAS });
