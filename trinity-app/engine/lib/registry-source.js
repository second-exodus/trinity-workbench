'use strict';

const fs   = require('node:fs');
const path = require('node:path');
const { paths, readProjectConfig: projectConfig } = require('./paths');

/**
 * Where a catalogue comes from — "the platform" in the UI. Two kinds, same format (a repo with a registry.json):
 *   internal   the company catalogue (trinity-internal)
 *   community  the community's catalogue (trinity-community)
 * No address is built in: a project names its own, nothing of one company reaches another. In effect is
 * $TRINITY_REGISTRY_REPO / $TRINITY_COMMUNITY_REPO when set, else the project's config (catalogues.<kind>), else ''.
 */

const KINDS = {
  internal: { env: 'TRINITY_REGISTRY_REPO', file: 'registry.json' },
  community: { env: 'TRINITY_COMMUNITY_REPO', file: 'community.json' },
};
const kindOf = k => (KINDS[k] ? k : 'internal');

/** The address in effect for a kind, '' when none is set. */
function registrySource(root, kind = 'internal') {
  const k = KINDS[kindOf(kind)];
  if (process.env[k.env]) return process.env[k.env];
  const cfg = (root && projectConfig(root)) || {};
  return String(((cfg.catalogues || {})[kindOf(kind)]) || '').trim();
}

/** Keep the address the person entered in the project's config (team-wide, like the rest of the setup). */
function setSource(root, kind, url) {
  const file = paths(root).projectConfigFile;
  const cfg = projectConfig(root) || {};
  cfg.catalogues = { ...(cfg.catalogues || {}), [kindOf(kind)]: String(url || '').trim() };
  if (!cfg.catalogues[kindOf(kind)]) delete cfg.catalogues[kindOf(kind)];
  fs.mkdirSync(path.join(file, '..'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

/** Where a kind's fetched catalogue is kept. */
function cacheFile(root, kind = 'internal') {
  return kindOf(kind) === 'internal' ? paths(root).registryFile : path.join(path.dirname(paths(root).registryFile), KINDS.community.file);
}

module.exports = { KINDS, registrySource, setSource, cacheFile };
