'use strict';

/**
 * platform-http — /api/platform/* (trinity-internal): every route of the platform part of the workbench, taken out of
 * engine/ui.js unchanged (P4 4.1, design entwicklung/design/internal-im-browser.html) so that two places serve them:
 *   the workbench (engine/ui.js), for the project it runs in;
 *   the platform server for a browser session (P4 4.2): root is then the person's folder on the server, not a project,
 *   and browser: true refuses what needs files on a computer (WORKBENCH_ONLY) with 409 workbench-only.
 *
 *   handle(req, res, url, { root, json, readBody, readBigBody, sendFile, browser }) → true when it answered
 */

// what needs a project on this computer (its files, its repo, its agents): not in a browser session (G2)
const WORKBENCH_ONLY = [
  ['POST', /^\/api\/platform\/connection$/], [null, /^\/api\/platform\/(join|leave|browser-link)$/], [null, /^\/api\/platform\/oidc\//],
  [null, /^\/api\/platform\/(share|share-check|shareable|taken|updates|local-media)$/], [null, /^\/api\/platform\/take(\/|$)/],
  ['POST', /^\/api\/platform\/project-cover$/], [null, /^\/api\/platform\/work\/(op|op-again)$/],
  // the Werkraum: looking, the Absprache, Danger-Zones, starting and closing are the server's; what needs the consoles of
  // this computer (Konsolen-Board, Mitverfolgen, 2 Versionen, Branch teilen) is not (docs/internal-im-browser.md)
  [null, /^\/api\/platform\/workroom\/(consoles|versions|version|follow|share-branch)$/],
  [null, /^\/api\/platform\/handovers\/switch$/],
];
const workbenchOnly = (req, url) => WORKBENCH_ONLY.some(([m, re]) => (!m || m === req.method) && re.test(url.pathname))
  || (url.pathname === '/api/platform/project-cover' && url.searchParams.get('id') === 'local')
  || (url.pathname === '/api/platform/project' && url.searchParams.get('id') === 'local')
  || (url.pathname === '/api/platform/project-overview' && (url.searchParams.get('id') || 'local') === 'local')
  || (url.pathname === '/api/platform/workroom' && (url.searchParams.get('id') || 'local') === 'local');

async function handle(req, res, url, { root: ROOT, json, readBody, readBigBody, sendFile, browser = false }) {
  if (!url.pathname.startsWith('/api/platform/')) return false;
  if (browser && workbenchOnly(req, url)) { json(res, 409, { ok: false, error: 'workbench-only' }); return true; }
  await (async () => {
      const platformLib = require('./platform');
      if (url.pathname === '/api/platform/connection') {
        if (req.method === 'GET') return json(res, 200, await platformLib.state(ROOT));
        if (req.method === 'POST') { const b = await readBody(req); return json(res, 200, await platformLib.connect(ROOT, b.url)); }
      }
      if (req.method === 'POST' && url.pathname === '/api/platform/join') { const b = await readBody(req); return json(res, 200, await platformLib.join(ROOT, b.code, b.name)); }
      // 1.34: signing out ends the key on the server too; { everywhere: true } every key of the person
      if (req.method === 'POST' && url.pathname === '/api/platform/leave') { const b = await readBody(req).catch(() => ({})); return json(res, 200, await platformLib.signOut(ROOT, { everywhere: !!(b && b.everywhere) })); }
      // 1.35: a one-time link into the browser, signed in as me
      if (req.method === 'POST' && url.pathname === '/api/platform/browser-link') return json(res, 200, await platformLib.browserLink(ROOT));
      // 1.36: Trinity's rules — the company's, a project's (?id=, "local" this one), what applies to me (?project=)
      if (url.pathname === '/api/platform/trinity-rules') {
        if (req.method === 'GET') return json(res, 200, await platformLib.trinityRules(ROOT));
        if (req.method === 'PUT' || req.method === 'POST') return json(res, 200, await platformLib.saveTrinityRules(ROOT, await readBody(req).catch(() => ({}))));
      }
      if (url.pathname === '/api/platform/project-trinity') {
        const id = url.searchParams.get('id') || 'local';
        if (req.method === 'GET') return json(res, 200, await platformLib.projectTrinity(ROOT, id));
        if (req.method === 'PUT' || req.method === 'POST') return json(res, 200, await platformLib.saveProjectTrinity(ROOT, id, await readBody(req).catch(() => ({}))));
      }
      // 1.38: my chats with Trinity on the server (?scope=me|<project>|local), one (?id=), save, remove, an answer into the project's chat
      if (url.pathname === '/api/platform/trinity-chats') {
        if (req.method === 'GET') return json(res, 200, url.searchParams.get('id') ? await platformLib.trinityChat(ROOT, url.searchParams.get('id')) : await platformLib.trinityChats(ROOT, url.searchParams.get('scope') || ''));
        if (req.method === 'POST' || req.method === 'PUT') { const b = await readBody(req).catch(() => ({})); return json(res, 200, await platformLib.saveTrinityChat(ROOT, (b && b.chat) || {})); }
      }
      if (req.method === 'POST' && url.pathname === '/api/platform/trinity-chats/remove') { const b = await readBody(req).catch(() => ({})); return json(res, 200, await platformLib.removeTrinityChat(ROOT, b && b.id)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/trinity-chats/run') { const b = await readBody(req).catch(() => ({})); return json(res, 200, await platformLib.runTrinityChat(ROOT, b && b.id, b || {})); }
      if (req.method === 'POST' && url.pathname === '/api/platform/trinity-chats/post') { const b = await readBody(req).catch(() => ({})); return json(res, 200, await platformLib.postTrinityAnswer(ROOT, b && b.id, b && b.message, b && b.channel)); }
      if (req.method === 'GET' && url.pathname === '/api/platform/my-trinity') return json(res, 200, await platformLib.myTrinity(ROOT, url.searchParams.get('project') || ''));
      if (req.method === 'POST' && url.pathname === '/api/platform/session-end') { const b = await readBody(req).catch(() => ({})); return json(res, 200, await platformLib.endSession(ROOT, b && b.id)); }
      // sign-in with the company account (OIDC): begin, then pick the key up once the browser is done
      if (req.method === 'POST' && url.pathname === '/api/platform/oidc/begin') return json(res, 200, await platformLib.oidcBegin(ROOT));
      if (req.method === 'POST' && url.pathname === '/api/platform/oidc/take') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.oidcTake(ROOT, b.ticket)); }
      // 1.63: a link by mail and inviting by mail
      if (req.method === 'POST' && url.pathname === '/api/platform/mail/begin') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.mailBegin(ROOT, b.email, b.lang)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/mail/take') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.mailTake(ROOT, b.ticket)); }
      if (req.method === 'GET' && url.pathname === '/api/platform/mail-invites') return json(res, 200, await platformLib.mailInvites(ROOT));
      if (req.method === 'POST' && url.pathname === '/api/platform/mail-invites') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.mailInvite(ROOT, b)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/mail-invites/remove') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.mailInviteRemove(ROOT, b.email)); }
      // the platform's backups (admins)
      if (url.pathname === '/api/platform/backups') {
        if (req.method === 'GET') return json(res, 200, await platformLib.backups(ROOT));
        if (req.method === 'POST') return json(res, 200, await platformLib.runBackup(ROOT));
      }
      if (req.method === 'POST' && url.pathname === '/api/platform/share-check') { const b = await readBody(req) || {}; return json(res, 200, require('./platform-share').check(ROOT, b.items)); }
      // 1.33: one's profile picture (drawn small in the browser), or { remove: true }
      if (req.method === 'POST' && url.pathname === '/api/platform/profile-photo') { const b = await readBigBody(req, 2e6).catch(() => ({})); return json(res, 200, await require('./platform-people').photoSet(ROOT, b)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/project-cover') { const b = await readBigBody(req, 56e6).catch(() => ({})); return json(res, 200, platformLib.coverSet(ROOT, b)); }
      // 1.48: the company's cover, set or removed by the admin ({ mime, data } or { remove: true })
      // 1.50: share this project's knowledge ({ types }), bring it up to date ({}) or end it ({ remove: true })
      if (req.method === 'POST' && url.pathname === '/api/platform/knowledge-share') { const b = await readBody(req) || {}; const kn = require('./platform-knowledge'); return json(res, 200, typeof b.auto === 'boolean' ? kn.setAuto(ROOT, b.auto) : await kn.share(ROOT, b)); }
      // 1.49: the company design, set from an own design, a template or design.json, or removed (admin; lib/platform-design.js)
      if (req.method === 'POST' && url.pathname === '/api/platform/company-design') { const b = await readBigBody(req, 2e6).catch(() => ({})); return json(res, 200, await require('./platform-design').set(ROOT, b)); }
      // 1.66: the company mascot, set from its pictures ({ name, files }) or removed ({ remove: true }) (admin; lib/platform-mascot.js)
      if (req.method === 'POST' && url.pathname === '/api/platform/company-mascot') { const b = await readBigBody(req, 8e6).catch(() => ({})); return json(res, 200, await require('./platform-mascot').set(ROOT, b)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/company-cover') { const b = await readBigBody(req, 56e6).catch(() => ({})); return json(res, 200, await platformLib.companyCoverSet(ROOT, b)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/item-state') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.itemState(ROOT, String(b.id || ''), b.state, b.successor)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/invite') return json(res, 200, await platformLib.invite(ROOT));
      // 1.25: inviting, people and the protocol (admins; the server refuses everyone else)
      if (req.method === 'GET' && url.pathname === '/api/platform/invites') return json(res, 200, await platformLib.invites(ROOT));
      if (req.method === 'GET' && url.pathname === '/api/platform/usage') return json(res, 200, await platformLib.usage(ROOT));
      if (req.method === 'GET' && url.pathname === '/api/platform/admin-people') return json(res, 200, await platformLib.adminPeople(ROOT));
      if (req.method === 'POST' && url.pathname === '/api/platform/admin-block') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.adminBlock(ROOT, b.id, b.blocked)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/admin-anonymize') { const b = await readBody(req) || {}; return json(res, 200, await platformLib.adminAnonymize(ROOT, b.id)); }
      if (req.method === 'GET' && url.pathname === '/api/platform/audit') return json(res, 200, await platformLib.audit(ROOT, url.searchParams.get('before'), url.searchParams.get('limit'), url.searchParams.get('kind')));
      // 1.25: privacy switches, the data sheet, my data
      if (url.pathname === '/api/platform/privacy') {
        if (req.method === 'GET') return json(res, 200, await platformLib.privacy(ROOT));
        if (req.method === 'POST') return json(res, 200, await platformLib.privacySave(ROOT, await readBody(req)));
      }
      if (req.method === 'POST' && url.pathname === '/api/platform/profile-delete') return json(res, 200, await platformLib.profileDelete(ROOT));
      if (req.method === 'GET' && (url.pathname === '/api/platform/privacy-sheet.md' || url.pathname === '/api/platform/my-data.json')) {
        const sheet = url.pathname.endsWith('.md');
        const r = await platformLib.rawGet(ROOT, sheet ? '/admin/privacy-sheet' : '/me/data');
        if (r.status !== 200) return json(res, r.status || 502, r.body || { error: 'unreachable' });
        res.writeHead(200, { 'Content-Type': (sheet ? 'text/markdown' : 'application/json') + '; charset=utf-8', 'Content-Disposition': 'attachment; filename="' + (sheet ? 'datenschutz-blatt.md' : 'meine-daten.json') + '"', 'Cache-Control': 'no-store' });
        return res.end(r.text);
      }
      if (req.method === 'GET' && url.pathname === '/api/platform/audit.csv') {
        const r = await platformLib.auditCsv(ROOT);
        if (r.status !== 200) return json(res, r.status || 502, r.body || { error: 'unreachable' });
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="protokoll.csv"', 'Cache-Control': 'no-store' });
        return res.end(r.text);
      }
      // 1.64 Server einrichten (admins): the steps, „seen“, secrets in, the second place of the backup
      if (req.method === 'GET' && url.pathname === '/api/platform/server-setup') return json(res, 200, await platformLib.serverSetup(ROOT));
      if (req.method === 'POST' && url.pathname === '/api/platform/server-setup/seen') return json(res, 200, await platformLib.serverSetupSeen(ROOT));
      if (req.method === 'POST' && url.pathname === '/api/platform/server-secret') { const b = (await readBody(req)) || {}; return json(res, 200, await platformLib.serverSecret(ROOT, b.name, b.value)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/backup-copy') { const b = (await readBody(req)) || {}; return json(res, 200, await platformLib.backupCopy(ROOT, b.dir)); }
      // 1.65: for the Internal in the browser, the open slide of „Server einrichten“ and Trinity's filled fields, through
      // the person's folder (lib/server-assist.js); a workbench uses its own routes and the live event instead
      if (req.method === 'POST' && url.pathname === '/api/platform/server-setup/where') { const b = (await readBody(req)) || {}; require('./server-assist').whereSet(ROOT, b.step); return json(res, 200, { ok: true }); }
      if (req.method === 'GET' && url.pathname === '/api/platform/server-setup/prefill') return json(res, 200, { ok: true, prefill: require('./server-assist').prefillTake(ROOT) });
      if (url.pathname === '/api/platform/settings') {
        if (req.method === 'GET') return json(res, 200, await platformLib.settings(ROOT));
        if (req.method === 'POST') { const b = await readBody(req); return json(res, 200, await platformLib.saveSettings(ROOT, b)); }
      }
      // A5 Team-Topf: pools and usage, the switch for Claude Code here, the admin's setup; keys go in only
      if (url.pathname === '/api/platform/pools') {
        if (req.method === 'GET') return json(res, 200, await platformLib.pools(ROOT));
        if (req.method === 'POST') { const b = await readBody(req); return json(res, 200, platformLib.usePool(ROOT, b.pool ? String(b.pool) : null)); }
      }
      if (url.pathname === '/api/platform/pools/settings') {
        if (req.method === 'GET') return json(res, 200, await platformLib.poolSettings(ROOT));
        if (req.method === 'POST') { const b = await readBody(req); return json(res, 200, await platformLib.savePoolSettings(ROOT, b)); }
      }
      // A6 Präsenz und Übergabe
      if (url.pathname === '/api/platform/presence') {
        if (req.method === 'GET') return json(res, 200, await platformLib.presence(ROOT));
        if (req.method === 'POST') { const b = await readBody(req); return json(res, 200, await platformLib.setPresence(ROOT, !!b.on)); }
      }
      if (url.pathname === '/api/platform/handovers') {
        if (req.method === 'GET') return json(res, 200, { ...(await platformLib.handovers(ROOT)), branch: platformLib.currentBranch(ROOT) });
        if (req.method === 'POST') { const b = await readBody(req); return json(res, 200, await platformLib.handOver(ROOT, b)); }
      }
      if (req.method === 'POST' && url.pathname === '/api/platform/handovers/decide') { const b = await readBody(req); return json(res, 200, await platformLib.decideHandover(ROOT, String(b.id || ''), !!b.accept)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/handovers/switch') { const b = await readBody(req); return json(res, 200, platformLib.switchBranch(ROOT, String(b.branch || ''))); }
      if (req.method === 'POST' && url.pathname === '/api/platform/pools/key') { const b = await readBody(req); return json(res, 200, await platformLib.setPoolKey(ROOT, String(b.pool || ''), b.key)); }
      if (req.method === 'POST' && url.pathname === '/api/platform/check') { const b = await readBody(req); return json(res, 200, await platformLib.check(b.url)); }
      // K2 Teilen: send single items or a suite as a new version (engine/lib/platform-share.js)
      // K4 Übernehmen: plan and take an item or a suite into this project (engine/lib/platform-take.js)
      // Übernehmen mit KI: Trinity schlägt je Teil Aktion und Ziel vor (engine/lib/platform-take-ai.js); schreibt nichts
      if (req.method === 'POST' && url.pathname === '/api/platform/take/suggest') { const b = await readBody(req) || {}; return json(res, 200, await require('./platform-take-ai').suggest(ROOT, String(b.id || ''), { connection: b.connection ? String(b.connection) : '' })); }
      // G: Mischen (KI) — the AI merges one file of an update for the preview; nothing is written
      if (req.method === 'POST' && url.pathname === '/api/platform/take/merge') { const b = await readBody(req) || {}; return json(res, 200, await require('./platform-take-files').mergeAi(ROOT, String(b.id || ''), String(b.key || ''), String(b.rel || ''), { connection: b.connection ? String(b.connection) : '' })); }
      if (req.method === 'POST' && url.pathname === '/api/platform/take') { const b = await readBody(req); return json(res, 200, await require('./platform-take').take(ROOT, String((b || {}).id || ''), b || {})); }
      // Zugang und Freigabe (A7, engine/lib/platform-access.js): one route, the action says what changes
      if (req.method === 'POST' && url.pathname === '/api/platform/access') {
        const b = await readBody(req) || {};
        const pa = require('./platform-access');
        const id = String(b.id || '');
        if (b.action === 'access') return json(res, 200, await pa.setAccess(ROOT, id, b.access || {}));
        if (b.action === 'member') return json(res, 200, await pa.setMember(ROOT, id, b.person, b.role));
        if (b.action === 'remove') return json(res, 200, await pa.removeMember(ROOT, id, String(b.person || '')));
        if (b.action === 'join') return json(res, 200, await pa.join(ROOT, id));
        if (b.action === 'grant') return json(res, 200, await pa.setGrant(ROOT, String(b.item || ''), b.grant));
        if (b.action === 'release') return json(res, 200, await pa.setRelease(ROOT, id, b.release || {}));
        return json(res, 400, { ok: false, error: 'invalid' });
      }
      // Personen (K5, engine/lib/platform-people.js): switch one's own profile on or off, the short text about oneself
      if (req.method === 'POST' && url.pathname === '/api/platform/profile') {
        const b = await readBody(req) || {};
        return json(res, 200, await require('./platform-people').saveProfile(ROOT, b));
      }
      // D: who belongs to a Gewerk (admin, Einstellungen › Plattform einrichten)
      if (req.method === 'POST' && url.pathname === '/api/platform/trade') {
        const b = await readBody(req) || {};
        return json(res, 200, await require('./platform-people').setTrade(ROOT, String(b.id || ''), b.members));
      }
      // 1.57: who looks after a topic and whether it asks for review (Prüfungen › Deine Themen)
      if (req.method === 'POST' && url.pathname === '/api/platform/stewards') {
        const b = await readBody(req) || {};
        const ps = require('./platform-start');
        // 1.58: ask to look after a topic; accept or decline someone who asked
        if (b.action === 'request') return json(res, 200, await ps.requestSteward(ROOT, String(b.topic || '')));
        if (b.action === 'decide') return json(res, 200, await ps.decideSteward(ROOT, String(b.topic || ''), String(b.person || ''), b.accept === true));
        return json(res, 200, await ps.setStewards(ROOT, String(b.topic || ''), b.stewards, b.review));
      }
      // Start (K6 and Prüfen, engine/lib/platform-start.js): accept or decline a submission; declining needs a reason
      if (req.method === 'POST' && url.pathname === '/api/platform/decide') {
        const b = await readBody(req) || {};
        return json(res, 200, await require('./platform-start').decide(ROOT, String(b.id || ''), !!b.accept, String(b.note || '')));
      }
      // the news as they happen: one connection to the server for every open Start, relayed as Server-Sent Events
      if (req.method === 'GET' && url.pathname === '/api/platform/news/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(': da\n\n');
        const off = require('./platform-start').subscribe(ROOT, n => { try { res.write(`event: news\ndata: ${JSON.stringify(n)}\n\n`); } catch { /* closed */ } });
        const beat = setInterval(() => { try { res.write(': da\n\n'); } catch { /* closed */ } }, 25000);
        req.on('close', () => { clearInterval(beat); off(); });
        return;
      }
      // 1.13 live: board, chat, calls and the set-up of a call (WebRTC) as they happen, relayed the same way.
      // A board change of this project or an op waiting for it starts a sync at once (engine/lib/platform-work.js).
      if (req.method === 'GET' && url.pathname === '/api/platform/live/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(': da\n\n');
        const off = require('./platform-start').subscribeLive(ROOT, n => { try { res.write(`event: live\ndata: ${JSON.stringify(n)}\n\n`); } catch { /* closed */ } });
        const beat = setInterval(() => { try { res.write(': da\n\n'); } catch { /* closed */ } }, 25000);
        req.on('close', () => { clearInterval(beat); off(); });
        return;
      }
      // A11 Werkraum (engine/lib/platform-workroom.js); "local" is this project
      if (url.pathname.startsWith('/api/platform/workroom')) {
        const wr = require('./platform-workroom');
        const w = url.pathname.slice('/api/platform/workroom'.length).replace(/^\//, '');
        const q = k => url.searchParams.get(k) || '';
        if (req.method === 'GET' && w === '') {
          const s = await wr.state(ROOT, q('id'));
          // a browser has no project on a computer: no project is its own here
          if (browser && s.ok) s.local = false;
          return json(res, 200, s);
        }
        if (req.method === 'GET' && w === 'consoles') return json(res, 200, await wr.consoles(ROOT));
        if (req.method === 'GET' && w === 'versions') return json(res, 200, wr.versions(ROOT));
        if (req.method === 'GET' && w === 'workspaces') return json(res, 200, await wr.workspaces(ROOT, q('id')));
        if (req.method === 'POST') {
          const b = (await readBody(req)) || {};
          const id = String(b.id || 'local');
          // in a browser there is no project of one's own: every call names the project
          if (browser && id === 'local') return json(res, 409, { ok: false, error: 'workbench-only' });
          if (w === 'start') return json(res, 200, await wr.start(ROOT, id, b));
          if (w === 'close') return json(res, 200, await wr.close(ROOT, id));
          if (w === 'message') return json(res, 200, await wr.message(ROOT, id, String(b.zone || ''), b));
          if (w === 'talk') return json(res, 200, await wr.talk(ROOT, id, { text: b.text }));
          if (w === 'propose') return json(res, 200, await wr.propose(ROOT, id, String(b.zone || ''), b));
          if (w === 'decide') return json(res, 200, await wr.decide(ROOT, id, String(b.zone || ''), b));
          if (w === 'stop') return json(res, 200, await wr.stopWorkspace(ROOT, String(b.ws || '')));
          if (w === 'follow') return json(res, 200, await wr.follow(ROOT, String(b.agent || '')));
          if (w === 'version') return json(res, 200, wr.version(ROOT, String(b.console || ''), String(b.path || ''), b.hunk, String(b.keep || '')));
          if (w === 'answer') return json(res, 200, await wr.answer(ROOT, id, String(b.approval || ''), String(b.answer || '')));
          if (w === 'answer-join') return json(res, 200, await wr.answerJoin(ROOT, id, String(b.join || ''), String(b.answer || '')));
          if (w === 'end-along') return json(res, 200, await wr.endAlong(ROOT, id, String(b.agent || ''), String(b.person || '')));
          // „Branch teilen“ — only from Einstellungen › Teilen, the person's click (docs/werkraum.md)
          if (w === 'share-branch') return json(res, 200, await wr.shareBranch(ROOT, { ws: b.ws ? String(b.ws) : '', dir: b.dir ? String(b.dir) : '', branch: b.branch ? String(b.branch) : '' }));
        }
        return json(res, 404, { ok: false, error: 'missing' });
      }
      // 1.60 Mitteilungen: my list on the server and what this workbench knows itself (lib/platform-work.js); in the
      // browser only the server's list (no project, no community there)
      if (url.pathname === '/api/platform/notifications' && req.method === 'GET') {
        return json(res, 200, await require('./platform-work').notifications(ROOT, { limit: url.searchParams.get('limit') || '', before: url.searchParams.get('before') || '', local: !browser }));
      }
      if (url.pathname === '/api/platform/notifications/read' && req.method === 'POST') {
        const b = await readBody(req).catch(() => ({}));
        return json(res, 200, await require('./platform-work').readNotifications(ROOT, b || {}, { local: !browser }));
      }
      // A8 Aufgaben, A3 Chat, A9 Calls (engine/lib/platform-work.js); "local" is this project
      if (url.pathname.startsWith('/api/platform/work/')) {
        const pw = require('./platform-work');
        const w = url.pathname.slice('/api/platform/work/'.length);
        const q = k => url.searchParams.get(k) || '';
        if (req.method === 'GET' && w === 'board') return json(res, 200, await pw.board(ROOT, q('id')));
        if (req.method === 'GET' && w === 'chat') return json(res, 200, await pw.chat(ROOT, q('id'), q('before'), q('channel')));
        // 1.14: channels, direct chats, my calls, the calendar
        if (req.method === 'GET' && w === 'channels') return json(res, 200, await pw.channels(ROOT, q('id')));
        if (req.method === 'GET' && w === 'direct') return json(res, 200, await pw.direct(ROOT));
        if (req.method === 'GET' && w === 'dchat') return json(res, 200, await pw.directChat(ROOT, q('dm'), q('before')));
        if (req.method === 'GET' && w === 'mycalls') return json(res, 200, await pw.myCalls(ROOT));
        if (req.method === 'GET' && w === 'meetings') return json(res, 200, await pw.meetings(ROOT, q('from'), q('to')));
        if (req.method === 'GET' && w === 'meeting') return json(res, 200, await pw.meeting(ROOT, q('id')));
        if (req.method === 'GET' && w === 'freebusy') return json(res, 200, await pw.freeBusy(ROOT, q('people'), q('from'), q('to')));
        if (req.method === 'GET' && w === 'calendar-link') return json(res, 200, await pw.calendarLink(ROOT, !!q('new')));
        if (req.method === 'GET' && w === 'calls') return json(res, 200, await pw.calls(ROOT, q('id')));
        if (req.method === 'GET' && w === 'unread') return json(res, 200, await pw.unread(ROOT));   // 1.16
        if (req.method === 'GET' && w === 'busy-calendar') return json(res, 200, await pw.busyCalendar(ROOT));   // H
        if (req.method === 'POST') {
          const b = (await readBody(req)) || {};
          if (w === 'op') return json(res, 200, await pw.op(ROOT, String(b.id || ''), b));
          if (w === 'op-again') return json(res, 200, await pw.opAgain(ROOT, String(b.id || ''), String(b.op || ''), b.how === 'discard' ? 'discard' : 'retry'));
          if (w === 'say') return json(res, 200, await pw.say(ROOT, String(b.id || ''), b.text, String(b.channel || ''), b.item ? String(b.item) : '', b.files));
          if (w === 'channel') return json(res, 200, await pw.createChannel(ROOT, String(b.id || ''), b.name, b.about));
          if (w === 'dopen') return json(res, 200, await pw.openDirect(ROOT, b.people));
          if (w === 'dsay') return json(res, 200, await pw.sayDirect(ROOT, String(b.dm || ''), b.text, b.item ? String(b.item) : '', b.files));
          // 1.37: Puzzles schicken; dazu freigeben
          if (w === 'send') return json(res, 200, await pw.sendItem(ROOT, b));
          // 1.41 (S3): Von GitHub — read, take into the brain, a reference; the references
          const gh = () => require('./github-source');
          if (w === 'github-read') return json(res, 200, await gh().read(ROOT, String(b.url || '')));
          if (w === 'github-take') return json(res, 200, await gh().take(ROOT, String(b.url || '')));
          if (w === 'github-refer') return json(res, 200, await gh().refer(ROOT, String(b.url || ''), { topic: String(b.topic || '') }));
          if (w === 'refs') return json(res, 200, await gh().refs(ROOT, { q: String(b.q || ''), topic: String(b.topic || '') }));
          if (w === 'ref-remove') return json(res, 200, await gh().removeRef(ROOT, String(b.id || '')));
          if (w === 'ref-decide') return json(res, 200, await gh().decideRef(ROOT, String(b.id || ''), b.accept === true));
          if (w === 'give') return json(res, 200, await pw.give(ROOT, String(b.id || ''), b.people));
          if (w === 'status') return json(res, 200, await pw.setStatus(ROOT, String(b.status || '')));
          if (w === 'meeting') return json(res, 200, await pw.saveMeeting(ROOT, b, String(b.id || '')));
          if (w === 'meeting-cancel') return json(res, 200, await pw.cancelMeeting(ROOT, String(b.id || '')));
          if (w === 'respond') return json(res, 200, await pw.respond(ROOT, String(b.id || ''), String(b.response || ''), String(b.occurrence || ''), String(b.message || '')));
          if (w === 'read') return json(res, 200, await pw.markRead(ROOT, { id: b.id, channel: b.channel, dm: b.dm, topic: b.topic, at: b.at }));
          if (w === 'occurrence') return json(res, 200, await pw.occurrence(ROOT, String(b.id || ''), String(b.occurrence || ''), { cancel: !!b.cancel, start: b.start, end: b.end }));
          if (w === 'call') return json(res, 200, await pw.call(ROOT, b));
          if (w === 'busy-calendar') return json(res, 200, await pw.setBusyCalendar(ROOT, b.url));   // H: empty url removes it
          if (w === 'meet-settings') return json(res, 200, await pw.saveMeetSettings(ROOT, b));      // H, I: admin
          if (w === 'after') return json(res, 200, await pw.after(ROOT, String(b.call || ''), { connection: b.connection ? String(b.connection) : '' }));
          if (w === 'keep') return json(res, 200, await pw.keep(ROOT, b));
          if (w === 'sync') return json(res, 200, await pw.sync(ROOT));
        }
        return json(res, 404, { ok: false, error: 'missing' });
      }
      // Reden (engine/lib/platform-talk.js): A reactions and votes, B notifications and the test mail, C a channel per topic
      if (url.pathname.startsWith('/api/platform/talk/')) {
        const pr = require('./platform-talk');
        const w = url.pathname.slice('/api/platform/talk/'.length);
        const q = k => url.searchParams.get(k) || '';
        if (req.method === 'GET' && w === 'votes') return json(res, 200, await pr.votes(ROOT, q('id')));
        if (req.method === 'GET' && w === 'problems') return json(res, 200, await pr.problems(ROOT));
        if (req.method === 'GET' && w === 'notifications') return json(res, 200, await pr.notifications(ROOT));
        if (req.method === 'GET' && w === 'topics') return json(res, 200, await pr.topicChannels(ROOT));
        if (req.method === 'GET' && w === 'topic') return json(res, 200, await pr.topicChannel(ROOT, q('topic')));
        if (req.method === 'GET' && w === 'tchat') return json(res, 200, await pr.topicChat(ROOT, q('topic'), q('before')));
        if (req.method === 'POST') {
          const b = (await readBody(req)) || {};
          if (w === 'react') return json(res, 200, await pr.react(ROOT, String(b.message || ''), String(b.emoji || '')));
          if (w === 'vote') return json(res, 200, b.vote ? await pr.vote(ROOT, String(b.id || ''), String(b.vote), b.text) : await pr.unvote(ROOT, String(b.id || '')));
          if (w === 'notifications') return json(res, 200, await pr.saveNotifications(ROOT, b));
          if (w === 'bell') return json(res, 200, await pr.bell(ROOT, String(b.conv || ''), !!b.on));
          if (w === 'test-mail') return json(res, 200, await pr.testMail(ROOT, b.to));
          if (w === 'follow') return json(res, 200, await pr.follow(ROOT, String(b.topic || ''), !!b.on));
          if (w === 'tsay') return json(res, 200, await pr.sayTopic(ROOT, String(b.topic || ''), b.text, b.item ? String(b.item) : '', b.files));
        }
        return json(res, 404, { ok: false, error: 'missing' });
      }
      // A1: the pictures and videos of an item this project shares — add (one file per call, base64), take out, order
      // and captions; each change is one commit (engine/lib/platform-media.js)
      if (req.method === 'POST' && url.pathname === '/api/platform/local-media') {
        let b;
        try { b = await readBigBody(req); } catch { return json(res, 413, { ok: false, error: 'too-large' }); }
        const pm = require('./platform-media');
        const kind = String(b.kind || ''), name = String(b.name || '');
        if (b.remove) return json(res, 200, pm.remove(ROOT, kind, name, String(b.remove)));
        if (Array.isArray(b.order)) return json(res, 200, pm.arrange(ROOT, kind, name, b.order));
        return json(res, 200, pm.add(ROOT, kind, name, Array.isArray(b.files) ? b.files : []));
      }
      if (req.method === 'POST' && url.pathname === '/api/platform/share') { let b; try { b = await readBigBody(req, 16e6); } catch { return json(res, 413, { results: [], error: 'too-large' }); } return json(res, 200, await require('./platform-share').submit(ROOT, b || {})); }
      // PUT and POST reach these (they were inside the GET branch before)
      // Thema D step 4 (A14): internal › Projekt › Dateien (lib/platform-files.js); opening goes through /api/assets/internal
      // internal › Projekt › Dateien: open or download a file of the project's store through the workbench (it has the
      // key). Here, not only in ui.js (/api/assets/internal), so it also works in the browser, where the platform's bridge
      // runs this module (Mert could not download the Trinity package there, 2026-11-24)
      if (req.method === 'GET' && url.pathname === '/api/platform/file') {
        const r = await require('./platform-files').fetchFile(ROOT, url.searchParams.get('url') || '', String(req.headers.range || ''));
        if (!r.body) return json(res, r.status === 404 ? 404 : 502, { error: r.status === 404 ? 'missing' : 'unreachable' });
        res.writeHead(r.status, { ...r.headers, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
        return res.end(r.body);
      }
      // T-8945 (1.45): files in the chat (lib/platform-files.js) — upload into the conversation's store (raw body),
      // the content through the workbench (it has the key), and „In die Dateiablage“ for a project channel's file
      if (url.pathname.startsWith('/api/platform/chat-file')) {
        const pf = require('./platform-files');
        const id = url.pathname.split('/')[4] || '';
        if (req.method === 'PUT' && !id) {
          const chunks = []; let n = 0;
          for await (const d of req) { n += d.length; if (n > 500 * 1024 * 1024) return json(res, 413, { ok: false, error: 'too-large' }); chunks.push(d); }
          return json(res, 200, await pf.chatUpload(ROOT, url.searchParams.get('conv') || '', url.searchParams.get('name') || '', String(req.headers['content-type'] || ''), Buffer.concat(chunks)));
        }
        if (req.method === 'GET' && id) {
          const r = await pf.chatFetch(ROOT, id, String(req.headers.range || ''));
          if (!r.body) return json(res, r.status === 404 ? 404 : 502, { error: r.status === 404 ? 'missing' : 'unreachable' });
          res.writeHead(r.status, { ...r.headers, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
          return res.end(r.body);
        }
        if (req.method === 'POST' && id && url.pathname.endsWith('/to-project')) return json(res, 200, await pf.chatToProject(ROOT, id));
        return json(res, 405, { ok: false, error: 'method' });
      }
      if (url.pathname.startsWith('/api/platform/project-files')) {
        const pf = require('./platform-files');
        if (req.method === 'GET') return json(res, 200, await pf.list(ROOT, url.searchParams.get('id') || '', { preview: url.searchParams.get('preview') === '1' }));
        const b = await readBody(req);
        if (url.pathname === '/api/platform/project-files/share') return json(res, 200, await pf.share(ROOT, b.id, b.file, b.share));
        if (url.pathname === '/api/platform/project-files/remove') return json(res, 200, await pf.remove(ROOT, b.id, b.file));
        return json(res, 405, { error: 'method' });
      }
      // the changing calls of the page „Runner“ and of a project's agents (1.51/1.52 A16) — before the GET block below,
      // where they stood from 2026-11-21 and were never reached (404): Code erzeugen, Abmelden, Anhalten, Antworten, Starten
      if (req.method === 'POST' && url.pathname.startsWith('/api/platform/runners/')) {
        const R = require('./platform-runners'), b = await readBody(req).catch(() => ({})) || {};
        if (url.pathname === '/api/platform/runners/code') return json(res, 200, await R.code(ROOT, b.group));
        if (url.pathname === '/api/platform/runners/remove') return json(res, 200, await R.remove(ROOT, b.id));
        if (url.pathname === '/api/platform/runners/stop') return json(res, 200, await R.stop(ROOT, b.run));
        if (url.pathname === '/api/platform/runners/answer') return json(res, 200, await R.answer(ROOT, b.run, b.ask, b.allow));
      }
      if (url.pathname === '/api/platform/agent-runs/start' && req.method === 'POST') { const b = await readBody(req).catch(() => ({})) || {}; return json(res, 200, await require('./platform-agent-runs').start(ROOT, b.id, b.agent)); }
      // 1.62 Ergebnisse von Agents: decide on one, „Als Aufgabe anlegen“ into the target project's repo (POSTs: before the GET block)
      if (url.pathname === '/api/platform/agent-runs/result' && req.method === 'POST') { const P = require('./platform-agent-runs'), b = await readBody(req).catch(() => ({})) || {}; return json(res, 200, await P.decide(ROOT, b.run, b.result, b.how)); }
      if (url.pathname === '/api/platform/agent-runs/result-task' && req.method === 'POST') { const P = require('./platform-agent-runs'), b = await readBody(req).catch(() => ({})) || {}; return json(res, 200, await P.resultTask(ROOT, b.run, b.result, { project: b.project, title: b.title, kind: b.kind })); }
      // F (A13): where trinity-internal reads the project's main repo from (lib/platform-repo.js); before the GET-only part,
      // because connecting, reading, removing and writing back are POSTs (inside it they answered 404 until 2026-11-26)
      if (url.pathname.startsWith('/api/platform/project-repo')) {
        const pr = require('./platform-repo');
        if (req.method === 'GET' && url.pathname === '/api/platform/project-repo/docs') return json(res, 200, await pr.docs(ROOT, url.searchParams.get('id') || ''));
        if (req.method === 'GET' && url.pathname === '/api/platform/project-repo/doc') return json(res, 200, await pr.doc(ROOT, url.searchParams.get('id') || '', url.searchParams.get('path') || ''));
        if (req.method === 'GET') return json(res, 200, await pr.get(ROOT, url.searchParams.get('id') || ''));
        const b = await readBody(req);
        if (url.pathname === '/api/platform/project-repo/read') return json(res, 200, await pr.read(ROOT, b.id));
        if (url.pathname === '/api/platform/project-repo/remove') return json(res, 200, await pr.remove(ROOT, b.id));
        if (url.pathname === '/api/platform/project-repo/commit') return json(res, 200, await pr.writeBack(ROOT, b.id, b));
        return json(res, 200, await pr.save(ROOT, b.id, b));
      }
      if (req.method === 'GET') {
        const opts = platformLib.reportOpts(ROOT);
        if (url.pathname === '/api/platform/projects') return json(res, 200, await platformLib.projects(ROOT, opts));
        // K3 Entdecken: the catalogue, one item with its versions, the topic tree
        if (url.pathname === '/api/platform/items') return json(res, 200, await platformLib.items(ROOT, Object.fromEntries(url.searchParams)));
        if (url.pathname === '/api/platform/item') return json(res, 200, await platformLib.item(ROOT, url.searchParams.get('id') || ''));   // { item } or { error }
        if (url.pathname === '/api/platform/topics') return json(res, 200, await platformLib.topics(ROOT));
        // Zugang und Freigabe of a project ("local" = this one)
        if (url.pathname === '/api/platform/access') return json(res, 200, await require('./platform-access').get(ROOT, url.searchParams.get('id') || ''));
        // Personen: everyone (with the profiles that are on) and who one is; one profile
        if (url.pathname === '/api/platform/people') return json(res, 200, await require('./platform-people').list(ROOT));
        if (url.pathname === '/api/platform/person') return json(res, 200, await require('./platform-people').person(ROOT, url.searchParams.get('id') || ''));
        if (url.pathname === '/api/platform/trades') return json(res, 200, await require('./platform-people').trades(ROOT));
        // Start: what waits for review, what concerns this project, the news; older news; what a submission changes
        if (url.pathname === '/api/platform/start') return json(res, 200, await require('./platform-start').start(ROOT));
        if (url.pathname === '/api/platform/first-steps') return json(res, 200, await require('./platform-start').firstSteps(ROOT));
        if (url.pathname === '/api/platform/news') return json(res, 200, await require('./platform-start').news(ROOT, url.searchParams.get('before') || ''));
        if (url.pathname === '/api/platform/submission/diff') return json(res, 200, await require('./platform-start').diff(ROOT, url.searchParams.get('id') || ''));
        // A1: a picture or video of a shared version (from the server, kept once by its hash; or the examples'), and
        // one of this project's own items before it is shared — whole or by Range
        if (url.pathname === '/api/platform/media') {
          const r = await platformLib.media(ROOT, url.searchParams.get('id') || '', url.searchParams.get('v') || '', url.searchParams.get('file') || '');
          return r.file ? sendFile(req, res, r.file) : json(res, r.error === 'missing' ? 404 : 502, { error: r.error });
        }
        // 1.28: the files of a shared version, to read them
        if (url.pathname === '/api/platform/files') return json(res, 200, await platformLib.itemFiles(ROOT, url.searchParams.get('id') || '', url.searchParams.get('v') || ''));
        if (url.pathname === '/api/platform/file') return json(res, 200, await platformLib.itemFile(ROOT, url.searchParams.get('id') || '', url.searchParams.get('v') || '', url.searchParams.get('path') || ''));
        // 1.34: where I am signed in
        if (url.pathname === '/api/platform/sessions') return json(res, 200, await platformLib.sessions(ROOT));
        // 1.33: a person's profile picture, by its hash
        if (url.pathname === '/api/platform/person-photo') {
          const r = await require('./platform-people').photo(ROOT, url.searchParams.get('id') || '', url.searchParams.get('h') || '');
          return r.file ? sendFile(req, res, r.file) : json(res, r.error === 'missing' ? 404 : 502, { error: r.error });
        }
        // Projekt › Übersicht: what the project set up in its workbench — areas, agents and their runs, puzzles (lib/platform-overview.js)
        if (req.method === 'GET' && url.pathname === '/api/platform/project-overview') return json(res, 200, await require('./platform-overview').summary(ROOT, url.searchParams.get('id') || 'local'));
        // T-DX9D: Projekt › Puzzles of another project, Brain and Memory from the repo copy (lib/platform-puzzles.js), reading only
        if (req.method === 'GET' && url.pathname === '/api/platform/project-puzzles') return json(res, 200, await require('./platform-puzzles').list(ROOT, url.searchParams.get('id') || '', url.searchParams.get('kind') || ''));
        if (req.method === 'GET' && url.pathname === '/api/platform/project-puzzle') return json(res, 200, await require('./platform-puzzles').item(ROOT, url.searchParams.get('id') || '', url.searchParams.get('kind') || '', url.searchParams.get('item') || ''));
        // T-DX9D 4c: Projekt › Seiten, the pages from the repo copy and from the internal (lib/platform-pages.js), reading only
        if (req.method === 'GET' && url.pathname === '/api/platform/project-pages') return json(res, 200, await require('./platform-pages').list(ROOT, url.searchParams.get('id') || ''));
        if (req.method === 'GET' && url.pathname === '/api/platform/project-page') return json(res, 200, await require('./platform-pages').page(ROOT, url.searchParams.get('id') || '', url.searchParams.get('key') || ''));
        // 1.48: the company at the top of the start: name, cover, numbers; and the cover's file
        if (url.pathname === '/api/platform/company') return json(res, 200, await platformLib.company(ROOT));
        // internal v2: the example posts an empty feed shows (made up, nothing on the server)
        if (url.pathname === '/api/platform/examples') return json(res, 200, platformLib.examples());
        // 1.50: Wissen je Projekt: this project's share box, the projects that share, one project's list, a file, a search
        if (url.pathname.startsWith('/api/platform/knowledge')) {
          const kn = require('./platform-knowledge'), sp = url.searchParams;
          if (url.pathname === '/api/platform/knowledge-state') return json(res, 200, await kn.state(ROOT));
          if (url.pathname === '/api/platform/knowledge') return json(res, 200, sp.get('id') ? await kn.list(ROOT, sp.get('id')) : await kn.all(ROOT));
          if (url.pathname === '/api/platform/knowledge/file') return json(res, 200, await kn.read(ROOT, sp.get('id') || '', sp.get('path') || ''));
          if (url.pathname === '/api/platform/knowledge/search') return json(res, 200, await kn.search(ROOT, { q: sp.get('q') || '', project: sp.get('project') || '', limit: sp.get('limit') || '' }));
        }
        // 1.51 A16: the page „Runner“ — groups, runners, the queue
        if (url.pathname === '/api/platform/runners' && req.method === 'GET') return json(res, 200, await require('./platform-runners').overview(ROOT));
        // 1.52 A16: agents and runs of a project, a run's page, its files (lib/platform-agent-runs.js)
        if (url.pathname.startsWith('/api/platform/agent-runs')) {
          const P = require('./platform-agent-runs'), sp = url.searchParams;
          if (url.pathname === '/api/platform/agent-runs' && req.method === 'GET') return json(res, 200, await P.project(ROOT, sp.get('id') || ''));
          if (url.pathname === '/api/platform/agent-runs/run' && req.method === 'GET') return json(res, 200, await P.run(ROOT, sp.get('run') || ''));
          if (url.pathname === '/api/platform/agent-runs/file' && req.method === 'GET') {
            const r = await P.file(ROOT, sp.get('run') || '', sp.get('name') || '');
            if (r.status !== 200) return json(res, r.status || 502, { ok: false, error: 'missing' });
            // never runs here: an image shows, anything else is a download; locked in like the server does it
            const name = String(sp.get('name') || '').replace(/^artifact\./, '').split('__').pop();
            const img = /\.(png|jpe?g|gif|webp)$/i.test(name);
            res.writeHead(200, { 'Content-Type': img ? 'image/' + name.split('.').pop().toLowerCase().replace('jpg', 'jpeg') : 'application/octet-stream', 'Content-Length': r.buf.length,
              'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", ...(img ? {} : { 'Content-Disposition': 'attachment; filename="' + name.replace(/[^A-Za-z0-9._-]/g, '_') + '"' }) });
            return res.end(r.buf);
          }
        }
        // 1.49: the company design as kept here after a look at the server ({ design, admin, connected })
        if (url.pathname === '/api/platform/company-design') return json(res, 200, await require('./platform-design').info(ROOT));
        // 1.66: the company mascot as kept here after a look at the server ({ mascot, admin, connected }), and its pictures
        if (url.pathname === '/api/platform/company-mascot') return json(res, 200, await require('./platform-mascot').info(ROOT));
        if (url.pathname.startsWith('/api/platform/company-mascot/file/')) {
          const pic = require('./platform-mascot').picture(ROOT, url.pathname.slice('/api/platform/company-mascot/file/'.length));
          return pic ? sendFile(req, res, pic.file, !!url.searchParams.get('h'), pic.mime) : json(res, 404, { error: 'missing' });
        }
        if (url.pathname === '/api/platform/company-cover') {
          const r = await platformLib.companyCover(ROOT);
          return r.file ? sendFile(req, res, r.file) : json(res, r.error === 'missing' ? 404 : 502, { error: r.error });
        }
        // 1.29: a project's overview picture
        if (url.pathname === '/api/platform/project-cover') {
          const r = await platformLib.projectCover(ROOT, url.searchParams.get('id') || '');
          return r.file ? sendFile(req, res, r.file) : json(res, r.error === 'missing' ? 404 : 502, { error: r.error });
        }
        if (url.pathname === '/api/platform/icon') {
          const r = await platformLib.icon(ROOT, url.searchParams.get('id') || '');
          return r.file ? sendFile(req, res, r.file) : json(res, r.error === 'missing' ? 404 : 502, { error: r.error });
        }
        if (url.pathname === '/api/platform/local-media') {
          const abs = require('./platform-media').file(ROOT, url.searchParams.get('kind') || '', url.searchParams.get('name') || '', url.searchParams.get('file') || '');
          return abs ? sendFile(req, res, abs) : json(res, 404, { error: 'missing' });
        }
        // K2 Teilen: what this project can share, with its state on the platform
        if (url.pathname === '/api/platform/take') return json(res, 200, await require('./platform-take').plan(ROOT, url.searchParams.get('id') || ''));
        if (url.pathname === '/api/platform/taken') return json(res, 200, { taken: require('./platform-take').taken(ROOT) });
        // G: an update file by file (neu, geändert, Konflikt, entfällt); what this project took, for the Brain cards
        if (url.pathname === '/api/platform/take/files') return json(res, 200, await require('./platform-take-files').files(ROOT, url.searchParams.get('id') || ''));
        if (url.pathname === '/api/platform/updates') return json(res, 200, await require('./platform-take-files').updates(ROOT));
        if (url.pathname === '/api/platform/shareable') return json(res, 200, await require('./platform-share').shareable(ROOT));
        if (url.pathname === '/api/platform/project') {
          const p = await platformLib.project(ROOT, url.searchParams.get('id') || '', opts);
          return json(res, p ? 200 : 404, p ? { ok: true, project: p } : { ok: false, error: 'missing' });
        }
      }
  })();
  return res.headersSent || res.writableEnded;
}

module.exports = { handle, workbenchOnly };
