'use strict';
const fs = require('node:fs');
const path = require('node:path');
const S = require('./storage-location');
const platform = require('./platform');
const I = require('./pages-internal');
const { writeIfChanged } = require('./write-if-changed');
const { sibling } = require('./storage-names');
const queueFile = root => sibling(root, S.localDir(root), 'laeufe-upload.json', 'runs-upload.json');
const teamFile = root => sibling(root, S.localDir(root), 'laeufe-team.json', 'runs-team.json');
function read(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function save(file, value) { writeIfChanged(file, JSON.stringify(value, null, 2) + '\n'); }
function enqueue(root, file) {
  const queue = read(queueFile(root), []), body = read(file, null); if (!body) return;
  const id = path.basename(file, '.json'), item = { id, body };
  const index = queue.findIndex(q => q.id === id); if (index < 0) queue.push(item); else queue[index] = item;
  save(queueFile(root), queue);
}
const running = new Map();
function run(root) {
  if (running.has(root)) return running.get(root);
  const work = upload(root).finally(() => running.delete(root)); running.set(root, work); return work;
}
async function upload(root) {
  if (!I.ready(root)) return { ok: false, error: 'not-connected' };
  const done = [], failed = [];
  for (const item of read(queueFile(root), [])) {
    let r; try { r = await platform.callAs(root, 'PUT', `/projects/${I.project(root)}/runs/${item.id}`, require('./commit-checks').redact(item.body)); } catch { r = { status: 0 }; }
    if (r.status >= 200 && r.status < 300) {
      // A hook may have queued a newer summary while this request was in flight.
      save(queueFile(root), read(queueFile(root), []).filter(q => q.id !== item.id || JSON.stringify(q.body) !== JSON.stringify(item.body))); done.push(item.id);
    } else failed.push({ id: item.id, error: !r.status || r.status >= 500 ? 'offline' : r.body?.error || 'server' });
  }
  return { ok: !failed.length, done, failed };
}
async function refresh(root) {
  if (!I.ready(root)) return { ok: false, error: 'not-connected' };
  const r = await platform.callAs(root, 'GET', `/projects/${I.project(root)}/runs?days=90`);
  if (r.status !== 200) return { ok: false, error: !r.status || r.status >= 500 ? 'offline' : r.body?.error || 'server' };
  save(teamFile(root), r.body.runs); return { ok: true };
}
function team(root) { return read(teamFile(root), []); }
module.exports = { enqueue, run, refresh, team, queueFile, teamFile };
