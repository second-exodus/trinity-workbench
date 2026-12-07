// Asset hook: add the placed file to its Zammad ticket as an internal note with attachment, print {"ticket": <link of the ticket>, "label": "#<its number>"}.
// stdin: { file, title, beschreibung, ticket, … }   env/.env: TRINITY_ZAMMAD_URL, TRINITY_ZAMMAD_TOKEN
const fs = require('node:fs'), path = require('node:path');
const env = { ...readEnv(), ...process.env };
const vars = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
// the names before 2026-11-27 (datei, titel, ordner …) when a call still sends only those
for (const [o, n] of [['datei', 'file'], ['titel', 'title'], ['ordner', 'folder'], ['typ', 'type'], ['aufgabe', 'task'], ['sitzung', 'session']]) if (vars[n] === undefined && vars[o] !== undefined) vars[n] = vars[o];
const ref = String(vars.ticket || '').trim();
// …/#ticket/zoom/123 is the ticket's id; #4411, 4411 is its number
const zoom = /#ticket\/zoom\/(\d+)/.exec(ref), num = zoom ? null : /(?:#|^)(\d{1,12})\b/.exec(ref);
if (!zoom && !num) process.exit(0);   // no ticket: nothing to do
const url = String(env.TRINITY_ZAMMAD_URL || '').replace(/\/+$/, ''), token = env.TRINITY_ZAMMAD_TOKEN;
if (!url || !token) { console.error('TRINITY_ZAMMAD_URL and TRINITY_ZAMMAD_TOKEN are missing in .env.'); process.exit(1); }
const headers = { Authorization: 'Token token=' + token, 'Content-Type': 'application/json' };
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };

(async () => {
  let id = zoom && zoom[1], number = num && num[1];
  if (!id) {
    const s = await fetch(`${url}/api/v1/tickets/search?query=${encodeURIComponent('number:' + num[1])}&limit=1`, { headers });
    const o = await s.json().catch(() => ({}));
    if (!s.ok) throw new Error(`Zammad (search): ${s.status} ${o.error || ''}`.trim());
    // the answer is a list of tickets, or { tickets: [ids], assets }
    id = Array.isArray(o) ? (o[0] && o[0].id) : (o.tickets && o.tickets[0]);
    if (!id) throw new Error(`Zammad: no ticket with the number ${num[1]}.`);
  } else {
    // a link names the id; people know the number
    const g = await fetch(`${url}/api/v1/tickets/${id}`, { headers });
    const o = await g.json().catch(() => ({}));
    if (g.ok && o.number) number = String(o.number);
  }
  const name = path.basename(vars.file);
  const r = await fetch(`${url}/api/v1/ticket_articles`, { method: 'POST', headers, body: JSON.stringify({
    ticket_id: Number(id), type: 'note', internal: true, content_type: 'text/plain',
    subject: vars.title || name, body: [vars.title, vars.beschreibung].filter(Boolean).join('\n\n') || name,
    attachments: [{ filename: name, data: fs.readFileSync(vars.file).toString('base64'), 'mime-type': MIME[path.extname(name).toLowerCase()] || 'application/octet-stream' }] }) });
  const a = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Zammad (note on ticket ${id}): ${r.status} ${a.error || ''}`.trim());
  console.log(JSON.stringify({ ticket: `${url}/#ticket/zoom/${id}`, label: '#' + (number || id) }));
})().catch(e => { console.error(e.message); process.exit(1); });

function readEnv() {
  try { return Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).map(l => /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(l)).filter(Boolean).map(x => [x[1], x[2].replace(/^(["'])(.*)\1$/, '$2')])); } catch { return {}; }
}
