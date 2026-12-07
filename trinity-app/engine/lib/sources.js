'use strict';

/**
 * sources.js — task kinds that pull their own work items from somewhere
 * ("Sorte mit Quelle").
 *
 * Configuration: trinity-memory/project/sources.json — committed and shared,
 * so it must never contain a secret. Shape:
 *
 *   top level: { sources: [...] }, every entry carrying
 *   id, name, type, on, kind, trigger, connect, auth, map, groupBy and whenGone
 *
 * Field by field:
 *   type      'rest' (any JSON API), 'sonarqube', 'azure-devops' (presets with
 *             their own fetching) or 'mcp' (one tool of a server configured in
 *             Einstellungen › MCP-Server, invoked once per run)
 *   connect   rest / sonarqube → { url, params, listPath }
 *             azure-devops     → { org, project, query, baseUrl? }
 *             mcp              → { server, tool, args, listPath } (args are tool
 *                                inputs, never credentials)
 *   auth      { mode: none|token|basic|browser, tokenVar, userVar, passVar } —
 *             names of .env variables only; their values are read on this
 *             machine and never sent to the page
 *   kind      the task kind (task-types/<kind>) that supplies fields and sections
 *   map       { key, title, fields: {<field>: tpl}, parts: {<section>: tpl} }
 *             where a template is text with "{dot.path}" placeholders resolved
 *             against one item, e.g. "{fields.State}"
 *   groupBy   optional template; items sharing its value become a single task
 *   trigger   { mode: manual|open|timed|pull, every: daily|hourly, at: 'HH:MM' }
 *
 * test() only fetches and reports; sync() turns each new item into a task
 * (deduplicated through the `source:` front-matter field) and moves tasks
 * whose item disappeared to the final step of their flow. Each run commits
 * at most once. Last-run bookkeeping lives per machine under .cache/.
 */

const fs = require('node:fs');
const path = require('node:path');
const transports = { 'http:': require('node:http'), 'https:': require('node:https') };
const { execFileSync: runSync } = require('node:child_process');
const pathsLib = require('./paths');
const flowsLib = require('./flows');
const kindsLib = require('./kinds');

const paths = (dir) => pathsLib.paths(dir);
const flows = flowsLib;
const kinds = kindsLib;

const TYPES = ['rest', 'sonarqube', 'azure-devops', 'mcp'];
const AUTH = 'none token basic browser'.split(' ');
const TRIGGERS = 'manual open timed pull'.split(' ');

const ONE_HOUR = 3600 * 1000;
const SONAR_PAGE = 500;
const SONAR_MAX_PAGES = 10;
const ADO_DEFAULT_BASE = 'https://dev.azure.com';
const ADO_DEFAULT_QUERY = "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] <> 'Closed' AND [System.AssignedTo] = @Me ORDER BY [System.ChangedDate] DESC";
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const PLACEHOLDER = /\{([\w.-]+)\}/g;
const SINGLE_PLACEHOLDER = /^\{([\w.-]+)\}$/;

const slug = kinds.taskTypeSlug;

function sourcesConfigPath(workspace) {
  return path.join(paths(workspace).projectDir, 'sources.json');
}

function syncStatePath(workspace) {
  return path.join(workspace, '.cache', 'sources-state.json');
}

const blankMap = () => ({ key: '{id}', title: '{title}', fields: {}, parts: {} });

/** Starting configurations offered in the UI; every value can be changed afterwards. */
const PRESETS = {
  rest: {
    name: 'Schnittstelle',
    type: 'rest',
    connect: { url: '', params: '', listPath: '' },
    auth: { mode: 'token', tokenVar: 'API_TOKEN' },
    map: blankMap(),
  },
  sonarqube: {
    name: 'SonarQube',
    type: 'sonarqube',
    connect: {
      url: 'https://sonar.example.com/api/issues/search',
      params: 'componentKeys=PROJEKT&types=CODE_SMELL&resolved=false',
      listPath: 'issues',
    },
    auth: { tokenVar: 'SONAR_TOKEN', mode: 'token' },
    map: {
      key: '{key}',
      title: '{rule}: {message}',
      fields: { severity: '{severity}', file: '{component}', line: '{line}' },
      parts: { Fundstellen: '{component}:{line} {message}' },
    },
  },
  'azure-devops': {
    name: 'Azure DevOps',
    type: 'azure-devops',
    connect: { org: '', project: '', query: '' }, // filled in by the person
    auth: { mode: 'browser', tokenVar: 'AZURE_DEVOPS_TOKEN' }, // PAT only as a fallback
    map: {
      key: '{id}',
      title: '{Title}',
      fields: { state: '{State}', assigned: '{AssignedTo}', created: '{CreatedDate}' },
      parts: { Akzeptanzkriterien: '{AcceptanceCriteria}' },
    },
  },
  // The MCP server brings its own keys (from .env via its settings); nothing to configure here.
  mcp: {
    name: 'MCP-Server',
    type: 'mcp',
    connect: { server: '', tool: '', args: {}, listPath: '' },
    auth: { mode: 'none' },
    map: blankMap(),
  },
};

/* ─── reading values out of an item ─────────────────────────────────────── */

/** Follow a dot path; a missing intermediate yields ''. */
function pick(item, dotted) {
  let node = item;
  const steps = String(dotted).split('.');
  for (const step of steps) {
    if (node === null || node === undefined) return '';
    node = node[step];
  }
  return node;
}

/** Text for one value: people and objects by their display name, lists comma-joined. */
function asText(value) {
  if (value === null || value === undefined) return '';
  const label = (obj) => obj.displayName || obj.name || JSON.stringify(obj);
  if (Array.isArray(value)) {
    return value.map((el) => (el && typeof el === 'object' ? label(el) : el)).join(', ');
  }
  return typeof value === 'object' ? label(value) : String(value);
}

/** Resolve a template such as "{rule}: {message}" against one item. */
function fillPlaceholders(tpl, item) {
  const text = String(tpl || '').replace(PLACEHOLDER, (_, dotted) => asText(pick(item, dotted)));
  return text.trimEnd();
}

/** All value paths of an item, each with a short sample — feeds the field table. */
function flattenObjectKeys(item, prefix = '', found = []) {
  for (const [name, value] of Object.entries(item || {})) {
    const dotted = prefix === '' ? name : `${prefix}.${name}`;
    const descend = value && typeof value === 'object' && !Array.isArray(value)
      && !value.displayName && Object.keys(value).length > 0 && found.length < 200;
    if (descend) flattenObjectKeys(value, dotted, found);
    else found.push({ path: dotted, sample: asText(value).slice(0, 200) });
  }
  return found;
}

/** Rich text from a tracker to plain text with paragraph breaks. */
function htmlToPlainText(html) {
  let text = String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  // Entities are decoded one after another (so "&amp;lt;" ends up as "<").
  for (const [entity, ch] of [['&nbsp;', ' '], ['&amp;', '&'], ['&lt;', '<'], ['&gt;', '>']]) {
    text = text.split(entity).join(ch);
  }
  return text
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ─── HTTP and credentials ──────────────────────────────────────────────── */

function httpRequest(method, url, auth, payloadObject) {
  let target;
  try { target = new URL(url); } catch (err) { return Promise.reject(err); }
  const transport = transports[target.protocol === 'http:' ? 'http:' : 'https:'];
  const payload = payloadObject ? JSON.stringify(payloadObject) : null;
  const headers = { Accept: 'application/json', 'User-Agent': 'trinity-workbench' };
  if (auth) headers.Authorization = auth;
  if (payload) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(payload);
  }
  const host = target.host;

  return new Promise((done, reject) => {
    const t0 = Date.now();
    const req = transport.request(target, { method, headers, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const code = res.statusCode;
        if (code === 401 || code === 403) {
          reject(new Error(`Anmeldung abgelehnt (${code}). Zugang in der .env prüfen.`));
          return;
        }
        if (code >= 400) {
          reject(new Error(`${host} antwortet ${code}.`));
          return;
        }
        const text = Buffer.concat(chunks).toString();
        let json;
        try { json = text ? JSON.parse(text) : {}; } catch {
          reject(new Error(`${host} schickt kein JSON.`));
          return;
        }
        done({ json, status: code, ms: Date.now() - t0 });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`${host} antwortet nicht.`)));
    req.on('error', (err) => {
      reject(new Error(err.code === 'ENOTFOUND' ? `${host} ist nicht erreichbar.` : err.message));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

/** Look up a .env variable on this machine (process env first). Never sent to the page. */
function lookupEnvVariable(workspace, name) {
  if (!name) return '';
  const fromProcess = process.env[name];
  if (fromProcess) return fromProcess;
  const safeName = name.replace(/[^A-Z0-9_]/gi, '');
  let text;
  try { text = fs.readFileSync(path.join(workspace, '.env'), 'utf8'); } catch { return ''; }
  const hit = new RegExp(`^\\s*${safeName}\\s*=\\s*(.*)$`, 'm').exec(text);
  if (!hit) return '';
  return hit[1].trim().replace(/^["']|["']$/g, '');
}

const basic = (user, pass) => 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');

function sourceHostname(src) {
  const address = src.type === 'azure-devops' ? (src.connect.baseUrl || ADO_DEFAULT_BASE) : src.connect.url;
  try { return new URL(address).host; } catch { return ''; }
}

/** Ask git's credential helper (e.g. the Git Credential Manager) for a password, silently. */
function credentialFromGit(host) {
  let answer;
  try {
    answer = runSync('git', ['credential', 'fill'], {
      input: `protocol=https\nhost=${host}\n\n`,
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 15000,
      env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }),
    }).toString();
  } catch {
    return '';
  }
  const line = /^password=(.*)$/m.exec(answer);
  return line ? line[1] : '';
}

/** Authorization header value for a source, assembled from .env on this machine ('' = none). */
function sourceAuthHeader(workspace, src) {
  const auth = src.auth || {};
  switch (auth.mode) {
    case 'basic': {
      const user = lookupEnvVariable(workspace, auth.userVar);
      const pass = lookupEnvVariable(workspace, auth.passVar);
      return user || pass ? basic(user, pass) : '';
    }
    case 'token': {
      const token = lookupEnvVariable(workspace, auth.tokenVar);
      if (!token) return '';
      if (src.type === 'sonarqube') return basic(token, '');     // SonarQube: token is the user name
      if (src.type === 'azure-devops') return basic('', token);  // Azure DevOps: PAT is the password
      return `Bearer ${token}`;
    }
    case 'browser': {
      const secret = credentialFromGit(sourceHostname(src));
      return secret ? basic('', secret) : '';
    }
    default:
      return '';
  }
}

/** Extract JSON from an MCP tool result (structured content, else first JSON text); errors throw. */
function mcpData(result) {
  const texts = [];
  for (const part of (result && result.content) || []) {
    if (part && part.type === 'text') texts.push(part.text);
  }
  if (result && result.isError) {
    throw new Error(texts.join(' ').slice(0, 300) || 'Das Werkzeug meldet einen Fehler.');
  }
  if (result && result.structuredContent != null) return result.structuredContent;
  for (const text of texts) {
    try { return JSON.parse(text); } catch { /* keep looking */ }
  }
  const preview = texts[0] ? ` Anfang: ${texts[0].slice(0, 120)}` : '';
  throw new Error('Das Werkzeug antwortet nicht mit JSON.' + preview);
}

function listAt(data, listPath) {
  const list = listPath ? pick(data, listPath) : data;
  if (Array.isArray(list)) return list;
  throw new Error(listPath
    ? `In der Antwort steht unter „${listPath}“ keine Liste.`
    : 'Die Antwort ist keine Liste. Gib an, wo die Einträge stehen („Liste in der Antwort“).');
}

/* ─── fetching, one strategy per type ───────────────────────────────────── */

async function fetchAzure(workspace, conn, auth) {
  const origin = (conn.baseUrl || ADO_DEFAULT_BASE).replace(/\/+$/, '');
  const api = `${origin}/${encodeURIComponent(conn.org || '')}/${encodeURIComponent(conn.project || '')}`;
  const wiql = await httpRequest('POST', `${api}/_apis/wit/wiql?api-version=7.0`, auth, { query: conn.query || ADO_DEFAULT_QUERY });
  const ids = (wiql.json.workItems || []).slice(0, 200).map((w) => w.id);
  if (ids.length === 0) return { items: [], status: wiql.status, ms: wiql.ms };

  const detail = await httpRequest('GET', `${api}/_apis/wit/workitems?ids=${ids.join(',')}&api-version=7.0`, auth);
  // "System.Title" becomes "Title" so templates stay short; HTML fields become plain text.
  const items = (detail.json.value || []).map((wi) => {
    const flat = { id: String(wi.id), url: `${origin}/${conn.org}/${conn.project}/_workitems/edit/${wi.id}` };
    for (const [ref, value] of Object.entries(wi.fields || {})) {
      const short = ref.slice(ref.lastIndexOf('.') + 1);
      const isHtml = typeof value === 'string' && /<\/?[a-z][\s\S]*>/i.test(value);
      flat[short] = isHtml ? htmlToPlainText(value) : value;
    }
    return flat;
  });
  return { items, status: detail.status, ms: wiql.ms + detail.ms };
}

async function fetchMcp(workspace, conn, limit) {
  if (!conn.server || !conn.tool) throw new Error('Wähle den Server und sein Werkzeug.');
  const args = conn.args && typeof conn.args === 'object' ? conn.args : {};
  const reply = await require('./mcp-client').call(workspace, conn.server, conn.tool, args);
  if (!reply.ok) {
    if (reply.error === 'missing') {
      throw new Error(`Einen MCP-Server „${conn.server}“ gibt es nicht (Einstellungen › MCP-Server).`);
    }
    const envHint = reply.missing && reply.missing.length ? ` (.env: ${reply.missing.join(', ')})` : '';
    throw new Error((reply.detail || reply.error) + envHint);
  }
  const list = listAt(mcpData(reply.result), conn.listPath);
  return { items: list.slice(0, limit), status: 200, ms: reply.ms };
}

async function fetchHttpList(src, conn, auth, limit) {
  if (!conn.url) throw new Error('Die Adresse fehlt.');
  const paged = src.type === 'sonarqube';
  const joiner = conn.url.includes('?') ? '&' : '?';
  const params = conn.params || '';
  const collected = [];
  let status = 0;
  let ms = 0;
  // SonarQube is paged via p=…; any other API is read in a single call.
  for (let page = 1; page <= (paged ? SONAR_MAX_PAGES : 1); page++) {
    const paging = paged ? `${params ? '&' : ''}ps=${SONAR_PAGE}&p=${page}` : '';
    const query = params || paging ? `${joiner}${params}${paging}` : '';
    const res = await httpRequest('GET', conn.url + query, auth);
    status = res.status;
    ms += res.ms;
    collected.push(...listAt(res.json, conn.listPath));
    if (!paged) break;
    const total = pick(res.json, 'paging.total') || pick(res.json, 'total') || 0;
    if (page * SONAR_PAGE >= total || collected.length >= limit) break;
  }
  return { items: collected.slice(0, limit), status, ms };
}

/** Fetch a source's items as plain objects: { items, status, ms }. */
async function fetchSourceItems(workspace, src, { limit = 2000 } = {}) {
  const auth = sourceAuthHeader(workspace, src);
  const conn = src.connect || {};
  if (src.type === 'azure-devops') return fetchAzure(workspace, conn, auth);
  if (src.type === 'mcp') return fetchMcp(workspace, conn, limit);
  return fetchHttpList(src, conn, auth, limit);
}

/**
 * Suggest a field type for a value path from all fetched items: { type, values? }.
 * Text that keeps repeating a handful of values (a status, a severity) is
 * offered as a choice with those values.
 */
function guessField(items, dotted) {
  const present = [];
  for (const item of items) {
    const v = pick(item, dotted);
    if (v !== null && v !== undefined && v !== '') present.push(v);
  }
  const type = present.length > 0 ? kinds.guessType(present[0]) : 'text';
  if (type !== 'text') return { type };
  const distinct = new Set();
  for (const v of present) {
    const text = asText(v).trim();
    if (text && text.length <= 40) distinct.add(text);
  }
  const looksLikeChoice = present.length >= 3 && distinct.size >= 2 && distinct.size <= 12 && distinct.size < present.length;
  return looksLikeChoice ? { type: 'choice', values: [...distinct].sort() } : { type };
}

/** Value of one mapped field for an item; a bare "{path}" keeps the raw value (booleans, lists, dates). */
function valueFor(field, tpl, item) {
  const bare = SINGLE_PLACEHOLDER.exec(String(tpl || '').trim());
  const raw = bare ? pick(item, bare[1]) : fillPlaceholders(tpl, item);
  if (field && field.type) return kinds.toValue(field, Array.isArray(raw) ? raw.map(asText) : raw);
  return bare ? asText(raw) : raw;
}

/** "Verbindung testen": report what the source delivers without creating anything. */
async function testSourceConnection(workspace, src) {
  const source = normalizeSourceEntry(src);
  const fetched = await fetchSourceItems(workspace, source, { limit: 500 });
  const items = fetched.items;
  const keys = items.length === 0 ? [] : flattenObjectKeys(items[0]).map((k) => Object.assign({}, k, guessField(items, k.path)));
  let unique = null;
  if (source.map.key) {
    const ids = items.map((item) => fillPlaceholders(source.map.key, item));
    unique = ids.every(Boolean) && new Set(ids).size === ids.length;
  }
  return { status: fetched.status, ms: fetched.ms, count: items.length, sample: items.slice(0, 5), keys, unique };
}

/* ─── configuration ─────────────────────────────────────────────────────── */

/** Keep only string-valued entries with a non-empty key (keys trimmed). */
function stringEntries(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (k && typeof v === 'string') out[String(k).trim()] = v;
  }
  return out;
}

function cleanTrigger(t) {
  return {
    mode: TRIGGERS.includes(t.mode) ? t.mode : 'manual',
    every: t.every === 'hourly' ? 'hourly' : 'daily',
    at: /^\d{2}:\d{2}$/.test(t.at || '') ? t.at : '08:00',
  };
}

function normalizeSourceEntry(input) {
  const s = input;
  if (!TYPES.includes(s.type)) throw new Error(`Unbekannte Art „${s.type}“.`);
  const type = s.type;
  const name = String(s.name || PRESETS[type].name).trim(); // preset name as fallback
  const auth = s.auth || {};
  for (const varName of [auth.tokenVar, auth.userVar, auth.passVar]) {
    if (varName && !ENV_NAME.test(varName)) {
      throw new Error(`„${varName}“: Namen in der .env nur mit Großbuchstaben, Ziffern und _ (z. B. SONAR_TOKEN).`);
    }
  }
  const map = s.map || {};
  return {
    id: slug(s.id || name),
    name,
    type,
    on: s.on !== false,
    kind: s.kind || '',
    trigger: cleanTrigger(s.trigger || {}),
    connect: Object.assign({}, s.connect || {}),
    auth: {
      mode: AUTH.includes(auth.mode) ? auth.mode : 'none',
      tokenVar: auth.tokenVar || '',
      userVar: auth.userVar || '',
      passVar: auth.passVar || '',
    },
    map: { key: map.key || '', title: map.title || '', fields: stringEntries(map.fields), parts: stringEntries(map.parts) },
    groupBy: s.groupBy || '',
    whenGone: s.whenGone !== false,
  };
}

function normalizeSourcesConfig(config) {
  const raw = config && Array.isArray(config.sources) ? config.sources : [];
  const seen = new Set();
  const list = raw.map((entry) => {
    const clean = normalizeSourceEntry(entry);
    if (seen.has(clean.id)) throw new Error(`Zwei Quellen heißen „${clean.name}“.`);
    seen.add(clean.id);
    return clean;
  });
  return { version: 2, sources: list };
}

function loadSourcesConfig(workspace) {
  let text;
  try {
    text = fs.readFileSync(sourcesConfigPath(workspace), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { version: 2, sources: [] };
    throw err;
  }
  return normalizeSourcesConfig(JSON.parse(text));
}

function storeSourcesConfig(workspace, cfg, { commit = false, push = false, message = '' } = {}) {
  const msg = message || 'trinity: ' + require('./i18n').commitMsg(workspace, 'sources');
  const tidy = normalizeSourcesConfig(cfg);
  const target = sourcesConfigPath(workspace);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(tidy, null, 2)}\n`, 'utf8');
  const committed = commit ? flows.commitChangedFiles(workspace, [target], msg, push) : {};
  return Object.assign({ config: tidy }, committed);
}

/** The .env names a source relies on and whether each has a value (never the value itself). */
function checkSourceEnv(workspace, src) {
  const auth = src.auth || {};
  let names = [];
  if (auth.mode === 'token') names = [auth.tokenVar];
  else if (auth.mode === 'basic') names = [auth.userVar, auth.passVar];
  return names.filter(Boolean).map((name) => ({ name, set: Boolean(lookupEnvVariable(workspace, name)) }));
}

/* ─── per-machine run state and scheduling ──────────────────────────────── */

function loadSyncState(workspace) {
  try { return JSON.parse(fs.readFileSync(syncStatePath(workspace), 'utf8')); } catch { return {}; }
}

function storeSyncState(workspace, state) {
  const target = syncStatePath(workspace);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(state, null, 2)}\n`);
}

function currentGitCommit(workspace) {
  try {
    return runSync('git', ['rev-parse', 'HEAD'], { cwd: workspace, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

/** Most recent daily slot (HH:MM) at or before `now`. */
function lastDailySlot(now, hhmm) {
  const [hours, minutes] = hhmm.split(':').map(Number);
  const slot = new Date(now);
  slot.setHours(hours, minutes, 0, 0);
  if (slot.getTime() > now.getTime()) slot.setDate(slot.getDate() - 1); // not reached yet today
  return slot;
}

/** Should the source run now? `reason` is 'open' (workbench opened) or 'tick' (timer). */
function isSourceDue(workspace, src, reason, now = new Date()) {
  if (Boolean(src.on) === false) return false;
  const previous = loadSyncState(workspace)[src.id] || {};
  const lastRun = previous.at ? new Date(previous.at) : null;
  const trigger = src.trigger;

  switch (trigger.mode) {
    case 'open':
      return reason === 'open' && (!lastRun || now - lastRun > ONE_HOUR);
    case 'pull': {
      const commit = currentGitCommit(workspace);
      return Boolean(commit) && commit !== previous.head;
    }
    case 'timed':
      if (!lastRun) return true;
      if (trigger.every === 'hourly') return now - lastRun >= ONE_HOUR;
      return lastRun < lastDailySlot(now, trigger.at);
    default:
      return false;
  }
}

/* ─── turning items into tasks ──────────────────────────────────────────── */

/** Set (or add) front-matter lines in a task file. */
function updateTaskFields(taskFile, values) {
  const text = fs.readFileSync(taskFile, 'utf8');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!fm) return;
  let header = fm[1];
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}: ${flows.headValue(value)}`;   // quoted where needed, e.g. a value containing „: “
    const existing = new RegExp(`^${name.replace(/[^\w-]/g, '')}:.*$`, 'm');
    header = existing.test(header) ? header.replace(existing, () => line) : `${header}\n${line}`;
  }
  const start = fm[0].indexOf('\n') + 1;
  const updated = text.slice(0, start) + header + text.slice(start + fm[1].length);
  fs.writeFileSync(taskFile, updated, 'utf8');
}

/** Render one section's content from the items of a task. */
function sectionContent(tpl, items) {
  const lines = items.map((item) => fillPlaceholders(tpl, item)).filter(Boolean);
  if (lines.length <= 1) return lines[0] || '…';
  const shown = lines.slice(0, 50).map((l) => `- ${l}`).join('\n');
  const rest = lines.length - 50;
  return rest > 0 ? `${shown}\n- … und ${rest} weitere` : shown;
}

/** Task body: the kind's sections in order, filled from the map where a template exists. */
function buildTaskBody(kind, mapping, items) {
  const templates = Object.entries(mapping.parts || {});
  const declared = kind ? kind.parts : templates.map(([name]) => name);
  const sameTitle = (a, b) => a.toLowerCase() === b.toLowerCase();
  const additional = templates
    .map(([name]) => name)
    .filter((name) => !declared.some((part) => sameTitle(kinds.partDisplayTitle(part), name)));

  const sections = [];
  for (const part of declared.concat(additional)) {
    const title = kinds.partDisplayTitle(part);
    const match = templates.find(([name]) => sameTitle(name, title) || name === part);
    let content;
    if (match) content = sectionContent(match[1], items);
    else content = part === 'tasks' ? '- [ ] …' : '…';
    sections.push(`${kinds.partHeading(kind, part)}${content}\n`);
  }
  return sections.join('\n');
}

/** Bucket items into units: one per key, or one per group value when `groupBy` is set. */
function unitsOf(src, items) {
  const units = new Map();
  const tpl = src.groupBy || src.map.key;
  for (const item of items) {
    const key = `${src.id}:${fillPlaceholders(tpl, item)}`;
    const bucket = units.get(key);
    if (bucket) bucket.push(item);
    else units.set(key, [item]);
  }
  return units;
}

/** Create the task for one unit; records choice values the kind does not know yet in `unknown`. */
function createFromUnit(workspace, src, kind, key, group, unknown) {
  const first = group[0];
  let title = fillPlaceholders(src.map.title, first);
  if (!title) title = fillPlaceholders(src.map.key, first);
  if (src.groupBy && group.length > 1) title += ` (${group.length}×)`;
  const task = flows.addNewTask(workspace, { title: title.slice(0, 200), kind: src.kind, body: buildTaskBody(kind, src.map, group) });

  const front = { source: key, sourceLink: src.id };
  for (const [fieldName, tpl] of Object.entries(src.map.fields)) {
    const id = slug(fieldName);
    const field = kind && kind.fields.find((f) => f.id === id);
    const value = valueFor(field, tpl, first);
    if (!value) continue;
    front[id || 'feld'] = value;
    if (!field || !kinds.WITH_VALUES.includes(field.type)) continue;
    for (const choice of value.split(', ')) {
      if (field.values.includes(choice)) continue;
      if (!unknown[field.id]) unknown[field.id] = new Set();
      unknown[field.id].add(choice);
    }
  }
  updateTaskFields(task.file, front);
  return task;
}

/** Move tasks whose item vanished from the source to the last step of their flow. */
function retireGone(workspace, src, wf, existing, units, done, touched) {
  for (const task of existing) {
    const origin = task.fields && task.fields.source;
    if (!origin || task.fields.sourceLink !== src.id || units.has(origin)) continue;
    if (!task.id || !task.flow) continue;
    const flow = wf.flows.find((f) => f.id === task.flow);
    if (!flow) continue;
    const finalFolder = flows.stepFolderName(flow.steps[flow.steps.length - 1]);
    if (task.step === finalFolder) continue;
    const moved = flows.moveTaskToStep(workspace, task.id, `${flow.id}/${finalFolder}`, { commit: false });
    done.push(task.id);
    touched.push(moved.dir, task.dir);
  }
}

async function syncSource(workspace, sourceId, { commit = true, push = false, fetcher } = {}) {
  const src = loadSourcesConfig(workspace).sources.find((s) => s.id === sourceId);
  if (!src) throw new Error(`Eine Quelle „${sourceId}“ gibt es nicht.`);
  if (!src.map.key) throw new Error('Kein Schlüssel festgelegt: Welches Feld macht einen Eintrag eindeutig?');

  const items = fetcher ? await fetcher(src) : (await fetchSourceItems(workspace, src)).items;
  const kind = kinds.lookupTaskType(workspace, src.kind);
  const wf = flows.loadWorkflowConfig(workspace);
  const existing = flows.scanAllTasks(workspace, wf);
  const known = new Set(existing.filter((t) => t.fields && t.fields.source).map((t) => t.fields.source));
  const units = unitsOf(src, items);

  const created = [];
  const done = [];
  const touched = [];
  // Choice values the source sends that the kind lacks (say, a new tracker status) get added to it.
  const unknown = {};

  for (const [unitKey, group] of units) {
    const key = unitKey;
    if (known.has(key)) continue;
    const task = createFromUnit(workspace, src, kind, key, group, unknown);
    created.push(task.id);
    touched.push(task.dir);
    known.add(key);
  }

  if (src.whenGone) retireGone(workspace, src, wf, existing, units, done, touched);

  const learned = Object.keys(unknown).length > 0;
  if (kind && !kind.builtin && learned) {
    const fields = kind.fields.map((f) => (unknown[f.id] ? Object.assign({}, f, { values: f.values.concat([...unknown[f.id]]) }) : f));
    kinds.storeTaskType(workspace, Object.assign({}, kind, { fields }), { previousId: kind.id });
    // CLAUDE.md and the other instruction files list the values as well.
    touched.push(kinds.taskTypeFilePath(workspace, kind.id), ...flows.updateInstructionFiles(workspace));
  }

  // creating or moving a task already rewrote taskboard.md (flows.addNewTask/moveTask), so it joins this commit
  if (created.length > 0 || done.length > 0) touched.push(require('./taskboard').file(workspace));

  const state = loadSyncState(workspace);
  const entry = { at: new Date().toISOString(), head: currentGitCommit(workspace), created: created.length, done: done.length, items: items.length };
  if (learned) {
    entry.added = {};
    for (const [id, set] of Object.entries(unknown)) entry.added[id] = [...set];
  }
  state[src.id] = entry;
  storeSyncState(workspace, state);

  let committed = {};
  if (commit && (created.length > 0 || done.length > 0)) {
    const msg = 'trinity: ' + require('./i18n').commitMsg(workspace, 'sources.fetched', { name: src.name, n: created.length, done: done.length });
    committed = flows.commitChangedFiles(workspace, touched, msg, push, 'sources');
  }
  return Object.assign({ source: src.id, created, done, items: items.length }, committed);
}

async function syncDueSources(workspace, reason, opts = {}) {
  const results = [];
  for (const src of loadSourcesConfig(workspace).sources) {
    if (!isSourceDue(workspace, src, reason)) continue;
    try {
      results.push(await syncSource(workspace, src.id, opts));
    } catch (err) {
      const state = loadSyncState(workspace);
      state[src.id] = Object.assign({}, state[src.id] || {}, { at: new Date().toISOString(), head: currentGitCommit(workspace), error: err.message });
      storeSyncState(workspace, state);
      results.push({ source: src.id, error: err.message });
    }
  }
  return results; // one entry per source that was due
}

/* ─── a task kind together with its source (Einstellungen › Aufgaben, AI task-types) ── */

/**
 * The source list after a kind is saved (`saved` = its id) or removed.
 * `source`: undefined leaves sources untouched, null drops the kind's source.
 * Returns null when nothing changes.
 */
function sourcesFor(workspace, { saved = null, previousId = null, removed = null, source } = {}) {
  const cfg = loadSourcesConfig(workspace);
  if (saved && source === undefined) return null;
  const dropped = saved ? [saved, previousId] : [removed];
  const remaining = cfg.sources.filter((s) => !dropped.includes(s.kind));
  const replacing = Boolean(saved && source);
  const next = replacing
    ? remaining.filter((s) => s.id !== source.id).concat([Object.assign({}, source, { kind: saved })])
    : remaining;
  if (!replacing && next.length === cfg.sources.length) return null;
  return Object.assign({}, cfg, { sources: next });
}

/**
 * Preview of saving a kind: { id, clean, files: [{ file, text?, removed? }] } —
 * its TYPE.md, the previous folder after a rename, sources.json and every
 * instruction file whose section would change. Throws like kinds.planKind.
 */
function planKind(workspace, kind, { previousId, source } = {}) {
  const plan = kinds.planKind(workspace, kind, { previousId });
  const kindsDir = kinds.taskTypesFolder(workspace);
  const files = [{ file: path.join(kindsDir, plan.id, 'TYPE.md'), text: kinds.taskTypeToText(plan.clean) }];
  const oldFolder = previousId ? path.join(kindsDir, previousId) : null;
  if (oldFolder && previousId !== plan.id && fs.existsSync(oldFolder)) files.push({ file: oldFolder, removed: true });
  if (sourcesFor(workspace, { saved: plan.id, previousId, source })) files.push({ file: sourcesConfigPath(workspace) });
  const listed = kinds.loadAllTaskTypes(workspace, { id: plan.id, clean: plan.clean, previousId });
  files.push(...flows.planInstructions(workspace, flows.loadWorkflowConfig(workspace), listed));
  return { id: plan.id, clean: plan.clean, files };
}

/** Paths a kind change touches, for a single commit. */
function touchedByKindChange(workspace) {
  const list = [kinds.taskTypesFolder(workspace)];
  if (fs.existsSync(sourcesConfigPath(workspace))) list.push(sourcesConfigPath(workspace));
  return list.concat(flows.updateInstructionFiles(workspace));
}

/** Save a kind along with its source; returns { saved, touched }. */
function saveKind(workspace, kind, { previousId, source } = {}) {
  const saved = kinds.storeTaskType(workspace, kind, { previousId });
  const next = sourcesFor(workspace, { saved: saved.id, previousId, source });
  if (next) storeSourcesConfig(workspace, next);
  return { saved, touched: touchedByKindChange(workspace) };
}

/** Delete a kind and the source attached to it. */
function removeKind(workspace, id) {
  kinds.deleteTaskType(workspace, id);
  const next = sourcesFor(workspace, { removed: id });
  if (next) storeSourcesConfig(workspace, next);
  return { touched: touchedByKindChange(workspace) };
}

module.exports = {
  planKind, saveKind, removeKind,
  PRESETS, TYPES, AUTH, TRIGGERS,
  normalizeSourcesConfig, normalizeSourceEntry, loadSourcesConfig, storeSourcesConfig, loadSyncState, checkSourceEnv,
  isSourceDue, testSourceConnection, syncSource, syncDueSources,
  fetchSourceItems, sourceAuthHeader, lookupEnvVariable, httpRequest,
  fillPlaceholders, flattenObjectKeys, sourcesConfigPath, buildTaskBody,
};
