'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');

const themes = require('./themes');

/**
 * The person's look (Einstellungen › Aussehen: language, mode, design, comfort) as a file of
 * their own, so it survives a new browser, a cleared cache or another port:
 *
 *   ~/.trinity/look.json            default — this person, every project on this machine
 *   ~/.trinity/config.json          { "lookFile": "<other path>" } when the person moved it
 *
 * Never inside a project, never committed. The browser keeps a copy only to paint the first frame.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const configFile = () => path.join(home(), 'config.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8'); };

/** Where the look file is: the moved path from ~/.trinity/config.json, else ~/.trinity/look.json. */
function file() {
  const moved = (readJson(configFile()) || {}).lookFile;
  return typeof moved === 'string' && path.isAbsolute(moved) ? moved : path.join(home(), 'look.json');
}

// mascot: how often Mnemo walks once through the top bar (ui/app/core/mascot.js, docs/maskottchen.md)
const ENUM = { mode: ['light', 'dark', 'system'], motion: ['on', 'off'], mascot: ['rare', 'very-rare', 'never'] };
/** Only the known settings with plausible values; the design goes through the same check as saved designs. */
function clean(look) {
  const o = look && typeof look === 'object' ? look : {}, out = {};
  if (typeof o.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(o.lang)) out.lang = o.lang;
  for (const [k, vals] of Object.entries(ENUM)) if (vals.includes(o[k])) out[k] = o[k];
  for (const k of ['scale', 'space']) if (/^\d(\.\d{1,2})?$/.test(String(o[k] ?? ''))) out[k] = String(o[k]);
  const d = themes.design(o.design);
  if (d) out.design = d;
  return out;
}

function read() {
  const f = file(), data = readJson(f);
  return { path: f, look: data ? clean(data) : null };
}

function write(look) {
  const f = file(), data = clean(look);
  writeJson(f, data);
  return { ok: true, path: f, look: data };
}

/** Move the file to another place (an absolute path ending in .json); the old one is removed. */
function move(to) {
  to = String(to || '').trim();
  if (!path.isAbsolute(to) || !/\.json$/i.test(to)) return { ok: false, error: 'path' };
  const from = file(), data = readJson(from);
  if (path.resolve(to) === path.resolve(from)) return { ok: true, path: from };
  try {
    writeJson(to, data ? clean(data) : {});
    const cfg = readJson(configFile()) || {};
    if (path.resolve(to) === path.resolve(path.join(home(), 'look.json'))) delete cfg.lookFile; else cfg.lookFile = to;
    writeJson(configFile(), cfg);
    if (data && fs.existsSync(from)) fs.unlinkSync(from);
  } catch (e) { return { ok: false, error: 'write', detail: e.message }; }
  return { ok: true, path: to };
}

module.exports = { file, read, write, move, clean };
