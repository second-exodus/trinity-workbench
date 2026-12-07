'use strict';

/**
 * recording.js — does the recording work, and if not, why (trinity-core step 5, design entwicklung/design/wirkung.html).
 *
 * The hooks that record a run (Lauf aufzeichnen) sit in the start folder Trinity knows (paths.host). An AI system
 * reads the hooks of the folder where its session starts. When sessions start one folder higher, nothing is
 * recorded and nobody notices — that happened in the dev repo from 28 Oct. Claude keeps one folder per start
 * folder under ~/.claude/projects (the path with every other character as „-“), so Trinity can see where its
 * sessions start. Copilot keeps no such folder: for it there is only „zuletzt aufgezeichnet“.
 *
 *   status(root)            { last, runs30, kis, host, elsewhere: [{ dir, rel, sessions, since }] }
 *   setHost(root, rel)      the start folder to '..' (or '../..'): hooks, skill pointers and the Trinity part go there,
 *                           then sync-skills and a commit — the same way the setup does it
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { paths } = require('./paths.js');

const DAY = 86400000;
const encode = dir => path.resolve(dir).replace(/[^A-Za-z0-9]/g, '-');
const projectsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

/** Claude sessions that started in `dir` since `since` (ms). */
function claudeSessions(dir, since) {
  const d = path.join(projectsDir(), encode(dir));
  let n = 0;
  try { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isFile() && e.name.endsWith('.jsonl')) { try { if (fs.statSync(path.join(d, e.name)).mtimeMs >= since) n++; } catch { /* gone */ } } } catch { return 0; }
  return n;
}

function status(root, { now = Date.now(), runs = null } = {}) {
  const all = runs || require('./runs').all(root);
  const last = all.reduce((m, r) => Math.max(m, Date.parse(r.bis || r.von) || 0), 0);
  const runs30 = all.filter(r => Date.parse(r.von) >= now - 30 * DAY);
  const host = paths(root).host;
  // the folders above the start folder (up to three, not the drive itself) where sessions started after the last run
  const since = last || now - 30 * DAY, elsewhere = [];
  let d = path.dirname(path.resolve(host));
  for (let i = 0; i < 3 && d !== path.parse(d).root; i++, d = path.dirname(d)) {
    const n = claudeSessions(d, since);
    if (n) elsewhere.push({ dir: d, rel: path.relative(root, d).split(path.sep).join('/') || '.', sessions: n, since: new Date(since).toISOString() });
  }
  const here = claudeSessions(host, since);
  return { last: last ? new Date(last).toISOString() : '', runs30: runs30.length, kis: [...new Set(runs30.map(r => r.ki).filter(Boolean))], host: path.relative(root, host).split(path.sep).join('/') || '.', here, elsewhere, ok: !elsewhere.length || here > 0 && elsewhere.every(e => e.sessions <= here) };
}

/** The start folder one or two up. Then the files of the AI systems follow (sync-skills), and a commit. */
async function setHost(root, rel) {
  const zeiger = require('./pointers');
  const r = zeiger.setHost(root, rel);
  if (!r.ok) return r;
  try { await require('./orchestrate').runScript(root, 'sync-skills', []); } catch { /* the next sync does it */ }
  // the MCP entry too (.mcp.json, .vscode/mcp.json): the AI in the new start folder finds Trinity's MCP
  let mcpTouched = [];
  try { mcpTouched = require('./mcp').apply(root).touched || []; } catch { mcpTouched = []; }
  let touched = [];
  try { touched = zeiger.apply(root).touched || []; } catch { touched = []; }
  const host = paths(root).host;
  const files = [path.join(root, 'trinity.config.json'), path.join(root, '.zeiger.json'), path.join(host, '.claude', 'settings.json'), path.join(host, '.claude', 'skills'), path.join(host, '.claude', 'agents'), path.join(host, 'CLAUDE.md'), path.join(host, '.github'), path.join(host, '.mcp.json'), path.join(host, '.vscode', 'mcp.json'), ...touched, ...mcpTouched].filter(p => fs.existsSync(p));
  let c = {};
  try { c = require('./flows').commitChangedFiles(root, files, 'trinity: ' + require('./i18n').commitMsg(root, 'wk.host', { dir: rel }), false) || {}; } catch (e) { c = { error: e.message }; }
  return { ok: true, hostDir: r.hostDir, committed: !!c.committed, error: c.error || null };
}

module.exports = { status, setHost, claudeSessions, encode };
