'use strict';

const os = require('node:os');
const path = require('node:path');

/**
 * Git never takes the person's home folder (or anything above it) for a project's repository.
 * Git looks upwards from a folder until it finds a .git. A stray repository in the home folder (C:\Users\<name>\.git,
 * made by an accidental `git init` there) would take every project below it that has no .git of its own — Trinity's
 * test projects under the temp folder, a new project before its setup — and Trinity's commits would land in it.
 * GIT_CEILING_DIRECTORIES stops that search before the home folder: a repository *below* it (a project with its own
 * .git) is still found, everything outside the home folder (C:\dev\…) works as before.
 * Set once per process (engine/lib/paths.js loads this); every git that Trinity starts inherits it.
 */
function guard(env = process.env) {
  const home = path.resolve(os.homedir());
  const now = String(env.GIT_CEILING_DIRECTORIES || '').split(path.delimiter).filter(Boolean);
  if (!now.some(d => path.resolve(d).toLowerCase() === home.toLowerCase())) env.GIT_CEILING_DIRECTORIES = [...now, home].join(path.delimiter);
  return env.GIT_CEILING_DIRECTORIES;
}
guard();

module.exports = { guard };
