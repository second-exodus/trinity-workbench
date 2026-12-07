'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { paths } = require('./paths.js');
const { forProject } = require('./i18n');

/**
 * What Trinity knows when a chat starts (engine/lib/ai.js → chat, the system text of every connection), in the work
 * language: who she is (Trinity, the AI of this workbench, in this project), the project's sentence, the documents the
 * project marks for the AI (Einstellungen › Projekt, project-docs.js → entries with ai), the overview of what lies in
 * the project (<memory>/REGISTRY.md), the project's files under „Gelesen aus“ per puzzle kind (puzzle-map.linked), what she can do there, and how she shows pictures and files in the chat.
 * With tools (a connection that has Trinity's own MCP server, ai-via.js) she is told to look things up with them.
 *
 * What holds in the project comes right after the project's sentence, every time (2026-11-26, Thomas: the chat kept
 * to the project's own conventions and puzzles only now and then — it got only pointers to lists and had to decide
 * itself to look): the Puzzle-Regeln, the rule sets with their text, the conventions, the skills with their triggers
 * and the own agents, from the same functions that write the managed parts of CLAUDE.md and the other instruction files.
 * Every part is cut to its share, so a long document never crowds out the rest; when the whole is too long, the
 * documents and the overview give way, never the rules, the tools or how she shows things.
 */
const PART = 4000, RULES = 9000, TOTAL = 24000, LINE = 220;
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const cut = (s, n) => { const x = String(s || '').replace(/<!--[\s\S]*?-->/g, '').trim(); return x.length > n ? x.slice(0, n) + '\n…' : x; };
// a document that is still the empty template (only headings and hints) says nothing
const empty = s => !String(s || '').split('\n').some(l => l.trim() && !/^(#|>|-\s*\w+:\s*$|<!--)/.test(l.trim()));

const one = s => String(s || '').replace(/\s+/g, ' ').trim();
const short = (s, n = LINE) => { const x = one(s); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
// a long skill description: its first sentence and its triggers (they say when the skill is due, and come last)
const TRIGGERS = /(?:^|[.;:]\s+)((?:Triggered|Triggers?|Use (?:this skill|when)|Auslöser|Ausgelöst)\b[\s\S]*)$/i;
function skillLine(d) {
  const x = one(d);
  if (x.length <= LINE) return x;
  const trig = TRIGGERS.exec(x), first = x.split(/(?<=[.!?])\s/)[0];
  return trig ? short(first, 140) + ' ' + short(trig[1], 200) : short(x);
}

/** What holds in this project, for the chat: '' when the project has nothing of its own yet. */
function projectRules(root, t) {
  const blocks = [];
  const tryAdd = f => { try { const x = f(); if (x && String(x).trim()) blocks.push(String(x).trim()); } catch { /* that part is missing */ } };
  tryAdd(() => require('./puzzle-rules').forAi(root, t).join('\n'));
  tryAdd(() => require('./agent-files').rulesText(root));
  tryAdd(() => require('./conventions').instructions(root));
  tryAdd(() => {
    const list = require('./skills').list(root);
    return list.length ? [`## ${t('ai.know.skills')}`, '', ...list.map(x => `- ${x.id}: ${skillLine(x.description)}`)].join('\n') : '';
  });
  tryAdd(() => {
    const list = require('./workflows').agents(root).filter(a => a.origin === 'own' || !a.off);
    return list.length ? [`## ${t('ai.know.agents')}`, '', ...list.map(a => `- ${a.name}: ${short(a.when || a.description)}`)].join('\n') : '';
  });
  if (!blocks.length) return '';
  return cut(`# ${t('ai.know.rules.title')}\n\n${t('ai.know.rules')}\n\n${blocks.join('\n\n')}`, RULES);
}

function knowledge(root, { tools = false, toolsKey = '' } = {}) {
  const t = forProject(root), p = paths(root), docs = require('./project-docs');
  let name = '', sentence = '';
  try { name = JSON.parse(read(p.projectConfigFile) || '{}').projectName || ''; } catch { /* no config */ }
  try { sentence = docs.projectSentence(root) || ''; } catch { /* no description */ }
  const head = [t('ai.know.who', { name: name || path.basename(root) })];
  if (sentence) head.push(t('ai.know.sentence', { sentence }));
  const rules = projectRules(root, t);
  if (rules) head.push(rules);
  const parts = [];
  let list = [];
  try { list = docs.entries(root).filter(e => e.ai); } catch { /* no documents */ }
  for (const e of list) {
    const text = read(path.resolve(root, e.path));
    if (text.trim() && !empty(text)) parts.push(`## ${e.name} (${e.path})\n\n${cut(text, PART)}`);
  }
  // the project's own files that count as a puzzle kind (Einstellungen › <Puzzle> › Ordner › Gelesen aus), paths from the project folder
  let linked = [];
  try { linked = require('./puzzle-map').linked(root); } catch { /* no map */ }
  if (linked.length) parts.push(`## ${t('fo.read')}\n\n` + linked.map(l => `- ${t('fo.kind.' + l.kind)}: ${l.files.join(', ')}`).join('\n'));
  const reg = read(path.join(p.memoryDir, 'REGISTRY.md'));
  if (reg.trim()) parts.push(`## ${t('ai.know.registry')}\n\n${cut(reg, PART)}`);
  const tail = [];
  // toolsKey: what someone else has instead (the realtime voice: reading tools only, voice-tools.js)
  // 'none': the caller says it itself (the realtime voice, right after who she is)
  if (toolsKey !== 'none') tail.push(t(toolsKey || (tools ? 'ai.know.tools' : 'ai.know.notools')));
  tail.push(t('ai.system.show'));
  // Karten im Chat (lib/cards.js): the ones that are on, how she writes them
  try { const k = require('./cards').knowledge(root, t); if (k) tail.push(k); } catch { /* no cards */ }
  // the documents and the overview get what is left; who she is, the rules and the tail always come whole
  const fixed = [...head, ...tail].join('\n\n').length;
  let middle = parts.join('\n\n');
  const room = Math.max(0, TOTAL - fixed - 4);
  if (middle.length > room) middle = room > 200 ? middle.slice(0, room) + '\n…' : '';
  return [...head, ...(middle ? [middle] : []), ...tail].join('\n\n');
}

module.exports = { knowledge };
