/**
 * render-template.js — fill {{KEY}} placeholders in a template and write the result.
 *
 * The setup flow uses it to turn files such as trinity-app/setup/CLAUDE.md.template
 * into real project files. Values come from a JSON object, given either as a file
 * path (third argument) or on stdin.
 *
 *   usage:  render-template.js <template> <output> [vars.json]
 *   e.g.    render-template.js CLAUDE.md.template CLAUDE.md vars.json
 *   or pipe the values in:  echo '{"PROJECT_NAME":"MyApp"}' | render-template.js CLAUDE.md.template CLAUDE.md
 *
 * Rules:
 *   - a key is upper case letters, digits and underscores; each {{KEY}} with a value is replaced
 *   - a {{KEY}} without a value stays as written and is named in a warning
 *   - the output file is (over)written without asking
 */

const fs   = require('node:fs');
const path = require('node:path');
const { findProjectRoot } = require('./lib/project-root.js');
const { paths } = require('./lib/paths.js');

const TAG = '[render-template]';
const PLACEHOLDER = /\{\{([A-Z0-9_]+)\}\}/g;

function die(message, code = 1) {
  console.error(message);
  process.exit(code);
}

/**
 * Skills name templates by their logical location ("trinity-app/setup/…"), which is not
 * where they live in a nested install (e.g. ".trinity/trinity-app"). Map such prefixes
 * onto the real folders; the legacy "trinity-brain/templates/…" now means the setup folder.
 * Returns the input unchanged when nothing matches, so the caller reports it.
 */
function locateTemplate(given) {
  if (fs.existsSync(given)) return given;

  const projectRoot = findProjectRoot();
  const dirs = paths(projectRoot);
  const rewrites = [
    [/^trinity-app(?=[/\\])/, dirs.appDir],
    [/^trinity-brain[/\\]templates(?=[/\\])/, dirs.setupDir],
    [/^trinity-brain(?=[/\\])/, dirs.brainDir],
  ];
  for (const [prefix, replacement] of rewrites) {
    const candidate = given.replace(prefix, replacement);
    if (candidate !== given && fs.existsSync(candidate)) return candidate;
  }

  const fromRoot = path.join(projectRoot, given);
  return fs.existsSync(fromRoot) ? fromRoot : given;
}

function loadValues(file) {
  if (file) {
    if (!fs.existsSync(file)) die(`${TAG} vars file not found: ${file}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  const piped = fs.readFileSync(0, 'utf8').trim();
  if (!piped) die(`${TAG} no vars provided (no file, empty stdin)`);
  return JSON.parse(piped);
}

/** Replace placeholders; report which keys appeared and which had no value. */
function fill(text, values) {
  const found = new Set();
  const missing = new Set();
  const output = text.replace(PLACEHOLDER, (whole, key) => {
    found.add(key);
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      missing.add(key);
      return whole;
    }
    return String(values[key]);
  });
  return { output, found, missing };
}

function main(argv) {
  const [templateArg, outFile, valuesFile] = argv;
  if (!templateArg || !outFile) die('Usage: node render-template.js <template> <output> [vars.json]', 2);

  const templateFile = locateTemplate(templateArg);
  if (!fs.existsSync(templateFile)) die(`${TAG} template not found: ${templateArg}`);

  const values = loadValues(valuesFile);
  const { output, found, missing } = fill(fs.readFileSync(templateFile, 'utf8'), values);

  const outDir = path.dirname(outFile);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, output, 'utf8');

  console.log(`${TAG} wrote ${outFile}`);
  console.log(`  placeholders found:    ${found.size}`);
  console.log(`  substituted:           ${found.size - missing.size}`);
  if (missing.size) console.warn(`  unsubstituted (left as-is): ${[...missing].join(', ')}`);
}

main(process.argv.slice(2));
