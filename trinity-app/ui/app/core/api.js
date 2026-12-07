// The local server (engine/ui.js). Everything the page knows about the project comes
// from here; secrets go in and never come back out.
import { play } from './sounds.js';
import { localBlocks } from './stdnames.js';

// A · Git sichtbar: a person's own commit message for the next saving call (ChangePanel sets it, it goes once as a header)
export const commitNote = { text: '' };
async function json(url, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (body !== undefined && commitNote.text) { headers['x-trinity-message'] = encodeURIComponent(commitNote.text); commitNote.text = ''; }
  const res = await fetch(url, body === undefined ? {} : {
    method: 'POST', headers, body: JSON.stringify(body),
  });
  if (!res.ok && res.status !== 400) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

export const api = {
  dbNew: (parent, title, where) => json('/api/db/new', { parent, title, where }),
  db: id => json('/api/db?id=' + encodeURIComponent(id)),
  dbSchema: (id, fields, views) => json('/api/db/schema', { id, fields, views }),
  dbEntry: (id, eid) => json('/api/db/entry?id=' + encodeURIComponent(id) + '&eid=' + encodeURIComponent(eid)),
  dbAdd: (id, title, fields, body) => json('/api/db/add', { id, title, fields, body }),
  dbUpdate: (id, eid, title, fields, body) => json('/api/db/update', { id, eid, title, fields, body }),
  dbRemove: (id, eid) => json('/api/db/remove', { id, eid }),
  dbConvert: id => json('/api/db/convert', { id }),
  seitenTree: () => json('/api/pages'),
  seite: id => json('/api/pages/page?id=' + encodeURIComponent(id)),
  seiteNew: (parent, title, where) => json('/api/pages/new', { parent, title, where }),
  seiteView: (id, editing) => json('/api/pages/view', { id, editing }),
  seiteSave: (id, title, body, version) => json('/api/pages/save', { id, title, body, version }),
  seiteRemove: id => json('/api/pages/remove', { id }),
  seiteMove: (id, to) => json('/api/pages/move', { id, to }),
  seiteOrder: (id, order) => json('/api/pages/order', { id, order }),
  seiteReorder: ids => json('/api/pages/reorder', { ids }),
  storageList: () => json('/api/storage'),
  storagePlan: (kind, where) => json('/api/storage/plan', { kind, where }),
  storageSet: (kind, where, move = false) => json('/api/storage', { kind, where, move }),
  // D step 1: keep something from the Eingang of Memory › Assets (engine/lib/assets.js keepInbox)
  assetKeep: x => json('/api/assets/keep', x),
  // D step 3: what waits for the upload into the internal, now
  assetsUploadNow: () => json('/api/assets/upload-now', {}),
  // A · Git sichtbar (engine/lib/git-view.js)
  git: () => json('/api/git'),
  gitCommit: (ids, message) => json('/api/git/commit', { ids, message }),
  gitPush: () => json('/api/git/push', {}),
  gitAuto: (kind, on) => json('/api/git/auto', { kind, on }),
  // a form built from the same description the AI gets (engine/lib/puzzles.js), and what saving would change
  puzzleExplain: puzzle => json('/api/puzzles/explain?puzzle=' + encodeURIComponent(puzzle)),
  puzzleCheck: (puzzle, id, input) => json('/api/puzzles/check', { puzzle, id: id || '', input }),
  state: lang => json('/api/state' + (lang ? '?lang=' + encodeURIComponent(lang) : '')),
  catalogue: (opts = {}) => json('/api/catalogue', opts),
  token: value => json('/api/token', { name: 'AZURE_DEVOPS_TOKEN', value }),
  envFields: () => json('/api/env'),
  envWrite: values => json('/api/env', { values }),
  sharing: () => json('/api/sharing'),
  sharingSave: body => json('/api/sharing', body),
  history: () => json('/api/history'),
  verlauf: () => json('/api/log'),
  verlaufActive: () => json('/api/log/active'),
  verlaufOne: id => json('/api/log/one?id=' + encodeURIComponent(id)),
  verlaufConfig: () => json('/api/log/config'),
  agentRoles: () => json('/api/agent-roles'),
  agentRoleSave: (role, was) => json('/api/agent-roles', { role, was }),
  agentRoleRemove: id => json('/api/agent-roles/remove', { id }),
  agentSettings: settings => json('/api/agent-roles/settings', { settings }),
  nutzung: (days = 30) => json('/api/usage?days=' + days),
  nutzungFull: (days = 30, fresh = false) => json('/api/usage?full=1&days=' + days + (fresh ? '&fresh=1' : '')),
  languages: () => json('/api/languages'),
  // light: without the folders' git state and the LFS check (Memory › Assets asks assetsGit for those)
  assets: light => json('/api/assets' + (light ? '?light=1' : '')),
  assetsGit: () => json('/api/assets/git'),
  assetUpload: body => json('/api/assets/upload', body),
  // T-C3RC: the AIs as entries (Brain › Agents › PFC)
  aiSystems: () => json('/api/ai-systems'),
  aiSystemSave: (id, entry, commit = true) => json('/api/ai-systems/save', { id, entry, commit }),
  aiSystemRemove: id => json('/api/ai-systems/remove', { id }),
  aiSync: () => json('/api/ai-sync'),
  aiSyncOne: id => json('/api/ai-sync/one?id=' + encodeURIComponent(id)),
  aiSyncRun: () => json('/api/ai-sync/run', {}),
  aiSyncDecide: (id, choice) => json('/api/ai-sync/decide', { id, choice }),
  aiSyncMerge: (id, more = {}) => json('/api/ai-sync/merge', { id, ...more }),
  // T-JW39: the page „Abgleich“
  aiCompare: again => json('/api/ai-sync/page' + (again ? '?new=1' : '')),
  aiCompareCount: () => json('/api/ai-sync/count'),
  aiCompareWhole: id => json('/api/ai-sync/whole?id=' + encodeURIComponent(id)),
  aiCompareApply: choices => json('/api/ai-sync/apply', { choices }),
  aiSystemSetup: (id, set) => json('/api/ai-systems/setup', { id, ...set }),
  aiSyncSettings: settings => json('/api/ai-sync/settings', { settings }),
  assetsConfig: body => json('/api/assets/config', body),
  assetVersions: p => json('/api/assets/versions?path=' + encodeURIComponent(p)),
  // a page in its closed frame (engine/ui.js pageHead); v = a commit for an older version
  assetPageUrl: (p, v) => '/api/assets/page/' + String(p).split('/').map(encodeURIComponent).join('/') + (v ? '?v=' + encodeURIComponent(v) : ''),
  // a sibling repo's page (engine/lib/siblings.js), by its path from that repo's start folder; read only
  assetSiblingPageUrl: (name, p, v) => '/api/assets/sibling/' + encodeURIComponent(name) + '/page/' + String(p).split('/').map(encodeURIComponent).join('/') + (v ? '?v=' + encodeURIComponent(v) : ''),
  assetSibling: body => json('/api/assets/sibling', body),
  assetLink: body => json('/api/assets/link', body),
  assetDescribe: body => json('/api/assets/describe', body),
  assetTags: body => json('/api/assets/tags', body),
  projects: () => json('/api/projects'),
  projectStart: name => json('/api/projects/start', { name }),
  projectStop: name => json('/api/projects/stop', { name }),
  projectPin: (name, on) => json('/api/projects/pin', { name, on }),
  projectOrder: names => json('/api/projects/order', { names }),
  projectAdd: dir => json('/api/projects/add', { dir }),
  assetMove: body => json('/api/assets/move', body),
  assetContainer: body => json('/api/assets/container', body),
  assetGit: body => json('/api/assets/git', body),
  assetUntrack: body => json('/api/assets/untrack', body),
  languagesSet: body => json('/api/languages', body),
  languagesScan: () => json('/api/languages/scan'),
  languagesScanTask: () => json('/api/languages/scan', {}),
  weights: () => json('/api/weights'),
  weightSet: (key, weight) => json('/api/weights', { key, weight }),
  mcp: () => json('/api/mcp'),
  mcpOne: id => json('/api/mcp/one?id=' + encodeURIComponent(id)),
  mcpSave: (server, was, commit = true) => json('/api/mcp', { server, was, commit }),
  mcpRemove: id => json('/api/mcp/remove', { id }),
  mcpOn: (id, on) => json('/api/mcp/on', { id, on }),
  mcpTools: (id, allow, commit = true) => json('/api/mcp/tools', { id, allow, commit }),
  mcpAdopt: name => json('/api/mcp/adopt', { name }),
  mcpRef: path => json('/api/mcp/ref', { path }),
  mcpRefRemove: id => json('/api/mcp/ref/remove', { id }),
  mcpDir: dir => json('/api/mcp/dir', { dir }),
  mcpTarget: (id, to) => json('/api/mcp/target', { id, ...to }),
  mcpPreview: (server, was) => json('/api/mcp/preview', { server, was }),
  mcpParse: raw => json('/api/mcp/parse', { raw }),
  mcpTest: id => json('/api/mcp/test', { id }),
  mcpCall: (id, tool, args) => json('/api/mcp/call', { id, tool, args }),
  mcpKey: (name, value) => json('/api/mcp/key', { name, value }),
  // Werkzeuge beside the chat (engine/lib/tools-http.js): starting, typing and writing carry the server run's key
  tools: () => json('/api/tools'),
  toolSave: (tool, scope, was) => json('/api/tools', { tool, scope, was }),
  toolRemove: (id, scope) => json('/api/tools/remove', { id, scope }),
  toolsFile: file => json('/api/tools/file', { file }),
  toolsDev: on => json('/api/tools/dev', { on }),
  // Einstellungen › Start (engine/lib/autostart.js): start the workbench when its folder is opened
  start: () => json('/api/start'),
  startSet: change => json('/api/start', change),
  startWaechter: on => json('/api/start/watcher', { on }),
  startAsked: () => json('/api/start/asked', {}),
  toolsUnhide: () => json('/api/tools/unhide', {}),
  async toolPost(path, body, key) {
    const res = await fetch('/api/tools/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-trinity-key': key }, body: JSON.stringify(body) });
    if (!res.ok && res.status !== 400) throw new Error('/api/tools/' + path + ': ' + res.status);
    return res.json();
  },
  async toolGet(path, params, key) {
    const res = await fetch('/api/tools/' + path + '?' + new URLSearchParams(params), { headers: { 'x-trinity-key': key } });
    if (!res.ok && res.status !== 400) throw new Error('/api/tools/' + path + ': ' + res.status);
    return res.json();
  },
  toolStreamUrl: (id, key) => '/api/tools/pty/stream?' + new URLSearchParams({ id, key }),
  toolWsUrl: (id, key) => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/tools/pty/ws?' + new URLSearchParams({ id, key }),
  ai: () => json('/api/ai'),
  aiSave: (connection, was, commit = true) => json('/api/ai', { connection, was, commit }),
  aiRemove: id => json('/api/ai/remove', { id }),
  aiOrder: ids => json('/api/ai/order', { ids }),
  aiFile: file => json('/api/ai/file', { file }),
  aiCheck: id => json('/api/ai/check', { id }),
  aiLogin: id => json('/api/ai/login', { id }),
  aiLoginCode: (id, code) => json('/api/ai/login-code', { id, code }),
  aiKey: (name, value) => json('/api/ai/key', { name, value }),
  draw: () => json('/api/draw'),
  // what is on the drawing board, for Trinity (trinity_board read)
  boardState: body => json('/api/board/state', body),
  // a question at the drawing board, with a picture of it (engine/lib/board-ops.js): { ok, say, shapes } or { ok: false, error }
  boardAsk: body => json('/api/board/ask', body),
  /** Erklären: her steps as they come ({ type: 'step', say, shapes }, then done or error), one JSON object per line. */
  async boardExplain(body, onEvent, signal) {
    const res = await fetch('/api/board/explain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`/api/board/explain: ${res.status}`);
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line) onEvent(JSON.parse(line));
      }
    }
    if (buf.trim()) onEvent(JSON.parse(buf));
  },
  drawSave: settings => json('/api/draw', { settings }),
  face: () => json('/api/face'),
  faceSave: settings => json('/api/face', { settings }),
  aiAttach: body => json('/api/ai/attach', body),
  /** A stored JSON file of the project (e.g. a sketch's shapes beside its PNG). */
  assetJson: file => json('/api/assets/file?path=' + encodeURIComponent(file)),
  voice: () => json('/api/voice'),
  voiceSave: settings => json('/api/voice', { settings }),
  voiceHear: body => json('/api/voice/hear', body),
  voiceRealtime: body => json('/api/voice/realtime', body),
  /** The realtime voice's reading tools (engine/lib/voice-tools.js): { result } or { error }. */
  voiceTool: (name, args) => json('/api/voice/tool', { name, args }),
  /** Text → an audio Blob (mp3), or { ok: false, error } when the provider said no. */
  voiceSpeak: async (body, signal) => {
    const res = await fetch('/api/voice/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) { try { return await res.json(); } catch { return { ok: false, error: 'http', detail: String(res.status) }; } }
    return { ok: true, blob: await res.blob() };
  },
  // ElevenLabs (engine/lib/voice-eleven.js): the key only goes in, the voices and their free samples come out
  voiceElKey: value => json('/api/voice/eleven/key', { value }),
  voiceElVoices: () => json('/api/voice/eleven/voices', {}),
  /** A voice's sample as an audio Blob, or { ok: false, error }. */
  voiceElPreview: async (id, signal) => {
    const res = await fetch('/api/voice/eleven/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }), signal });
    if (!res.ok) { try { return await res.json(); } catch { return { ok: false, error: 'http', detail: String(res.status) }; } }
    return { ok: true, blob: await res.blob() };
  },
  /** Trinity erwacht: „Welcome to Trinity“ in the voice the person chose, as a Blob; null = the shipped file. */
  voiceWelcome: async signal => {
    const res = await fetch('/api/voice/welcome', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal });
    return res.ok && /^audio\//.test(res.headers.get('content-type') || '') ? res.blob() : null;
  },
  aiChats: () => json('/api/ai/chats'),
  aiChatOne: id => json('/api/ai/chats/one?id=' + encodeURIComponent(id)),
  aiChatSave: chat => json('/api/ai/chats', { chat }),
  aiChatRemove: id => json('/api/ai/chats/remove', { id }),
  /** „Erlauben / Ablehnen“: the person's answer to a question in the chat (id from the ask event, option one of its options). */
  aiAnswer: (id, option) => json('/api/ai/answer', { id, option }),
  /** One answer as events (text, think, step, ask, asked, done, error), one JSON object per line. */
  async aiChat(body, onEvent, signal) {
    const res = await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`/api/ai/chat: ${res.status}`);
    play('gesendet');   // the order went out (core/sounds.js), from every chat of the workbench
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line) onEvent(JSON.parse(line));
      }
    }
  },
  verlaufConfigSet: body => json('/api/log/config', body),
  modules: () => json('/api/modules'),
  moduleOne: (id, all = false) => json('/api/modules/one?id=' + encodeURIComponent(id) + (all ? '&all=1' : '')),
  moduleParse: raw => json('/api/modules/parse', { raw }),
  moduleRender: (id, data) => json('/api/modules/render', { id, data }),
  moduleNew: (name, description, parent, template, commit = true) => json('/api/modules/new', { name, description, parent, template, commit }),
  moduleSave: (id, raw, commit = true) => json('/api/modules/save', { id, raw, commit }),
  moduleFindings: (id = '') => json('/api/modules/findings' + (id ? '?id=' + encodeURIComponent(id) : '')),
  moduleLinksFix: (ids = null, commit = true) => json('/api/modules/links/fix', { ids, commit }),
  moduleMove: (id, to, commit = true) => json('/api/modules/move', { id, to, commit }),
  moduleDraft: () => json('/api/modules/draft'),
  moduleDraftApply: (ids = null, commit = true) => json('/api/modules/draft', { ids, commit }),
  moduleTemplates: () => json('/api/module-templates'),
  moduleTemplateSave: (template, was, commit = true) => json('/api/module-templates', { template, was, commit }),
  moduleTemplateDir: (dir, move = true) => json('/api/module-templates/dir', { dir, move }),
  moduleTemplatePlan: dir => json('/api/module-templates/plan', { dir }),
  docTemplates: () => json('/api/doc-templates'),
  docTemplateSave: (template, was, commit = true) => json('/api/doc-templates', { template, was, commit }),
  docTemplateDir: (dir, move = true) => json('/api/doc-templates/dir', { dir, move }),
  docTemplatePlan: dir => json('/api/doc-templates/plan', { dir }),
  agentFiles: () => json('/api/agent-files'),
  agentFileView: p => json('/api/agent-files/view?path=' + encodeURIComponent(p)),
  agentFilesSync: () => json('/api/agent-files/sync', {}),
  agentFileSaveOwn: (path, own, commit = true) => json('/api/agent-files/own', { path, own, commit }),
  agentFilesSettings: () => json('/api/agent-files/settings'),
  agentFilesSave: (settings, commit = true) => json('/api/agent-files/settings', { settings, commit }),
  agentFilesImport: id => json('/api/agent-files/import', { id }),
  zeiger: () => json('/api/pointers'),
  zeigerSync: () => json('/api/pointers/sync', {}),
  rules: () => json('/api/rules'),
  ruleSet: id => json('/api/rules/one?id=' + encodeURIComponent(id)),
  rulesSave: (rules, was, commit = true) => json('/api/rules', { rules, was, commit }),
  rulesRemove: id => json('/api/rules/remove', { id }),
  ruleApprove: (id, yes) => json('/api/rules/approve', { id, yes }),
  ruleDecide: (id, n, yes, all = false) => json('/api/rules/decide', { id, n, yes, all }),
  ruleTemplates: () => json('/api/rules/templates'),
  ruleTemplateSave: (template, was, commit = true) => json('/api/rules/templates', { template, was, commit }),
  ruleTemplateRemove: id => json('/api/rules/templates/remove', { id }),
  rulesDir: dir => json('/api/rules/dir', { dir }),
  conventions: () => json('/api/conventions'),
  conventionOne: (id, all = false) => json('/api/conventions/one?id=' + encodeURIComponent(id) + (all ? '&all=1' : '')),
  conventionTemplates: () => json('/api/conventions/templates'),
  conventionTemplateSave: (template, was, commit = true) => json('/api/conventions/templates', { template, was, commit }),
  conventionTemplateRemove: id => json('/api/conventions/templates/remove', { id }),
  conventionDir: dir => json('/api/conventions/dir', { dir }),
  conventionSave: (convention, was, commit = true) => json('/api/conventions', { convention, was, commit }),
  conventionRemove: id => json('/api/conventions/remove', { id }),
  // Thema B · Brain › Bereiche (engine/lib/areas.js)
  areasStart: () => json('/api/areas/start', {}),
  areasList: () => json('/api/areas'),
  areaOne: id => json('/api/areas/one?id=' + encodeURIComponent(id)),
  areaPuzzles: () => json('/api/areas/puzzles'),
  areaSave: (id, input) => json('/api/areas/save', { id, input }),
  // Checklists (engine lib/checklists.js; Aufgaben › Checklists)
  checklists: () => json('/api/checklists'),
  checklistOne: id => json('/api/checklists/one?id=' + encodeURIComponent(id)),
  checklistAct: (id, input) => json('/api/checklists/act', { id, input }),
  areaRemove: id => json('/api/areas/remove', { id }),
  areaSwitch: (kind, id, on) => json('/api/areas/on', { kind, id, on }),
  areaBoard: (id, board) => json('/api/areas/board', { id, board }),
  areaMediaSet: body => json('/api/areas/media', body),   // { id, what, mime, data } or { id, what, remove: true }
  areaMediaUrl: (id, what, v) => '/api/areas/media?' + new URLSearchParams({ id, what, v: String(v || 0) }),
  areaArrange: id => json('/api/areas/arrange', { id }),
  blueprintOne: id => json('/api/blueprints/one?id=' + encodeURIComponent(id)),
  hooks: () => json('/api/hooks'),
  hookOne: id => json('/api/hooks/one?id=' + encodeURIComponent(id)),
  hookSave: (hook, was, scripts = [], commit = true) => json('/api/hooks', { hook, was, scripts, commit }),
  hookRemove: id => json('/api/hooks/remove', { id }),
  hookPreview: (hook, was) => json('/api/hooks/preview', { hook, was }),
  hookParse: raw => json('/api/hooks/parse', { raw }),
  hookRef: path => json('/api/hooks/ref', { path }),
  hookScriptSave: (script, was, commit = true) => json('/api/hooks/script', { script, was, commit }),
  hookScriptRemove: name => json('/api/hooks/script/remove', { name }),
  hookRefRemove: id => json('/api/hooks/ref/remove', { id }),
  hookOn: (id, on) => json('/api/hooks/on', { id, on }),
  hookSourceSave: (source, was, commit = true) => json('/api/hooks/source', { source, was, commit }),
  hookSourceRemove: id => json('/api/hooks/source/remove', { id }),
  hookSourceOn: (id, on) => json('/api/hooks/source/on', { id, on }),
  hookSourcePath: (id, to) => json('/api/hooks/source/path', { id, ...to }),
  rulesPreview: rules => json('/api/rules/preview', { rules }),
  rulesParse: (id, text, base = null) => json('/api/rules/parse', { id, text, base }),
  documentation: () => json('/api/documentation'),
  documentationOptions: () => json('/api/documentation/options'),
  documentationUsedBy: ref => json('/api/documentation/usedby?ref=' + encodeURIComponent(ref)),
  documentationType: id => json('/api/documentation/type?id=' + encodeURIComponent(id)),
  documentationDoc: (type, id) => json('/api/documentation/doc?type=' + encodeURIComponent(type) + '&id=' + encodeURIComponent(id)),
  documentationSearch: q => json('/api/documentation/search?q=' + encodeURIComponent(q)),
  documentationCreate: body => json('/api/documentation/type', body),
  documentationFolder: (type, parent, name) => json('/api/documentation/folder', { type, parent, name }),
  documentationDocNew: (type, folder, body) => json('/api/documentation/doc', { type, folder, ...body }),
  documentationMove: (type, from, to) => json('/api/documentation/move', { type, from, to }),
  documentationSave: (id, body) => json('/api/documentation/save', { ...body, id }),   // body.type: the Doku-Typ's settings
  documentationPreset: (type, name) => json('/api/documentation/preset', { type, name }),
  documentationParse: raw => json('/api/documentation/parse', { raw }),
  documentationRender: data => json('/api/documentation/render', { data }),
  documentationRoot: root => json('/api/documentation/root', { root }),
  documentationExtra: extra => json('/api/documentation/extra', { extra }),
  platformProjects: () => json('/api/platform/projects'),
  platformProject: id => json('/api/platform/project?id=' + encodeURIComponent(id)),
  platformCoverSet: body => json('/api/platform/project-cover', body),   // { mime, data } or { remove: true }
  // Projekt › Übersicht: areas, agents and their runs, puzzles of a project ('local' or its id; engine/lib/platform-overview.js)
  platformOverview: id => json('/api/platform/project-overview?id=' + encodeURIComponent(id)),
  // Projekt › Übersicht › Bearbeiten: name, sentence and „Worum es geht“ of this project (engine/lib/project-docs.js setHead)
  projectHeadSave: body => json('/api/project-docs/head', body),
  // 1.48: the company at the top of the start (name, cover, numbers) and its cover (admin: { mime, data } or { remove: true })
  platformCompany: () => json('/api/platform/company'),
  platformCompanyCoverSet: body => json('/api/platform/company-cover', body),
  // 1.49: the company design ({ design, admin, connected }); set { from } | { template, name } | { def, name } | { remove: true }
  platformCompanyDesign: () => json('/api/platform/company-design'),
  platformCompanyDesignSet: body => json('/api/platform/company-design', body),
  // 1.66: the company mascot as kept here (the engine looks at the server first), set ({ name, files }) or removed ({ remove: true })
  platformCompanyMascot: () => json('/api/platform/company-mascot'),
  platformCompanyMascotSet: body => json('/api/platform/company-mascot', body),
  // drawing it with Trinity: the connections that make pictures, one picture per call (engine/lib/mascot-draw.js)
  mascotDrawers: () => json('/api/mascot/drawers'),
  // updates of Trinity itself (engine/lib/self-update.js): the newest version, taking it, starting again
  updates: force => json('/api/updates' + (force ? '?force=1' : '')),
  updatesRun: () => json('/api/updates/run', {}),
  updatesRestart: () => json('/api/updates/restart', {}),
  mascotDraw: body => json('/api/mascot/draw', body),
  // 1.50: Wissen je Projekt (engine/lib/platform-knowledge.js)
  platformKnowledgeState: () => json('/api/platform/knowledge-state'),
  platformKnowledgeShare: body => json('/api/platform/knowledge-share', body),   // { types } | {} (refresh) | { remove: true }
  platformKnowledge: id => json('/api/platform/knowledge' + (id ? '?id=' + encodeURIComponent(id) : '')),
  platformKnowledgeFile: (id, p) => json('/api/platform/knowledge/file?id=' + encodeURIComponent(id) + '&path=' + encodeURIComponent(p)),
  platformKnowledgeSearch: (q, project) => json('/api/platform/knowledge/search?q=' + encodeURIComponent(q) + (project ? '&project=' + encodeURIComponent(project) : '')),
  platformExamples: () => json('/api/platform/examples'),   // internal v2: example posts for an empty feed
  // F (A13): where trinity-internal reads the project's main repo from
  platformRepo: id => json('/api/platform/project-repo?id=' + encodeURIComponent(id)),
  platformRepoSave: body => json('/api/platform/project-repo', body),
  platformRepoRead: id => json('/api/platform/project-repo/read', { id }),
  platformRepoRemove: id => json('/api/platform/project-repo/remove', { id }),
  platformRepoCommit: (id, message) => json('/api/platform/project-repo/commit', { id, message }),
  platformRepoDocs: id => json('/api/platform/project-repo/docs?id=' + encodeURIComponent(id)),
  platformPages: id => json('/api/platform/project-pages?id=' + encodeURIComponent(id)),
  platformPuzzles: (id, kind) => json('/api/platform/project-puzzles?id=' + encodeURIComponent(id) + '&kind=' + encodeURIComponent(kind)),
  platformPuzzle: (id, kind, item) => json('/api/platform/project-puzzle?id=' + encodeURIComponent(id) + '&kind=' + encodeURIComponent(kind) + '&item=' + encodeURIComponent(item)),
  platformPage: (id, key) => json('/api/platform/project-page?id=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key)),
  // Thema D step 4: internal › Projekt › Dateien
  platformProjectFiles: (id, preview) => json('/api/platform/project-files?id=' + encodeURIComponent(id) + (preview ? '&preview=1' : '')),
  platformFileShare: (id, file, share) => json('/api/platform/project-files/share', { id, file, share }),
  platformFileRemove: (id, file) => json('/api/platform/project-files/remove', { id, file }),
  platformRepoDoc: (id, path) => json('/api/platform/project-repo/doc?id=' + encodeURIComponent(id) + '&path=' + encodeURIComponent(path)),
  // K3 Entdecken: q, kind, topic, sort (taken | new); an item is kind/name
  platformItems: (query = {}) => json('/api/platform/items?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v))),
  platformItem: id => json('/api/platform/item?id=' + encodeURIComponent(id)),
  platformFiles: (id, v) => json('/api/platform/files?' + new URLSearchParams({ id, v: String(v) })),
  platformFile: (id, v, path) => json('/api/platform/file?' + new URLSearchParams({ id, v: String(v), path })),
  platformTopics: () => json('/api/platform/topics'),
  platformShareable: () => json('/api/platform/shareable'),
  platformShare: body => json('/api/platform/share', body),
  platformShareCheck: items => json('/api/platform/share-check', { items }),
  platformLocalMedia: body => json('/api/platform/local-media', body),
  puzzleIcons: () => json('/api/puzzle-icons'),
  puzzleIconTarget: (kind, id) => json('/api/puzzle-icon/target?' + new URLSearchParams({ kind, id })),
  puzzleIconSet: body => json('/api/puzzle-icon', body),
  puzzleIconFolder: kind => json('/api/puzzle-icon/folder?' + new URLSearchParams({ kind })),
  puzzleIconFolderSet: body => json('/api/puzzle-icon/folder', body),
  puzzleIconPush: body => json('/api/puzzle-icon/push', body),
  platformStart: () => json('/api/platform/start'),
  platformFirstSteps: () => json('/api/platform/first-steps'),
  platformPeople: () => json('/api/platform/people'),
  platformAccess: id => json('/api/platform/access?id=' + encodeURIComponent(id)),
  // 1.36: what Trinity may do in trinity-internal: the company's rule, a project's, what applies to me
  trinityRules: () => json('/api/platform/trinity-rules'),
  trinityRulesSave: body => json('/api/platform/trinity-rules', body),
  projectTrinity: id => json('/api/platform/project-trinity?id=' + encodeURIComponent(id)),
  projectTrinitySave: (id, body) => json('/api/platform/project-trinity?id=' + encodeURIComponent(id), body),
  // 1.38: my chats with Trinity on the server (scope me | <project> | local)
  trinityChats: (scope = '') => json('/api/platform/trinity-chats' + (scope ? '?scope=' + encodeURIComponent(scope) : '')),
  trinityChat: id => json('/api/platform/trinity-chats?id=' + encodeURIComponent(id)),
  trinityChatSave: chat => json('/api/platform/trinity-chats', { chat }),
  trinityChatRemove: id => json('/api/platform/trinity-chats/remove', { id }),
  // 1.39: run it on the server: a question (text, a new chat with scope) or yes/no to a waiting tool (answer: { id, allow })
  trinityChatRun: (id, body) => json('/api/platform/trinity-chats/run', { id, ...body }),
  trinityChatPost: (id, message, channel) => json('/api/platform/trinity-chats/post', { id, message, ...(channel ? { channel } : {}) }),
  myTrinity: (project = '') => json('/api/platform/my-trinity' + (project ? '?project=' + encodeURIComponent(project) : '')),
  platformAccessChange: body => json('/api/platform/access', body),
  platformPerson: id => json('/api/platform/person?id=' + encodeURIComponent(id)),
  platformSaveProfile: body => json('/api/platform/profile', body),
  // 1.33: one's profile picture ({ mime, data } drawn small here, or { remove: true })
  platformProfilePhoto: body => json('/api/platform/profile-photo', body),
  platformTrades: () => json('/api/platform/trades'),
  platformSetTrade: (id, members) => json('/api/platform/trade', { id, members }),
  platformNews: before => json('/api/platform/news?' + new URLSearchParams(before ? { before } : {})),
  platformDiff: id => json('/api/platform/submission/diff?id=' + encodeURIComponent(id)),
  platformDecide: (id, accept, note) => json('/api/platform/decide', { id, accept, note }),
  // 1.57: who looks after a topic (and all below), whether it asks for review
  platformStewards: body => json('/api/platform/stewards', body),   // 1.58: action request | decide too
  // A8 Aufgaben, A3 Chat, A9 Calls (engine/lib/platform-work.js); id "local" is this project
  workBoard: id => json('/api/platform/work/board?id=' + encodeURIComponent(id)),
  // A11 Werkraum (engine/lib/platform-workroom.js): the state, and start · close · message · propose · decide · stop · share-branch
  werkraum: id => json('/api/platform/workroom?id=' + encodeURIComponent(id)),
  werkraumConsoles: () => json('/api/platform/workroom/consoles'),
  werkraumVersions: () => json('/api/platform/workroom/versions'),
  werkraumPost: (kind, body) => json('/api/platform/workroom/' + kind, body),
  workOp: body => json('/api/platform/work/op', body),
  workOpAgain: body => json('/api/platform/work/op-again', body),   // a failed board change: { id, op, how: retry | discard }
  workChat: (id, before, channel) => json('/api/platform/work/chat?' + new URLSearchParams({ id, ...(before ? { before } : {}), ...(channel ? { channel } : {}) })),
  workSay: (id, text, channel, item, files) => json('/api/platform/work/say', { id, text, channel, ...(item ? { item } : {}), ...(files && files.length ? { files } : {}) }),
  // T-8945 (1.45): a file into a conversation's store (raw body), and „In die Dateiablage“
  chatFileUp: (conv, file) => fetch('/api/platform/chat-file?' + new URLSearchParams({ conv, name: file.name || 'datei' }), { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file }).then(r => r.json()),
  chatFileToProject: id => json('/api/platform/chat-file/' + encodeURIComponent(id) + '/to-project', {}),
  // 1.14: channels, direct chats, status, my calls, the calendar
  workChannels: id => json('/api/platform/work/channels?id=' + encodeURIComponent(id)),
  workChannel: (id, name, about) => json('/api/platform/work/channel', { id, name, about }),
  workDirect: () => json('/api/platform/work/direct'),
  workDOpen: people => json('/api/platform/work/dopen', { people }),
  workDChat: (dm, before) => json('/api/platform/work/dchat?' + new URLSearchParams({ dm, ...(before ? { before } : {}) })),
  workDSay: (dm, text, item, files) => json('/api/platform/work/dsay', { dm, text, ...(item ? { item } : {}), ...(files && files.length ? { files } : {}) }),
  // 1.37: Puzzles schicken ({ id } or { kind, name }, to, text, upload), and give it to single people
  workSend: body => json('/api/platform/work/send', body),
  // 1.41 (S3): Von GitHub and the references in the catalogue
  githubRead: url => json('/api/platform/work/github-read', { url }),
  githubTake: url => json('/api/platform/work/github-take', { url }),
  githubRefer: (url, topic) => json('/api/platform/work/github-refer', { url, topic }),
  refs: (query = {}) => json('/api/platform/work/refs', query),
  refRemove: id => json('/api/platform/work/ref-remove', { id }),
  refDecide: (id, accept) => json('/api/platform/work/ref-decide', { id, accept }),
  workGive: (id, people) => json('/api/platform/work/give', { id, people }),
  workStatus: status => json('/api/platform/work/status', { status }),
  workMyCalls: () => json('/api/platform/work/mycalls'),
  workMeetings: (from, to) => json('/api/platform/work/meetings?' + new URLSearchParams({ from, to })),
  workMeeting: id => json('/api/platform/work/meeting?id=' + encodeURIComponent(id)),
  workSaveMeeting: body => json('/api/platform/work/meeting', body),
  workCancelMeeting: id => json('/api/platform/work/meeting-cancel', { id }),
  workRespond: (id, response, occurrence, message) => json('/api/platform/work/respond', { id, response, ...(occurrence ? { occurrence } : {}), ...(message ? { message } : {}) }),   // occurrence: only this one of a series
  workOccurrence: (id, occurrence, change) => json('/api/platform/work/occurrence', { id, occurrence, ...change }),   // change: { cancel } or { start, end }
  workUnread: () => json('/api/platform/work/unread'),
  // Reden (engine/lib/platform-talk.js): A reactions and votes, B notifications, C a channel per topic
  redenReact: (message, emoji) => json('/api/platform/talk/react', { message, emoji }),
  redenVotes: id => json('/api/platform/talk/votes?id=' + encodeURIComponent(id)),
  redenVote: (id, vote, text) => json('/api/platform/talk/vote', { id, vote, text }),   // vote '' takes mine back
  redenProblems: () => json('/api/platform/talk/problems'),
  redenNotifications: () => json('/api/platform/talk/notifications'),
  redenSaveNotifications: body => json('/api/platform/talk/notifications', body),
  redenBell: (conv, on) => json('/api/platform/talk/bell', { conv, on }),
  redenTestMail: to => json('/api/platform/talk/test-mail', { to }),
  redenTopics: () => json('/api/platform/talk/topics'),
  redenTopic: topic => json('/api/platform/talk/topic?topic=' + encodeURIComponent(topic)),
  redenFollow: (topic, on) => json('/api/platform/talk/follow', { topic, on }),
  redenTopicChat: (topic, before) => json('/api/platform/talk/tchat?' + new URLSearchParams({ topic, ...(before ? { before } : {}) })),
  redenTopicSay: (topic, text, item, files) => json('/api/platform/talk/tsay', { topic, text, ...(item ? { item } : {}), ...(files && files.length ? { files } : {}) }),
  workRead: conv => json('/api/platform/work/read', conv),   // conv: { id, channel } or { dm }
  // 1.60 Mitteilungen (core/notify.js): my list (before: older than this time) and marking it read (ids or all)
  notes: before => json('/api/platform/notifications' + (before ? '?before=' + encodeURIComponent(before) : '')),
  notesRead: x => json('/api/platform/notifications/read', x),
  workFreeBusy: (people, from, to) => json('/api/platform/work/freebusy?' + new URLSearchParams({ people, from, to })),
  workCalendarLink: renew => json('/api/platform/work/calendar-link' + (renew ? '?new=1' : '')),
  workBusyCalendar: () => json('/api/platform/work/busy-calendar'),                 // H: my calendar for Frei/Belegt
  workSetBusyCalendar: url => json('/api/platform/work/busy-calendar', { url }),    // '' removes it
  workMeetSettings: body => json('/api/platform/work/meet-settings', body),         // admin: { calendar, calls }
  workCalls: id => json('/api/platform/work/calls?id=' + encodeURIComponent(id)),
  workCall: body => json('/api/platform/work/call', body),
  workAfter: (call, connection) => json('/api/platform/work/after', { call, connection }),
  workKeep: body => json('/api/platform/work/keep', body),
  platformTakePlan: id => json('/api/platform/take?id=' + encodeURIComponent(id)),
  platformTake: body => json('/api/platform/take', body),
  platformTakeSuggest: (id, connection) => json('/api/platform/take/suggest', { id, connection }),
  platformTaken: () => json('/api/platform/taken'),
  platformTakeFiles: id => json('/api/platform/take/files?id=' + encodeURIComponent(id)),
  platformTakeMerge: (id, key, rel, connection) => json('/api/platform/take/merge', { id, key, rel, connection }),
  platformUpdates: () => json('/api/platform/updates'),
  platformConnection: () => json('/api/platform/connection'),
  platformConnect: url => json('/api/platform/connection', { url }),
  platformJoin: (code, name) => json('/api/platform/join', { code, name }),
  // trinity-community (engine/lib/community.js, S4)
  communityStatus: () => json('/api/community/status'),
  community: (what, body = {}) => json('/api/community/' + what, body),
  // S4b: marks, state (kind, name), frame (origin)
  communityGet: (what, q = {}) => json('/api/community/' + what + (Object.keys(q).length ? '?' + new URLSearchParams(q) : '')),
  // 1.34: sign out (the server ends the key too); everywhere: every sign-in of mine
  platformLeave: (everywhere = false) => json('/api/platform/leave', { everywhere }),
  platformSessions: () => json('/api/platform/sessions'),
  platformSessionEnd: id => json('/api/platform/session-end', { id }),
  platformBrowserLink: () => json('/api/platform/browser-link', {}),
  platformOidcBegin: () => json('/api/platform/oidc/begin', {}),
  platformOidcTake: ticket => json('/api/platform/oidc/take', { ticket }),
  // 1.63: a link by mail, inviting by mail
  platformMailBegin: (email, lang) => json('/api/platform/mail/begin', { email, lang }),
  platformMailTake: ticket => json('/api/platform/mail/take', { ticket }),
  platformMailInvites: () => json('/api/platform/mail-invites'),
  platformMailInvite: body => json('/api/platform/mail-invites', body),
  platformMailInviteRemove: email => json('/api/platform/mail-invites/remove', { email }),
  platformBackups: () => json('/api/platform/backups'),
  platformBackupNow: () => json('/api/platform/backups', {}),
  platformInvite: () => json('/api/platform/invite', {}),
  platformItemState: (id, state, successor) => json('/api/platform/item-state', { id, state, successor }),
  platformInvites: () => json('/api/platform/invites'),
  platformUsage: () => json('/api/platform/usage'),
  platformAdminPeople: () => json('/api/platform/admin-people'),
  platformAdminBlock: (id, blocked) => json('/api/platform/admin-block', { id, blocked }),
  platformAdminAnonymize: id => json('/api/platform/admin-anonymize', { id }),
  platformAudit: (before, limit, kind) => json('/api/platform/audit?' + new URLSearchParams({ before: before || '', limit: String(limit || 100), kind: kind || '' })),
  platformPrivacy: () => json('/api/platform/privacy'),
  platformPrivacySave: body => json('/api/platform/privacy', body),
  platformProfileDelete: () => json('/api/platform/profile-delete', {}),
  platformSettings: () => json('/api/platform/settings'),
  // Install-Bench, the Installer (engine/lib/bench.js, engine/lib/installer.js): the own server, signing in, its config
  // file and a restart so it counts, the end
  bench: () => json('/api/bench'),
  benchConnect: () => json('/api/bench/connect', {}),
  benchConfigSave: async changes => { const r = await fetch('/api/bench/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) }); return r.json(); },
  benchRestart: () => json('/api/bench/restart', {}),
  benchFinish: () => json('/api/bench/finish', {}),
  platformSaveSettings: body => json('/api/platform/settings', body),
  // 1.64 Server einrichten (admins)
  platformServerSetup: () => json('/api/platform/server-setup'),
  platformServerSetupSeen: () => json('/api/platform/server-setup/seen', {}),
  // Mit Trinity einrichten: the open slide, for her tool trinity_server prefill (engine/ui.js)
  serverSetupWhere: step => json('/api/server-setup/where', { step: String(step || '') }),
  // 1.65: the same for the Internal in the browser, through the person's folder (engine/lib/server-assist.js)
  platformServerSetupWhere: step => json('/api/platform/server-setup/where', { step: String(step || '') }),
  platformServerSetupPrefill: () => json('/api/platform/server-setup/prefill'),
  platformServerSecret: (name, value) => json('/api/platform/server-secret', { name, value }),
  platformBackupCopy: dir => json('/api/platform/backup-copy', { dir }),
  // A5 Team-Topf
  // 1.51 A16: the page „Runner“ of the internal
  platformRunners: () => json('/api/platform/runners'),
  platformRunnerCode: group => json('/api/platform/runners/code', { group }),
  platformRunnerRemove: id => json('/api/platform/runners/remove', { id }),
  platformRunnerStop: run => json('/api/platform/runners/stop', { run }),
  platformRunnerAnswer: (run, ask, allow) => json('/api/platform/runners/answer', { run, ask, allow }),
  // 1.52 A16: agents and runs of a project in the internal, a run's page (engine/lib/platform-agent-runs.js)
  platformAgentRuns: id => json('/api/platform/agent-runs?' + new URLSearchParams({ id })),
  platformAgentRun: run => json('/api/platform/agent-runs/run?' + new URLSearchParams({ run })),
  platformAgentStart: (id, agent) => json('/api/platform/agent-runs/start', { id, agent }),
  // 1.62 Ergebnisse von Agents in Internal
  platformAgentResult: (run, result, how) => json('/api/platform/agent-runs/result', { run, result, how }),
  platformAgentResultTask: (run, result, fields = {}) => json('/api/platform/agent-runs/result-task', { run, result, ...fields }),
  platformAgentRunFile: (run, name) => '/api/platform/agent-runs/file?' + new URLSearchParams({ run, name }),
  pools: () => json('/api/platform/pools'),
  poolUse: pool => json('/api/platform/pools', { pool }),
  poolSettings: () => json('/api/platform/pools/settings'),
  poolSaveSettings: body => json('/api/platform/pools/settings', body),
  poolKey: (pool, key) => json('/api/platform/pools/key', { pool, key }),
  // A6 Präsenz und Übergabe
  presence: () => json('/api/platform/presence'),
  presenceSet: on => json('/api/platform/presence', { on }),
  handovers: () => json('/api/platform/handovers'),
  handOver: body => json('/api/platform/handovers', body),
  handoverDecide: (id, accept) => json('/api/platform/handovers/decide', { id, accept }),
  handoverSwitch: branch => json('/api/platform/handovers/switch', { branch }),
  projectDocs: () => json('/api/project-docs'),
  llms: () => json('/api/llms'),
  llmsDo: (what, body = {}) => json('/api/llms/' + what, body),
  projectFolder: dir => json('/api/project-docs/folder?dir=' + encodeURIComponent(dir)),
  projectDocLinks: p => json('/api/project-docs/links?path=' + encodeURIComponent(p)),
  projectDocsBreaking: files => json('/api/project-docs/breaking?' + files.map(f => 'f=' + encodeURIComponent(f)).join('&')),
  projectFolderDelete: (dir, files) => json('/api/project-docs/folder/delete', { dir, files }),
  projectFolderUndo: commit => json('/api/project-docs/folder/undo', { commit }),
  projectFolderNew: body => json('/api/project-docs/folder/new', body),
  projectFolderTab: (files, ai = true) => json('/api/project-docs/folder/tab', { files, ai }),
  projectDocsPeek: p => json('/api/project-docs/peek?path=' + encodeURIComponent(p)),
  projectDocsFind: q => json('/api/project-docs/find?q=' + encodeURIComponent(q)),
  projectDoc: id => json('/api/project-docs/one?id=' + encodeURIComponent(id)),
  projectDocParse: raw => json('/api/project-docs/parse', { raw }),
  projectDocRender: data => json('/api/project-docs/render', { data }),
  projectDocSave: (id, raw, commit = true) => json('/api/project-docs/save', { id, raw, commit }),
  projectDocAdd: body => json('/api/project-docs/add', body),
  projectDocsArrange: (docs, commit = true) => json('/api/project-docs/arrange', { docs, commit }),
  projectDocPath: (id, path) => json('/api/project-docs/path', { id, path }),
  projectDocConvert: (id, template) => json('/api/project-docs/convert', { id, template }),
  // Memory › Projekt › Verknüpfte Projekte (engine/lib/linked-projects.js)
  projectLinkedParse: text => json('/api/project-docs/linked/parse', { text }),
  projectLinkedAdd: body => json('/api/project-docs/linked/add', body),
  projectLinkedRemove: (id, commit = true) => json('/api/project-docs/linked/remove', { id, commit }),
  agents: () => json('/api/agents'),
  agentCreate: (name, description) => json('/api/agents', { name, description }),
  agent: name => json('/api/agents/one?name=' + encodeURIComponent(name)),
  agentSave: body => json('/api/agents/save', body),
  agentOptions: () => json('/api/agents/options'),
  agentUses: (skills, rules, modules = [], docs = [], conventions = [], mcp = []) => json('/api/agents/uses', { skills, rules, modules, docs, conventions, mcp }),
  projectLang: () => json('/api/project/language'),
  projectLangSet: lang => json('/api/project/language', { lang }),
  // agent workflows (Brain › Agents) — not the task flows below (workflow/workflowSave/…)
  agentFlowSave: (workflow, was, commit = true) => json('/api/workflows', { workflow, was, commit }),
  agentFlowRemove: id => json('/api/workflows/remove', { id }),
  agentFlowPreview: workflow => json('/api/workflows/preview', { workflow }),
  historySeen: () => json('/api/history/seen', {}),
  areaFetch: area => json('/api/areas/fetch', { area }),
  areaSkip: area => json('/api/areas/skip', { area }),
  tasks: () => json('/api/tasks'),
  taskHint: n => json('/api/tasks/hint', { n }),
  task: id => json('/api/tasks/one?id=' + encodeURIComponent(id)),
  // one result of a task (block „Ergebnisse“): { ok, path, text } — rawUrl for pictures
  taskResult: (id, p) => json('/api/tasks/result?id=' + encodeURIComponent(id) + '&path=' + encodeURIComponent(p)),
  taskResultUrl: (id, p) => '/api/tasks/result?raw=1&id=' + encodeURIComponent(id) + '&path=' + encodeURIComponent(p),
  taskMove: (id, step) => json('/api/tasks/move', { id, step }),
  // into the board of another repo of the company (engine/lib/task-repos.js)
  taskMoveRepo: (id, to) => json('/api/tasks/move-repo', { id, to }),
  taskNew: (title, kind, flow, more = {}) => json('/api/tasks/new', { title, kind, flow, ...more }),   // more: parent, iteration, links
  taskIterations: () => json('/api/tasks/iterations'),
  // Brain › Prompts (engine/lib/prompts.js)
  prompts: () => json('/api/prompts'),
  promptOne: name => json('/api/prompts/one?name=' + encodeURIComponent(name)),
  promptFill: (name, values, argument = '') => json('/api/prompts/fill', { name, values, argument }),
  promptSave: (prompt, previous = '', commit = true) => json('/api/prompts/save', { prompt, previous, commit }),
  promptAdopt: file => json('/api/prompts/adopt', { file }),
  promptRemove: name => json('/api/prompts/remove', { name }),
  // Befehle im Chat (engine/lib/commands.js)
  commands: () => json('/api/commands'),
  commandRun: (text, confirm = false) => json('/api/commands/run', { text, confirm }),
  commandPrefs: prefs => json('/api/commands/prefs', { prefs }),
  commandOwn: (command, previous = '') => json('/api/commands/own', { command, previous }),
  commandOwnRemove: name => json('/api/commands/own/remove', { name }),
  taskIterationsSave: iterations => json('/api/tasks/iterations', { iterations }),
  sprintPlan: (from, to) => json('/api/tasks/sprint?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to || '')),
  sprintClose: (from, to) => json('/api/tasks/sprint', { from, to }),
  taskFields: (id, fields) => json('/api/tasks/fields', { id, fields }),
  // Phasen (engine/lib/phases.js): do = fertig (its Modus checks silently) · weiter · zurueck · <phase>
  taskPhase: (id, what) => json('/api/tasks/phase', { id, do: what }),
  workspace: id => json('/api/tasks/workspace?id=' + encodeURIComponent(id)),
  workspaceSetup: () => json('/api/tasks/workspace/setup', {}),
  workspaceReview: id => json('/api/tasks/workspace/review?id=' + encodeURIComponent(id)),
  workspaceStart: body => json('/api/tasks/workspace/start', body),
  migratePlan: () => json('/api/tasks/migrate'),
  migrate: () => json('/api/tasks/migrate', {}),
  workflow: () => json('/api/workflow'),
  workflowSave: (config, commit) => json('/api/workflow', { config, commit }),
  workflowPreview: config => json('/api/workflow/preview', { config }),
  kinds: () => json('/api/kinds'),
  kindSave: (kind, previousId, commit, source) => json('/api/kinds', { kind, previousId, commit, source }),
  kindRemove: (id, commit) => json('/api/kinds/remove', { id, commit }),
  sources: () => json('/api/sources'),
  sourcesSave: (config, commit) => json('/api/sources', { config, commit }),
  sourceRun: id => json('/api/sources/run', { id }),
  sourcesDue: reason => json('/api/sources/due', { reason }),
  sourceTest: source => json('/api/sources/test', { source }),
  skills: () => json('/api/skills'),
  references: (kind, id, type) => json('/api/references?kind=' + kind + '&id=' + encodeURIComponent(id) + (type ? '&type=1' : '')),
  skillRemove: id => json('/api/skills/remove', { id }),
  agentRemove: name => json('/api/agents/remove', { name }),
  moduleRemove: id => json('/api/modules/remove', { id }),
  docRemove: body => json('/api/documentation/remove', body),
  projectDocRemove: (id, file) => json('/api/project-docs/remove', { id, file }),
  assetRemove: body => json('/api/assets/remove', body),
  taskArchive: id => json('/api/tasks/archive', { id }),
  taskRestore: id => json('/api/tasks/archive/restore', { id }),
  taskRemove: id => json('/api/tasks/remove', { id }),
  tasksArchived: () => json('/api/tasks/archive'),
  taskArchived: id => json('/api/tasks/archive/one?id=' + encodeURIComponent(id)),
  skillOne: id => json('/api/skills/one?id=' + encodeURIComponent(id)),
  // README.md next to the SKILL.md: the long description for people (design puzzles-beschreibung); empty removes it
  skillReadme: (id, text) => json('/api/skills/readme', { id, text }),
  skillLinks: (id, links) => json('/api/skills/links', { id, links }),
  skillParse: raw => json('/api/skills/parse', { raw }),
  skillText: (id, raw, commit = true) => json('/api/skills/text', { id, raw, commit }),
  skillEdit: body => json('/api/skills/edit', body),
  skillPatch: (raw, fields) => json('/api/skills/patch', { raw, fields }),
  skillsPlan: config => json('/api/skills/plan', { config }),
  skillsSave: (config, commit) => json('/api/skills', { config, commit }),
  skillsCatalogue: () => json('/api/skills/catalogue'),
  skillLook: (area, id) => json('/api/skills/catalogue/look', { area, id }),
  skillNewPlan: draft => json('/api/skills/new/plan', { draft }),
  skillNew: (draft, commit) => json('/api/skills/new', { draft, commit }),
  skillsPlace: () => json('/api/skills/place'),
  skillsPlacePlan: draft => json('/api/skills/place/plan', { draft }),
  skillsPlaceSave: (draft, commit) => json('/api/skills/place', { draft, commit }),
  overview: (range, mine) => json('/api/overview?range=' + range + '&mine=' + (mine ? 1 : 0)).then(localBlocks),
  overviewGraph: () => json('/api/overview/graph'),
  // Listen für die KI (lib/registry.js): all with their state · one file · one puzzle's entry · write anew
  registry: () => json('/api/registry'),
  registryArea: area => json('/api/registry/area?area=' + encodeURIComponent(area)),
  registryFile: file => json('/api/registry/file?file=' + encodeURIComponent(file)),
  registryEntry: (area, name, file, group) => json('/api/registry/entry?area=' + encodeURIComponent(area) + '&name=' + encodeURIComponent(name || '') + '&file=' + encodeURIComponent(file || '') + '&group=' + encodeURIComponent(group || '')),
  registryBuild: () => json('/api/registry/build', {}),
  baseline: lang => json('/api/overview/baseline?lang=' + encodeURIComponent(lang || '')),
  baselineAct: (id, act, more = {}) => json('/api/overview/baseline', { id, act, ...more }),
  baselineSuites: () => json('/api/overview/baseline/suites'),
  // the Bestandsaufnahme (lib/stocktake.js): the last run; do = run · tasks { ids } · pick { topic, say } · way { id, way }
  bestand: lang => json('/api/overview/baseline/stocktake?lang=' + encodeURIComponent(lang || '')),
  bestandDo: (what, more = {}) => json('/api/overview/baseline/stocktake', { do: what, ...more }),
  overviewData: key => json('/api/overview/data?key=' + encodeURIComponent(key)),
  overviewPages: (scope, pages, commit, folders) => json('/api/overview/pages', { scope, pages, commit, ...(folders ? { folders } : {}) }),
  overviewPageList: () => json('/api/overview/pages'),
  overviewWrite: body => json('/api/overview/write', body),
  // Karten im Chat (engine/lib/cards.js)
  cards: (rules = false) => json('/api/cards' + (rules ? '?rules=1' : '')),
  cardSave: (card, commit) => json('/api/cards/save', { card, commit }),
  cardRemove: (name, scope) => json('/api/cards/remove', { name, scope }),
  cardState: (name, s) => json('/api/cards/state', { name, ...s }),
  // Erweiterungen im Call (engine/lib/call-ext.js)
  callExts: (rules = false) => json('/api/call-ext' + (rules ? '?rules=1' : '')),
  callExtSave: (ext, commit) => json('/api/call-ext/save', { ext, commit }),
  callExtRemove: (name, scope) => json('/api/call-ext/remove', { name, scope }),
  callExtState: (name, s) => json('/api/call-ext/state', { name, ...s }),
  callExtFire: (hook, neu, call) => json('/api/call-ext/fire', { hook, neu, call }),
  callExtAsk: (ext, question, context) => json('/api/call-ext/ask', { ext, question, context }),
  overviewBlock: (block, commit) => json('/api/overview/blocks', { block, commit }).then(localBlocks),
  overviewBlockRemove: (id, scope) => json('/api/overview/blocks/remove', { id, scope }).then(localBlocks),
  kanaele: () => json('/api/channels'),
  kanaeleEvent: (block, part) => json('/api/channels/event?block=' + encodeURIComponent(block) + '&part=' + encodeURIComponent(part)),
  kanaeleWelcome: () => json('/api/channels/welcome'),
  kanaeleSeen: () => json('/api/channels/welcome/seen', {}),
  kanaeleWelcomeOn: on => json('/api/channels/welcome/on', { on }),
  kanaeleTest: (code, hook, event) => json('/api/channels/test', { code, hook, event }),
  kanaeleSource: (source, was) => json('/api/channels/source', { source, was }),
  kanaeleSourceRemove: id => json('/api/channels/source/remove', { id }),
  kanaeleSourceFetch: id => json('/api/channels/source/fetch', { id }),
  kanaeleCondition: (condition, was) => json('/api/channels/condition', { condition, was }),
  kanaeleConditionRemove: id => json('/api/channels/condition/remove', { id }),

  /** POST /api/setup answers with a server-sent event stream: step, log, done. */
  async setup(input, onEvent) {
    const res = await fetch('/api/setup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) onEvent(event, JSON.parse(data));
      }
    }
  },

  // Setup v3 (engine/lib/setup-api.js)
  setupDetect: (fresh = false) => json('/api/setup/detect' + (fresh ? '?fresh=1' : '')),
  setupScan: () => json('/api/setup/scan'),
  setupAreas: lang => json('/api/setup/areas?lang=' + encodeURIComponent(lang || 'en')),
  setupOffers: (areas, source = 'internal') => json('/api/setup/offers', { areas, source }),
  // Firma fragen (engine/lib/setup-company.js) and the puzzles that fit the areas (engine/lib/setup-puzzles.js)
  setupFirma: () => json('/api/setup/company'),
  setupHolen: body => json('/api/setup/fetch', body),
  setupPuzzles: (areas, community = false) => json('/api/setup/puzzles', { areas, community }),
  setupBasis: (areas, lang) => json('/api/setup/basis', { areas, lang }),
  setupBestand: lang => json('/api/setup/stocktake?lang=' + encodeURIComponent(lang || '')),
  setupPuzzleRules: () => json('/api/setup/puzzle-rules'),
  // Setup-Vorlage (engine/lib/setup-template.js): the templates on trinity-internal, one of them or a file loaded, a file made
  setupVorlagen: () => json('/api/setup/templates'),
  setupVorlage: id => json('/api/setup/template', { id }),
  setupVorlageFile: data => json('/api/setup/template/file', { data }),
  vorlageExport: body => json('/api/setup/template/export', body),
  // Puzzle-Regeln (engine/lib/puzzle-rules.js): the list; one rule set (committed)
  puzzleRules: () => json('/api/puzzle-rules'),
  puzzleRuleSet: (id, value) => json('/api/puzzle-rules', { id, value }),
  // Startklar-Helfer: the skill check (reads only) and one skill into the brain; a convention rule of a draft decided
  importCheck: (names = []) => json('/api/import/check?names=' + encodeURIComponent(names.join(','))),
  importTake: name => json('/api/import/take', { name }),
  conventionDecide: (id, n, yes, all = false) => json('/api/conventions/decide', { id, n, yes, all }),
  conventionApprove: (id, yes) => json('/api/conventions/approve', { id, yes }),
  // Wirkung (engine/lib/effect.js): the picture; the Urteil of a run, the next step of an insight, „Lassen“, the start folder
  wirkung: days => json('/api/effect?days=' + (days ?? 30)),
  wirkungDo: (what, more = {}) => json('/api/effect', { do: what, ...more }),
  // trinity-core (engine/lib/core.js): the list (draft = what a fresh setup chooses), switch a row or a part
  kern: ({ draft = false, choices = null, assistant = '' } = {}) => draft ? json('/api/core/draft', { choices: choices || {}, assistant }) : json('/api/core'),
  kernSet: (row, on) => json('/api/core', { row, on }),
  setupAi: () => json('/api/setup/ai'),
  setupAiAdd: template => json('/api/setup/ai/add', { template }),
  setupAnalysis: () => json('/api/setup/analysis'),
  setupJoin: body => json('/api/setup/join', body),
  setupRepair: () => json('/api/setup/repair', {}),
  // Einstellungen › <Puzzle> › Ordner (puzzle-map.js): Neues in, Gelesen aus, Teil in
  mapEntry: kind => json('/api/setup/map?kind=' + encodeURIComponent(kind)),
  mapRead: (kind, read) => json('/api/setup/map/read', { kind, read }),
  mapPlan: (kind, to) => json('/api/setup/map/plan', { kind, to }),
  mapWrite: (kind, to, take) => json('/api/setup/map/write', { kind, to, take: !!take }),
  /** The live analysis: one event per line of the AI's answer (read, find, area, std, desc, done, error). */
  async setupAnalyse(input, onEvent, signal) {
    const res = await fetch('/api/setup/analyse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf('\n\n')) !== -1) {
        const data = /^data: (.*)$/m.exec(buf.slice(0, cut))?.[1];
        buf = buf.slice(cut + 2);
        if (data) onEvent(JSON.parse(data));
      }
    }
  },
};
