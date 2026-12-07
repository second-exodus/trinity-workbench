'use strict';

const fs   = require('node:fs');
const os   = require('node:os');
const path = require('node:path');

const { paths } = require('./paths.js');
const { execFileSync } = require('node:child_process');

/**
 * Trinity's face (the Punktgesicht in the chat, ui/app/face/) as the person sets it in
 * Einstellungen › Trinity › Gesicht. A file of the person's own, never in a project:
 *
 *   ~/.trinity/face.json      only what differs from the defaults
 *
 * The defaults, the models and the colour swatches come with the program (setup/face/defaults.json),
 * so nothing about the face is fixed in code. Without a colour of its own the face takes the colour
 * of the person's look (Aussehen).
 *
 * The greeting names the person: the GitHub login of the Copilot CLI (~/.copilot/config.json →
 * lastLoggedInUser.login; only the name is read, never a token), else git's user.name.
 */

const home = () => process.env.TRINITY_HOME || path.join(os.homedir(), '.trinity');
const file = () => path.join(home(), 'face.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function defaults(root) {
  const d = readJson(path.join(paths(root).setupDir, 'face', 'defaults.json')) || {};
  return { settings: d.settings || {}, models: Array.isArray(d.models) ? d.models : [], swatches: d.swatches || [], phases: d.phases || [], expressions: d.expressions || [], working: Array.isArray(d.working) ? d.working : [], window: d.window || {} };
}

const SLIDERS = { pres: [0, 100], surf: [0, 100], eyes: [0, 100], mouth: [0, 100], nose: [0, 100], flow: [0, 100], size: [50, 140] };
const COLORS = ['tint', 'roles', 'move', 'sound'];

/** Only known keys with plausible values; what equals the default is left out. */
function clean(root, input) {
  const d = defaults(root), o = input && typeof input === 'object' ? input : {}, out = {};
  for (const [k, [lo, hi]] of Object.entries(SLIDERS)) if (o[k] !== '' && o[k] !== null && Number.isFinite(+o[k])) out[k] = Math.min(hi, Math.max(lo, Math.round(+o[k])));
  for (const k of ['on', 'field', 'lipsync', 'intro']) if (typeof o[k] === 'boolean') out[k] = o[k];
  if (d.models.some(m => m.id === o.model)) out.model = o.model;
  if (COLORS.includes(o.color)) out.color = o.color;
  if (o.tint === '' || /^#[0-9a-f]{6}$/i.test(String(o.tint || ''))) out.tint = String(o.tint || '').toLowerCase();
  if (d.expressions.includes(o.expression)) out.expression = o.expression;
  if (o.moods && typeof o.moods === 'object') {
    const m = {};
    for (const p of d.phases) if (d.expressions.includes(o.moods[p])) m[p] = o.moods[p];
    out.moods = m;
  }
  for (const k of Object.keys(out)) if (JSON.stringify(out[k]) === JSON.stringify(d.settings[k])) delete out[k];
  return out;
}

/** Who to greet: the GitHub login from the Copilot CLI, else git's user.name, else nobody. */
function greetName(root) {
  const cop = process.env.COPILOT_HOME || path.join(process.env.TRINITY_USER_HOME || os.homedir(), '.copilot');
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(cop, 'config.json'), 'utf8').replace(/^\s*\/\/.*$/mg, ''));
    const login = cfg.lastLoggedInUser && cfg.lastLoggedInUser.login;
    if (typeof login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(login)) return login;
  } catch { /* no Copilot login */ }
  try { return execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim().slice(0, 80); } catch { return ''; }
}

/** The person's settings over the defaults (a model that no longer exists falls back to the default). */
function read(root) {
  const d = defaults(root), own = clean(root, readJson(file()) || {});
  return { ...d, path: file(), name: greetName(root), own, settings: { ...d.settings, ...own, moods: { ...(d.settings.moods || {}), ...(own.moods || {}) } } };
}

function write(root, settings) {
  const own = clean(root, settings);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(own, null, 2) + '\n', 'utf8');
  return { ok: true, ...read(root) };
}

module.exports = { file, defaults, clean, read, write, greetName, SLIDERS, COLORS };
