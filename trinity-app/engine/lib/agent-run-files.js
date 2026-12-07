'use strict';

const fs = require('node:fs');
const path = require('node:path');

const names = {
  run: 'run.json',
  report: 'report.md',
  note: 'note.md',
  playbook: 'playbook.md',
  results: 'results.json',          // Ergebnisse von Agents (lib/agent-results.js)
  timeline: 'timeline.jsonl',
  steps: 'steps.jsonl',
  messages: 'messages.jsonl',
  stream: 'stream.jsonl',
  notes: 'notes.md',
  approvals: 'approvals',
};

const legacy = {
  'lauf.json': names.run,
  'bericht.md': names.report,
  'notiz.md': names.note,
  'ablauf.jsonl': names.timeline,
  'schritte.jsonl': names.steps,
  'nachrichten.jsonl': names.messages,
  'strom.jsonl': names.stream,
  'notizen.md': names.notes,
  freigaben: names.approvals,
};
const previous = new Map(Object.entries(legacy).map(([old, name]) => [name, old]));
const canonical = name => Object.hasOwn(legacy, name) ? legacy[name] : name;
const candidates = name => {
  const current = canonical(name), old = previous.get(current);
  return old ? [current, old] : [current];
};
const wire = [names.report, names.note, names.playbook, names.results, names.timeline, names.run];
const readPath = (dir, name) => candidates(name).map(file => path.join(dir, file)).find(file => fs.existsSync(file)) || path.join(dir, canonical(name));

module.exports = { names, legacy, canonical, candidates, wire, readPath };
