'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { paths, readProjectConfig } = require('./paths');

/**
 * Where the project keeps its access keys.
 *
 *   config.json → secrets { store, where, note }   the store named in Bereiche › Sicherheit (or the areas MCP); metadata only
 *   read · ready · clean · save                     that setting
 *   place(root)                                     every place the project names: that store, Trinity's list of secrets
 *                                                   (Memory › Secrets, lib/secrets.js) and trinity-memory/place.yaml
 *                                                   (vault, rules › secrets; written from the company's system map)
 *   forAi(root)                                     those places as lines for the kern rule secret-store; [] = none known
 *
 * The kern rule secret-store goes to the AI only when forAi() has a line (setup/core/SUITE.json › needs „secret-place“,
 * lib/core.js): a rule that sends the AI to look for a store the project does not have only misleads it.
 */

const STORES = ['vaultwarden', 'bitwarden', '1password', 'azure-key-vault', 'hashicorp-vault', 'other', 'none'];
const LABELS = { vaultwarden: 'Vaultwarden', bitwarden: 'Bitwarden', '1password': '1Password', 'azure-key-vault': 'Azure Key Vault', 'hashicorp-vault': 'HashiCorp Vault' };
const slash = p => p.replaceAll(path.sep, '/');
const read = root => (readProjectConfig(root) || {}).secrets || null;
const ready = root => {
  const s = read(root);
  return !!s && STORES.includes(s.store) && s.store !== 'none' && (s.store !== 'other' || !!String(s.note || '').trim());
};
function clean(input) {
  if (!input || !STORES.includes(input.store)) return null;
  const where = String(input.where || '').trim(), note = String(input.note || '').trim();
  // Store metadata only, never credentials or tokens in a URL.
  if (where) { try { const u = new URL(where); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) return null; } catch { return null; } }
  if (where.length > 500 || note.length > 200 || (input.store === 'other' && !note)) return null;
  return { store: input.store, where, note };
}
function save(root, input) {
  const secrets = clean(input);
  if (!secrets) return { ok: false, error: 'secretStore' };
  const file = paths(root).projectConfigFile, cfg = readProjectConfig(root) || {};
  cfg.secrets = secrets;
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  return { ok: true, file };
}

// ── trinity-memory/place.yaml: only the two parts about secrets, read without a YAML library ──

const unquote = s => {
  const v = String(s || '').trim();
  if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return v.replace(/\s+#.*$/, '');
};
/** { file, vault: { <stage>: <name> }, rule } or null — vault (a name, or one per stage) and rules › secrets. */
function placeYaml(root) {
  const file = path.join(paths(root).memoryDir, 'place.yaml');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const vault = {};
  let rule = '', top = '', block = null;
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    // a folded or literal block (rules: secrets: >) runs while the lines are indented deeper
    if (block) { if (/^ {3,}\S/.test(raw)) { block.push(raw.trim()); continue; } rule = block.join(' '); block = null; }
    if (/^\s*(#|$)/.test(raw)) continue;
    const t = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw);
    if (t) { top = t[1]; if (top === 'vault' && t[2].trim()) vault[''] = unquote(t[2]); continue; }
    const c = /^ {2}([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw);
    if (!c || !c[2].trim()) continue;
    if (top === 'vault') vault[c[1]] = unquote(c[2]);
    if (top === 'rules' && c[1] === 'secrets') { if (/^[>|][+-]?$/.test(c[2].trim())) block = []; else rule = unquote(c[2]); }
  }
  if (block) rule = block.join(' ');
  for (const k of Object.keys(vault)) if (!vault[k]) delete vault[k];
  return Object.keys(vault).length || rule ? { file: slash(path.relative(root, file)), vault, rule: rule.trim() } : null;
}

/** Every place the project names for its access keys: [{ from: 'config' | 'list' | 'place', … }]. */
function place(root) {
  const out = [];
  if (ready(root)) out.push({ from: 'config', ...read(root) });
  try {
    const S = require('./secrets');
    if (S.list(root).length) out.push({ from: 'list', file: slash(path.relative(root, S.fileOf(root))) });
  } catch { /* no list */ }
  const p = placeYaml(root);
  if (p) out.push({ from: 'place', ...p });
  return out;
}

/** The places as lines for the rule secret-store, in English like Trinity's own rules. [] = no place known. */
function forAi(root) {
  return place(root).map(p => {
    if (p.from === 'config') {
      const name = p.store === 'other' ? p.note : LABELS[p.store] || p.store;
      return `This project keeps them in ${name}${p.where ? ` (${p.where})` : ''}${p.store !== 'other' && p.note ? `: ${p.note}` : ''}.`;
    }
    if (p.from === 'list') return `The secrets this project needs are listed by name in \`${p.file}\`, each with the vault its value lies in.`;
    const vaults = Object.entries(p.vault).map(([k, v]) => (k ? `${v} (${k})` : v)).join(', ');
    // the project's own words stay as they are, in its language
    return `Where this project keeps them, from \`${p.file}\`:${vaults ? ` vault ${vaults}.` : ''}${p.rule ? ` Its rule: "${p.rule}"` : ''}`;
  });
}

module.exports = { STORES, read, ready, clean, save, place, placeYaml, forAi };
