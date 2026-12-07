'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');

/**
 * Klänge für Momente (Einstellungen › Trinity › Töne, ui/app/core/sounds.js, docs/klaenge.md): whether Trinity plays
 * her short sounds when something happens. On by default. A file of the person's own, never in a project:
 *
 *   ~/.trinity/sounds.json     { "on": false } only while switched off (what equals the default is left out)
 *
 * read(root) also says whether the person set „Nicht stören“ (lib/platform.js: personal.json presence on and
 * presenceStatus dnd), so the page is quiet from its first moment; the status select in trinity-internal tells the page
 * every change itself (screens/Platform.js → setDnd).
 */
const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const file = () => path.join(home(), 'sounds.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** Only known keys with plausible values; what equals the default is left out. */
function clean(input) {
  const o = input && typeof input === 'object' ? input : {};
  return o.on === false ? { on: false } : {};
}

/** „Nicht stören“ in this project: shown in the team list (presence) with the status dnd. */
function dnd(root) {
  try { const p = require('./sharing').loadPersonalSettings(root); return !!p.presence && p.presenceStatus === 'dnd'; } catch { return false; }
}

function read(root) {
  const own = clean(readJson(file()));
  return { ok: true, on: own.on !== false, dnd: dnd(root), file: file() };
}

/** Switch sounds on or off; anything else is ignored. */
function save(root, input) {
  const own = clean(readJson(file()));
  if (input && typeof input.on === 'boolean') { if (input.on) delete own.on; else own.on = false; }
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(own, null, 2) + '\n', 'utf8');
  return read(root);
}

module.exports = { file, clean, read, save, dnd };
