'use strict';

/**
 * git-remote.js — one authentication policy for every git call that reaches a
 * remote repository (work areas in resolve-workspaces.js, the marketplace
 * index in resolve-registry.js, skill fetches, …).
 *
 * How access is obtained:
 *   a) If the host's token variable is set (AZURE_DEVOPS_TOKEN for
 *      dev.azure.com, GH_TOKEN for github.com), git receives it for this one
 *      child process as an `http.<origin>.extraheader`, injected through the
 *      GIT_CONFIG_COUNT / _KEY_n / _VALUE_n environment variables (git 2.31+).
 *      The secret therefore never appears in a URL, a .git/config, the process
 *      list or an error message.
 *   b) Otherwise the URL is used as is and git consults its credential
 *      helper — on Windows the Git Credential Manager bundled with Git for
 *      Windows, which signs in once through the browser and caches the result.
 *
 * Releases before this module put the token straight into the clone URL, so
 * cached clones could still carry it in their .git/config;
 * scrubCachedRemotes() repairs those.
 */

const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');

// Host fragment → environment variable that holds its access token.
const TOKEN_VARS = [
  ['dev.azure.com', 'AZURE_DEVOPS_TOKEN'],
  ['github.com', 'GH_TOKEN'],
];

// `scheme://anything-without-slash-or-space@` — the userinfo part of a URL.
const USERINFO_RE = /(https?:\/\/)[^/@\s]+@/gi;

function isLocalRemote(remoteUrl) {
  if (remoteUrl.startsWith('file://') || remoteUrl.startsWith('/')) return true;
  return /^[A-Za-z]:[\\/]/.test(remoteUrl); // Windows drive path
}

/** Name of the token variable for the repo's host, or null for other hosts. */
function remoteTokenVarName(remoteUrl) {
  const hit = TOKEN_VARS.find(([host]) => remoteUrl.includes(host));
  return hit ? hit[1] : null;
}

function remoteToken(remoteUrl, env = process.env) {
  const name = remoteTokenVarName(remoteUrl);
  if (!name) return null;
  const value = String(env[name] || '').trim();
  return value === '' ? null : value;
}

/** Drop a leading `user:password@` from an http(s) URL. */
function removeUrlCredentials(remoteUrl) {
  const m = /^(https?:\/\/)[^/@\s]+@/i.exec(remoteUrl);
  return m ? m[1] + remoteUrl.slice(m[0].length) : remoteUrl;
}

/** Append one `GIT_CONFIG_*` setting to an environment object, after any already present. */
function pushConfig(env, key, value) {
  const index = parseInt(env.GIT_CONFIG_COUNT || '0', 10) || 0;
  env[`GIT_CONFIG_KEY_${index}`] = key;
  env[`GIT_CONFIG_VALUE_${index}`] = value;
  env.GIT_CONFIG_COUNT = String(index + 1);
}

/**
 * Build the environment for a git process that talks to `remoteUrl`. With a
 * token available, an Authorization header limited to that origin is added;
 * without one the credential helper is left in charge.
 */
function gitAuthEnv(remoteUrl, env = process.env) {
  const result = Object.assign({}, env);
  if (isLocalRemote(remoteUrl)) return result;

  const token = remoteToken(remoteUrl, env);
  if (token) {
    // GitHub expects the user "x-access-token"; Azure DevOps accepts any user,
    // so it gets an empty one.
    const login = remoteUrl.includes('github.com') ? 'x-access-token' : '';
    const credentials = Buffer.from(`${login}:${token}`).toString('base64');
    const scope = `${new URL(removeUrlCredentials(remoteUrl)).origin}/`;
    pushConfig(result, `http.${scope}.extraheader`, `Authorization: Basic ${credentials}`);
  } else if (!credentialHelperConfigured(env)) {
    // No token and no helper: a password prompt would wait forever.
    result.GIT_TERMINAL_PROMPT = '0';
  }
  return result;
}

/** True when git has at least one credential.helper configured at any level. */
function credentialHelperConfigured(environment = process.env) {
  let configured = '';
  try {
    configured = childProcess.execFileSync('git', ['config', '--get-all', 'credential.helper'], {
      env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return false;
  }
  return configured.trim() !== '';
}

/** Whether git can reach the remote without the person setting anything up first. */
function hasRemoteAuth(remoteUrl, env = process.env) {
  if (isLocalRemote(remoteUrl)) return true;
  if (remoteTokenVarName(remoteUrl) === null) return true;
  if (remoteToken(remoteUrl, env)) return true;
  return credentialHelperConfigured(env);
}

/** Make text safe to show: no URL userinfo, no known token values, no auth headers. */
function hideSecrets(message, env = process.env) {
  let clean = String(message).replace(USERINFO_RE, '$1');
  for (const [, name] of TOKEN_VARS) {
    const secret = String(env[name] || '').trim();
    if (secret.length < 8) continue; // too short to replace without collateral damage
    clean = clean.split(secret).join('***');
  }
  return clean.replace(/Authorization: Basic [A-Za-z0-9+/=]+/g, 'Authorization: Basic ***');
}

/** Human-readable advice for when a remote refuses access for lack of credentials. */
function remoteAuthHint(remoteUrl) {
  const lines = [
    `Sign-in needed for ${removeUrlCredentials(remoteUrl)}.`,
    '  Simplest route: install Git for Windows; its Git Credential Manager lets git',
    '  open the company sign-in in the browser one time and then remembers it.',
  ];
  const name = remoteTokenVarName(remoteUrl);
  if (name) {
    lines.push(
      `  For pipelines or machines without a browser: put a PAT with Code → Read into ${name}`,
      `    PowerShell (Windows): $env:${name} = "<token>"`,
      `    Shell (macOS/Linux):  export ${name}="<token>"`,
      '  Creating the token is described in trinity-app/docs/pat-setup.md',
    );
    return lines.join('\n');
  }
  lines.push('');
  return lines.join('\n');
}

/** Rewrite one git config file without URL userinfo; returns true if it changed. */
function scrubConfigFile(file) {
  const original = fs.readFileSync(file, 'utf8');
  const cleaned = original.replace(/^(\s*url\s*=\s*https?:\/\/)[^/@\s]+@/gim, '$1');
  if (cleaned === original) return false;
  fs.writeFileSync(file, cleaned, 'utf8');
  return true;
}

/**
 * Strip credentials that earlier releases embedded in the remote URLs of the
 * clones under `cacheDir`. Returns the clone directories that were rewritten.
 */
function cleanCachedRemotes(cacheRoot) {
  if (!fs.existsSync(cacheRoot)) return [];
  const touched = [];
  for (const item of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const clone = path.join(cacheRoot, item.name);
    const config = path.join(clone, '.git', 'config');
    if (fs.existsSync(config) && scrubConfigFile(config)) touched.push(clone);
  }
  return touched;
}

module.exports = {
  isLocalRemote,
  remoteTokenVarName,
  remoteToken,
  removeUrlCredentials,
  gitAuthEnv,
  credentialHelperConfigured,
  hasRemoteAuth,
  hideSecrets,
  remoteAuthHint,
  cleanCachedRemotes,
};
