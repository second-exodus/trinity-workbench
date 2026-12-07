'use strict';

/**
 * trinity-core, switching from the page or the AI (Einstellungen › trinity-core, MCP trinity_core): switch a row,
 * then bring the project's files in line (sync-skills: skills, pointers, hooks; mcp.apply: the MCP files) and commit
 * the settings that changed. The same way for the UI and the AI, so both end in the same state.
 */
async function setRow(root, row, on) {
  const kern = require('./core');
  const before = kern.list(root);
  const r = kern.setRow(root, row, on);
  if (!r.ok) return r;
  // only after the setup run: before it nothing is written into the project (kern.ready)
  if (kern.ready(root)) {
    require('./rules').syncKern(root);
    require('./agent-files').syncRules(root);
    try { await require('./orchestrate').runScript(root, 'sync-skills', []); } catch { /* the list says what is on; the next sync fixes the files */ }
    try { require('./mcp').apply(root); } catch { /* same */ }
  }
  const { paths } = require('./paths.js');
  const p = paths(root);
  const files = [p.projectConfigFile, require('./skills').configFile(root)];
  const msg = 'trinity: ' + require('./i18n').commitMsg(root, on ? 'kern.on' : 'kern.off', { name: row });
  let c = {};
  try { c = require('./flows').saved(root, true, files, msg, false) || {}; } catch (e) { c = { error: e.message }; }
  const after = kern.list(root);
  return { ok: true, row, on, changed: before.on !== after.on, committed: !!c.committed, error: c.error || null, list: after };
}

module.exports = { setRow };
