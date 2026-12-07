// Asset hook: upload the placed file to an Azure blob container, print {"url": …} (without the SAS token).
// stdin: { file, type, folder, container, … }   env/.env: TRINITY_BLOB_URL, TRINITY_BLOB_SAS
const fs = require('node:fs'), path = require('node:path');
const env = { ...readEnv(), ...process.env };
const vars = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
// the names before 2026-11-27 (datei, titel, ordner …) when a call still sends only those
for (const [o, n] of [['datei', 'file'], ['titel', 'title'], ['ordner', 'folder'], ['typ', 'type'], ['aufgabe', 'task'], ['sitzung', 'session']]) if (vars[n] === undefined && vars[o] !== undefined) vars[n] = vars[o];
const base = String(env.TRINITY_BLOB_URL || '').replace(/\/+$/, ''), sas = String(env.TRINITY_BLOB_SAS || '').replace(/^\?/, '');
if (!base || !sas) { console.error('TRINITY_BLOB_URL and TRINITY_BLOB_SAS are missing in .env.'); process.exit(1); }
const d = new Date(), day = d.toISOString().slice(0, 10);
const blob = [path.basename(vars.container || vars.folder || 'eingang'), day, path.basename(vars.file)].map(encodeURIComponent).join('/');
fetch(`${base}/${blob}?${sas}`, { method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob', 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(vars.file) })
  .then(r => { if (!r.ok) throw new Error('Azure Blob: ' + r.status); console.log(JSON.stringify({ url: `${base}/${blob}` })); })
  .catch(e => { console.error(e.message); process.exit(1); });
function readEnv() {
  try { return Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).map(l => /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(l)).filter(Boolean).map(m => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')])); } catch { return {}; }
}
