/**
 * where.js
 *
 * Where is the project? Asked once in the setup (workbench and trinity-install alike): Trinity is either
 * spread over the project root ("."), or sits in its own folder (trinity-workbench/) inside the
 * project, which then is the folder above (".."). The answer is kept in trinity.config.json
 * (hostDir) and stays; the start folder gets pointers on every sync (lib/pointers.js).
 *
 * Usage:
 *   node trinity.js where                 the suggestion (or the answer already given)
 *   node trinity.js where --json
 *   node trinity.js where --set ..        write the answer, once
 */

const z = require('./lib/pointers');

const ROOT = require('./lib/project-root').findProjectRoot();
const [, , ...argv] = process.argv;
const i = argv.indexOf('--set');

if (i >= 0) {
  const r = z.setHost(ROOT, argv[i + 1]);
  if (argv.includes('--json')) console.log(JSON.stringify(r));
  else if (r.ok) console.log(`[where] start folder: ${r.hostDir}${r.changed ? ' (saved in trinity.config.json)' : ' (already so)'}`);
  else console.error(r.error === 'set' ? `[where] the start folder is already set (${r.hostDir}); moving Trinity is its own step.` : '[where] give "." or a folder above, like "..".');
  process.exit(Number(!r.ok));
}

const s = z.suggest(ROOT);
if (argv.includes('--json')) console.log(JSON.stringify(s));
else console.log(`[where] ${s.set ? 'set' : 'suggested'}: ${s.hostDir} → project "${s.name}" (${s.why})`);
