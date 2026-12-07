'use strict';

/**
 * frame.js — which pages may show this workbench in a frame (T-PW3I, design entwicklung/design/personal-workbench.html).
 *
 * The app page answers with `Content-Security-Policy: frame-ancestors 'self' …`. Before, it said nothing, so any
 * website could load a running workbench into a frame. Now only the workbench itself and the addresses in
 * "frameFrom" of the project config (memory/project/config.json) may: a Personal Workbench lists there the
 * workbenches whose trinity-internal shows it in the tab „Ich“.
 *
 * An entry is an origin: http(s), a host, an optional port — nothing else (no path, no wildcard, no quotes).
 */

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;
const MAX = 20;

/** The usable origins of cfg.frameFrom, lowercase, without a trailing slash, each once. */
function frameFrom(cfg) {
  const list = cfg && Array.isArray(cfg.frameFrom) ? cfg.frameFrom : [];
  const out = [];
  for (const raw of list) {
    const o = String(raw || '').trim().toLowerCase().replace(/\/+$/, '');
    if (ORIGIN.test(o) && !out.includes(o)) out.push(o);
    if (out.length >= MAX) break;
  }
  return out;
}

/** The value of the frame-ancestors directive for this project config. */
function ancestors(cfg) {
  return ["'self'", ...frameFrom(cfg)].join(' ');
}

module.exports = { frameFrom, ancestors };
