'use strict';

const { forProject } = require('./i18n');

/**
 * Turn a failure into something a human can act on.
 *
 * A raw stack trace or `HTTP 403` tells the user two things: that they failed,
 * and that it is their problem to decode. Both are wrong. Every failure we can
 * recognise gets a cause in plain words and a concrete next action; everything we
 * cannot recognise says so honestly and points at the last line of the output.
 *
 * Patterns are ordered — first match wins, so put the specific before the broad.
 * Match against the whole captured output (stdout + stderr), not just err.message:
 * child scripts print the useful part and exit non-zero with nothing on the error.
 */

const PATTERNS = [
  { key: 'nosource',   re: /No catalogue address set/i },
  { key: 'token',      re: /\b(401|403)\b|unauthorized|forbidden|authentication failed|token.{0,20}(missing|invalid|expired)|missing.{0,20}token|PAT\b|could not read Username/i },
  { key: 'network',    re: /ENOTFOUND|EAI_AGAIN|could not resolve host|ECONNREFUSED|ECONNRESET|ETIMEDOUT|network is unreachable|getaddrinfo|proxy/i },
  { key: 'permission', re: /EACCES|EPERM|EBUSY|permission denied|access is denied|resource busy or locked/i },
  { key: 'node',       re: /Node\.js 18\+|requires Node|unsupported engine|SyntaxError: Unexpected token '\?'/i },
  { key: 'area',       re: /unknown (work ?)?area|no such (discipline|area)|not found in (the )?(catalogue|registry)/i },
  { key: 'dashboard',  re: /dashboard (unreachable|\d{3})|failed to register|project-registry/i },
  { key: 'notfound',   re: /ENOENT|no such file|script not found|cannot find module|MODULE_NOT_FOUND/i },
];

/** classify('fatal: Authentication failed for ...') → 'token' */
function classify(text) {
  const hay = String(text || '');
  for (const p of PATTERNS) if (p.re.test(hay)) return p.key;
  return 'unknown';
}

/**
 * explain(output, { root, lang }) → { key, cause, fix, tail }
 * `tail` is the last meaningful line of the output — the bit worth showing when
 * we have nothing better to say.
 */
function explain(output, opts = {}) {
  const t = opts.t || forProject(opts.root);
  const text = String(output || '');
  const key = classify(text);

  const tail = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .slice(-1)[0] || '';

  return {
    key,
    cause: t(`err.${key}.cause`),
    fix:   t(`err.${key}.fix`),
    tail,
  };
}

/** Ready-to-print block for a terminal. */
function format(output, opts = {}) {
  const t = opts.t || forProject(opts.root);
  const e = explain(output, { ...opts, t });
  const lines = [`\n✗ ${e.cause}`, ``, `  ${t('fix')}: ${e.fix.replace(/\n/g, '\n  ')}`];
  if (e.tail && e.key === 'unknown') lines.push('', `  › ${e.tail}`);
  return `${lines.join('\n')}\n`;
}

module.exports = { explain, format, classify, PATTERNS };
