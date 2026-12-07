// Asset hook: track the placed file's ending in its folder with git LFS (.gitattributes). Prints nothing on success.
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const vars = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
// the names before 2026-11-27 (datei, titel, ordner …) when a call still sends only those
for (const [o, n] of [['datei', 'file'], ['titel', 'title'], ['ordner', 'folder'], ['typ', 'type'], ['aufgabe', 'task'], ['sitzung', 'session']]) if (vars[n] === undefined && vars[o] !== undefined) vars[n] = vars[o];
const ext = path.extname(vars.file || '').toLowerCase();
if (!ext) process.exit(0);
const folder = vars.container || vars.folder || path.dirname(vars.file);
try { execFileSync('git', ['lfs', 'version'], { stdio: 'ignore' }); } catch { console.error('git LFS is not installed (git lfs install).'); process.exit(1); }
execFileSync('git', ['lfs', 'track', `${folder}/**/*${ext}`], { stdio: ['ignore', 'ignore', 'inherit'] });
