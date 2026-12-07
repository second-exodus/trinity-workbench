'use strict';

/**
 * The check of what is shared on the platform: keys and passwords (level "secret": sharing stops until they are gone)
 * and risky commands (level "risky": a note the reviewer sees too). One rule set for both sides: the workbench runs it
 * before submitting, the server again on what actually arrived.
 *
 *   scanText(file, text, words)  → findings of one text file: { file, line, rule, level, preview }; a secret is shown cut down
 *   textOf(buffer)               → the text of a file, '' when it is binary or too large to be a text anyone wrote
 *
 * words: what a company adds itself (Einrichtung › Plattform einrichten), plain text, counted as secret.
 */

const MAX_BYTES = 1024 * 1024;
const MAX_LINE = 4000;     // the rules below never look at more of a line than this

const SECRET = [
  ['private-key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['aws-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{20,}\b/],
  ['ai-key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b/],
  ['google-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['trinity-key', /\btp_[A-Za-z0-9_-]{40,}\b/],
];
const ASSIGNED = /\b(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key)\b["']?\s*[:=]\s*["']([^"'\s]{12,})["']/i;
const RISKY = [
  ['pipe-to-shell', /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/i],
  ['pipe-to-powershell', /\b(?:iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|\n]*\|\s*(?:iex|invoke-expression)\b/i],
  ['download-and-run', /\b(?:iex|invoke-expression)\b.*\bdownloadstring\b/i],
  ['decode-and-run', /\bbase64\s+(?:-d|--decode)\b[^|\n]*\|\s*(?:ba|z)?sh\b/i],
  ['delete-everything', /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(?:--no-preserve-root\s+)?(?:\/(?:\s|$)|~\/?(?:\s|$)|\$HOME\b)/i],
  ['force-push', /\bgit\s+push\b[^\n]*(?:--force\b(?!-with-lease)|\s-f\b)/i],
  ['skip-checks', /--(?:no-verify|dangerously-skip-permissions)\b/],
];

// what only looks like a value in a template or an example
const PLACEHOLDER = /^(?:x+|\*+|\.+|<.*>|\$\{?.*\}?|%.*%|\{\{.*\}\}|.*(?:your|example|changeme|placeholder|dummy|sample|test|xxxx|beispiel|todo).*)$/i;

// a value with almost no different characters is not a key
function plausible(value) {
  return !PLACEHOLDER.test(value) && new Set(value).size >= 8;
}
const cut = v => (v.length <= 8 ? '…' : v.slice(0, 3) + '…' + v.slice(-4));

function scanText(file, text, words = []) {
  const out = [];
  const add = (line, rule, level, preview) => out.push({ file, line, rule, level, preview });
  const lines = String(text).split(/\r?\n/);
  const extra = (Array.isArray(words) ? words : []).map(w => String(w).trim().toLowerCase()).filter(w => w.length >= 3);
  lines.forEach((raw, i) => {
    const l = raw.slice(0, MAX_LINE);
    for (const [rule, re] of SECRET) {
      const m = re.exec(l);
      if (m && (rule === 'private-key' || plausible(m[0]))) add(i + 1, rule, 'secret', rule === 'private-key' ? 'PRIVATE KEY' : cut(m[0]));
    }
    const a = ASSIGNED.exec(l);
    if (a && plausible(a[1]) && !out.some(f => f.line === i + 1 && f.level === 'secret')) add(i + 1, 'assigned-secret', 'secret', cut(a[1]));
    const low = l.toLowerCase();
    for (const w of extra) if (low.includes(w)) add(i + 1, 'company-word', 'secret', cut(w));
    for (const [rule, re] of RISKY) if (re.test(l)) add(i + 1, rule, 'risky', l.trim().slice(0, 100));
  });
  return out;
}

function textOf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_BYTES || buffer.subarray(0, 8000).includes(0)) return '';
  return buffer.toString('utf8');
}

module.exports = { scanText, textOf, MAX_BYTES };
