// Asset hook: attach the placed file to its Azure DevOps work item, print {"ticket": <link of the work item>, "label": "#4411"}.
// stdin: { file, title, beschreibung, ticket, … }   env/.env: TRINITY_AZDO_ORG, TRINITY_AZDO_PROJECT, TRINITY_AZDO_TOKEN (TRINITY_AZDO_URL)
const fs = require('node:fs'), path = require('node:path');
const env = { ...readEnv(), ...process.env };
const vars = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
// the names before 2026-11-27 (datei, titel, ordner …) when a call still sends only those
for (const [o, n] of [['datei', 'file'], ['titel', 'title'], ['ordner', 'folder'], ['typ', 'type'], ['aufgabe', 'task'], ['sitzung', 'session']]) if (vars[n] === undefined && vars[o] !== undefined) vars[n] = vars[o];
// the work item: AB#4411, #4411, 4411 or …/_workitems/edit/4411
const m = /(?:_workitems\/edit\/|AB#|#|^)(\d{1,9})\b/i.exec(String(vars.ticket || '').trim());
if (!m) process.exit(0);   // no ticket: nothing to do
const id = m[1];
const org = env.TRINITY_AZDO_ORG, project = env.TRINITY_AZDO_PROJECT, token = env.TRINITY_AZDO_TOKEN;
if (!org || !project || !token) { console.error('TRINITY_AZDO_ORG, TRINITY_AZDO_PROJECT and TRINITY_AZDO_TOKEN are missing in .env.'); process.exit(1); }
const base = `${String(env.TRINITY_AZDO_URL || 'https://dev.azure.com').replace(/\/+$/, '')}/${encodeURIComponent(org)}/${encodeURIComponent(project)}`;
const auth = 'Basic ' + Buffer.from(':' + token).toString('base64');
const name = path.basename(vars.file);

(async () => {
  const up = await fetch(`${base}/_apis/wit/attachments?fileName=${encodeURIComponent(name)}&api-version=7.1`, {
    method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(vars.file) });
  const a = await up.json().catch(() => ({}));
  if (!up.ok || !a.url) throw new Error(`Azure DevOps (attachment): ${up.status} ${a.message || ''}`.trim());
  const comment = [vars.title, vars.beschreibung].filter(Boolean).join(' – ').slice(0, 250);
  const link = await fetch(`${base}/_apis/wit/workitems/${id}?api-version=7.1`, {
    method: 'PATCH', headers: { Authorization: auth, 'Content-Type': 'application/json-patch+json' },
    body: JSON.stringify([{ op: 'add', path: '/relations/-', value: { rel: 'AttachedFile', url: a.url, attributes: { comment } } }]) });
  const w = await link.json().catch(() => ({}));
  if (!link.ok) throw new Error(`Azure DevOps (Work Item ${id}): ${link.status} ${w.message || ''}`.trim());
  console.log(JSON.stringify({ ticket: `${base}/_workitems/edit/${id}`, label: '#' + id }));
})().catch(e => { console.error(e.message); process.exit(1); });

function readEnv() {
  try { return Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).map(l => /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(l)).filter(Boolean).map(x => [x[1], x[2].replace(/^(["'])(.*)\1$/, '$2')])); } catch { return {}; }
}
