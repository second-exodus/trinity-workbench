'use strict';

const { existsSync } = require('node:fs');
const nodePath = require('node:path');

// The marker file that sits at the top of every Trinity-managed project
// (alongside trinity-memory/ and .claude/).
const MARKER = 'trinity.config.json';

/**
 * Return the directory of the consumer project that `from` belongs to.
 *
 * We deliberately do not compute this from the engine's install location:
 * the engine can be vendored directly under the project or sit inside a
 * hidden `.trinity/` clone, and only the marker file reliably tells the two
 * apart. So we climb from `from` towards the filesystem root and stop at the
 * first directory holding the marker.
 *
 * Without any marker (say, during a first install) the resolved `from` is
 * handed back, so the result is always a usable path.
 */
function findProjectRoot(from = process.cwd()) {
  const origin = nodePath.resolve(from);
  let current = origin;
  let previous = null;
  while (current !== previous) {
    if (existsSync(nodePath.join(current, MARKER))) return current;
    previous = current;
    current = nodePath.dirname(current);
  }
  return origin;
}

exports.findProjectRoot = findProjectRoot;
