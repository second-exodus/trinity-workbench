// Asset hook: upload the placed file to a SharePoint library (Microsoft Graph), print {"url": …}.
// stdin: { file, type, folder, container, task, session, title }   env/.env: TRINITY_SHAREPOINT_DRIVE, TRINITY_SHAREPOINT_TOKEN
const fs = require('node:fs'), path = require('node:path');
const env = { ...readEnv(), ...process.env };
const vars = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
// the names before 2026-11-27 (datei, titel, ordner …) when a call still sends only those
for (const [o, n] of [['datei', 'file'], ['titel', 'title'], ['ordner', 'folder'], ['typ', 'type'], ['aufgabe', 'task'], ['sitzung', 'session']]) if (vars[n] === undefined && vars[o] !== undefined) vars[n] = vars[o];
const drive = env.TRINITY_SHAREPOINT_DRIVE, token = env.TRINITY_SHAREPOINT_TOKEN;
if (!drive || !token) { console.error('TRINITY_SHAREPOINT_DRIVE and TRINITY_SHAREPOINT_TOKEN are missing in .env.'); process.exit(1); }
const folder = [env.TRINITY_SHAREPOINT_FOLDER || 'Trinity-Assets', path.basename(vars.container || vars.folder || 'eingang')].join('/');
const name = path.basename(vars.file);
const target = `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(drive)}/root:/${folder.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=rename`;
fetch(target, { method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(vars.file) })
  .then(async r => { const o = await r.json().catch(() => ({})); if (!r.ok || !o.webUrl) throw new Error(`SharePoint: ${r.status} ${(o.error && o.error.message) || ''}`.trim()); console.log(JSON.stringify({ url: o.webUrl })); })
  .catch(e => { console.error(e.message); process.exit(1); });
function readEnv() {
  try { return Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).map(l => /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(l)).filter(Boolean).map(m => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')])); } catch { return {}; }
}
