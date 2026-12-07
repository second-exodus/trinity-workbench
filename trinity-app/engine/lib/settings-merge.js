'use strict';

/**
 * settings-merge.js — combine Trinity's defaults with a project's own
 * .claude/settings.json so that both can coexist.
 *
 * mergeSettings(current, prevApplied, next):
 *   - current:     the settings file as it is on disk right now
 *   - prevApplied: the snapshot Trinity recorded when it last wrote the file
 *                  (kept in .claude/.trinity-manifest.json)
 *   - next:        the settings Trinity ships today
 *
 * First everything Trinity contributed last time is withdrawn, as far as the
 * project has not edited it. Then today's settings are layered on top, never
 * replacing a value the project already holds. Lists behave like sets keyed
 * by structural equality: stale Trinity entries vanish, fresh ones are
 * appended once, project entries keep their position.
 */

// Marker meaning "nothing left of this node after withdrawal".
const GONE = Symbol('gone');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function copyOf(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

/** Structural equality for JSON-shaped values. */
function deepEqual(left, right) {
  if (left === right) return true;
  const leftList = Array.isArray(left);
  if (leftList !== Array.isArray(right)) return false;
  if (leftList) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      if (!deepEqual(left[i], right[i])) return false;
    }
    return true;
  }
  if (!isPlainObject(left) || !isPlainObject(right)) return false;
  const names = Object.keys(left);
  if (names.length !== Object.keys(right).length) return false;
  return names.every((name) =>
    Object.prototype.hasOwnProperty.call(right, name) && deepEqual(left[name], right[name]));
}

const containsEqual = (list, item) => list.some((entry) => deepEqual(entry, item));

/** Remove from `have` whatever still matches the previously applied `old`. */
function withdraw(have, old) {
  if (Array.isArray(have) && Array.isArray(old)) {
    const rest = have.filter((item) => !containsEqual(old, item));
    // A list that only held Trinity entries goes away entirely; a list that
    // was already empty belongs to the project.
    return have.length > 0 && rest.length === 0 ? GONE : rest;
  }
  if (isPlainObject(have) && isPlainObject(old)) {
    const kept = {};
    let overlapped = false;
    for (const name of Object.keys(have)) {
      if (!(name in old)) {
        kept[name] = have[name];
        continue;
      }
      overlapped = true;
      const remainder = withdraw(have[name], old[name]);
      if (remainder !== GONE) kept[name] = remainder;
    }
    if (overlapped && Object.keys(kept).length === 0) return GONE;
    return kept;
  }
  return deepEqual(have, old) ? GONE : have;
}

/** Layer `wanted` onto `have`; existing project values always win. */
function layer(have, wanted) {
  if (have === undefined) return copyOf(wanted);
  if (Array.isArray(have) && Array.isArray(wanted)) {
    const combined = have.slice();
    for (const item of wanted) {
      if (!containsEqual(combined, item)) combined.push(copyOf(item));
    }
    return combined;
  }
  if (isPlainObject(have) && isPlainObject(wanted)) {
    const combined = Object.assign({}, have);
    for (const name of Object.keys(wanted)) combined[name] = layer(have[name], wanted[name]);
    return combined;
  }
  return have;
}

function mergeSettings(onDisk, lastWritten, shipped) {
  let start = isPlainObject(onDisk) ? onDisk : {};
  if (isPlainObject(lastWritten)) {
    const left = withdraw(start, lastWritten);
    start = left === GONE ? {} : left;
  }
  return layer(start, isPlainObject(shipped) ? shipped : {});
}

/** Parse JSON text, ignoring a leading byte-order mark some Windows editors write. */
function parseJson(source) {
  let body = String(source);
  if (body.charCodeAt(0) === 0xFEFF) body = body.slice(1);
  return JSON.parse(body);
}

module.exports = {
  mergeSettings,
  deepEqual,
  parseJson,
};
