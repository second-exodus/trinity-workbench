'use strict';

/**
 * github-source.js — puzzles from GitHub (design entwicklung/design/puzzles-beschreibung.html, S3; contract 1.41).
 *
 *   read(root, url)            what lies at a GitHub address: a repo, a folder (…/tree/<ref>/<path>), a file in it
 *                              (…/blob/…), or a Marketplace page (github.com/marketplace/actions/<name>). → what it is
 *                              (a skill, a GitHub Action, a repo), its name, description, README, the licence, the
 *                              skills in it, the skill check, and what may be done: take (a free licence) or refer.
 *   take(root, url)            a skill with a free licence into the brain of this project: all its files, the licence
 *                              file along, source and licence in the head of the SKILL.md; the skill check first.
 *   refer(root, url, {topic})  a reference in the catalogue of the internal (POST /refs): a card that points to the source.
 *   refs / removeRef / decideRef   the references on the platform.
 *
 * Only public repos, read through the GitHub API (GITHUB_TOKEN from the environment when there is one, for the limit).
 * The files are read, never run. What is not a free licence the program knows is never copied: a licence file of
 * unknown words counts as unclear, and then only a reference is offered.
 */

const fs = require('node:fs');
const mkdirp = dir => fs.mkdirSync(dir, { recursive: true });
const path = require('node:path');
const { paths } = require('./paths.js');

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const LIMIT = { files: 80, file: 1024 * 1024, total: 8 * 1024 * 1024 };
// the first part of a github.com path that is GitHub's own page, not an owner
const RESERVED = new Set(['marketplace', 'features', 'open-source', 'resources', 'enterprise', 'solutions', 'security', 'about', 'pricing', 'topics',
  'sponsors', 'orgs', 'login', 'signup', 'settings', 'apps', 'collections', 'customer-stories', 'team', 'site', 'contact', 'readme', 'trending',
  'explore', 'why-github', 'partners', 'mobile', 'events', 'pulls', 'issues', 'notifications', 'codespaces', 'dashboard', 'new', 'organizations',
  'premium-support', 'education', 'copilot', 'home', 'newsroom', 'careers', 'search', 'sessions', 'account', 'users', 'git-guides', 'github-copilot']);
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;

/** A GitHub address → { owner, repo, ref, path } or { marketplace } or null. */
function parse(input) {
  let u;
  try { u = new URL(String(input || '').trim()); } catch { return null; }
  if (!/^(www\.)?github\.com$/i.test(u.hostname) || u.protocol !== 'https:') return null;
  const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'marketplace' && parts[1] === 'actions' && parts[2] && NAME.test(parts[2])) return { marketplace: parts[2] };
  if (parts.length < 2 || RESERVED.has(parts[0].toLowerCase()) || !NAME.test(parts[0]) || !NAME.test(parts[1])) return null;
  const repo = parts[1].replace(/\.git$/, '');
  if ((parts[2] === 'tree' || parts[2] === 'blob') && parts[3]) {
    let p = parts.slice(4).join('/');
    if (parts[2] === 'blob') p = p.split('/').slice(0, -1).join('/');   // a file: its folder
    return { owner: parts[0], repo, ref: parts[3], path: p };
  }
  return { owner: parts[0], repo, ref: '', path: '' };
}

// a licence text → its SPDX id, or '' when the words are not one the program knows
function licenseOf(text) {
  const t = String(text || '').slice(0, 20000);
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(t)) return 'AGPL-3.0';
  if (/GNU LESSER GENERAL PUBLIC LICENSE/i.test(t)) return /Version 2\.1/i.test(t) ? 'LGPL-2.1' : 'LGPL-3.0';
  if (/GNU GENERAL PUBLIC LICENSE/i.test(t)) return /Version 2,/i.test(t) ? 'GPL-2.0' : 'GPL-3.0';
  if (/Apache License,?\s+Version 2\.0/i.test(t)) return 'Apache-2.0';
  if (/Mozilla Public License,?\s+(v\.?|Version)\s*2\.0/i.test(t)) return 'MPL-2.0';
  if (/This is free and unencumbered software released into the public domain/i.test(t)) return 'Unlicense';
  if (/CC0 1\.0|Creative Commons Zero/i.test(t)) return 'CC0-1.0';
  if (/Creative Commons Attribution 4\.0/i.test(t) && !/NonCommercial|NoDerivatives/i.test(t)) return 'CC-BY-4.0';
  if (/Permission is hereby granted, free of charge/i.test(t)) return 'MIT';
  if (/Redistribution and use in source and binary forms/i.test(t)) return /Neither the name/i.test(t) ? 'BSD-3-Clause' : 'BSD-2-Clause';
  if (/Permission to use, copy, modify, and(\/or)? distribute this software for any purpose/i.test(t)) return 'ISC';
  return '';
}
const FREE = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MPL-2.0', 'Unlicense', 'CC0-1.0', 'CC-BY-4.0', '0BSD', 'Zlib', 'BSL-1.0']);
// copyleft: known and open, but copying it into a company's (often proprietary) project brings duties along — only a
// reference is offered (decided 2026-11-16)
const COPYLEFT = new Set(['GPL-2.0', 'GPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'AGPL-3.0']);
const spdx = id => String(id || '').replace(/-(only|or-later)$/, '');
const LICENSE_FILE = /^(LICEN[CS]E|COPYING)(\.(md|txt))?$/i;

function front(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '');
  const out = {};
  if (m) for (const l of m[1].split(/\r?\n/)) { const kv = /^([\w-]+):\s*(.*)$/.exec(l); if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim(); }
  return out;
}

/** The network, swappable for tests: opts.fetch, else the global one. */
function net(opts = {}) {
  const f = opts.fetch || globalThis.fetch;
  const token = process.env.GITHUB_TOKEN || '';
  const headers = { 'user-agent': 'trinity-workbench', accept: 'application/vnd.github+json', ...(token ? { authorization: 'Bearer ' + token } : {}) };
  async function api(p) {
    let r;
    try { r = await f(API + p, { headers }); } catch { throw Object.assign(new Error('unreachable'), { code: 'unreachable' }); }
    if (r.status === 404) throw Object.assign(new Error('not-found'), { code: 'not-found' });
    if (r.status === 403 || r.status === 429) throw Object.assign(new Error('rate-limit'), { code: 'rate-limit' });
    if (!r.ok) throw Object.assign(new Error('github ' + r.status), { code: 'unreachable' });
    return r.json();
  }
  async function raw(owner, repo, sha, p) {
    let r;
    try { r = await f(`${RAW}/${owner}/${repo}/${sha}/${p.split('/').map(encodeURIComponent).join('/')}`, { headers: { 'user-agent': headers['user-agent'] } }); } catch { throw Object.assign(new Error('unreachable'), { code: 'unreachable' }); }
    if (!r.ok) throw Object.assign(new Error('raw ' + r.status), { code: r.status === 404 ? 'not-found' : 'unreachable' });
    return Buffer.from(await r.arrayBuffer());
  }
  async function page(url) {
    let r;
    try { r = await f(url, { headers: { 'user-agent': headers['user-agent'] } }); } catch { throw Object.assign(new Error('unreachable'), { code: 'unreachable' }); }
    if (r.status === 404) throw Object.assign(new Error('not-found'), { code: 'not-found' });
    if (!r.ok) throw Object.assign(new Error('page ' + r.status), { code: 'unreachable' });
    return r.text();
  }
  return { api, raw, page };
}

// a Marketplace page names its repo in its links: the one named most often that is not GitHub's own page
async function repoOfMarketplace(n, slug) {
  const html = await n.page('https://github.com/marketplace/actions/' + encodeURIComponent(slug));
  const count = new Map();
  for (const m of html.matchAll(/href="(?:https:\/\/github\.com)?\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?"/g)) {
    if (RESERVED.has(m[1].toLowerCase())) continue;
    const k = m[1] + '/' + m[2];
    count.set(k, (count.get(k) || 0) + 1);
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!best) throw Object.assign(new Error('not-found'), { code: 'not-found' });
  const [owner, repo] = best[0].split('/');
  return { owner, repo, ref: '', path: '' };
}

const folderUrl = (owner, repo, sha, p) => `https://github.com/${owner}/${repo}/tree/${sha}${p ? '/' + p.split('/').map(encodeURIComponent).join('/') : ''}`;

/** The skill check on files read from GitHub (lib/puzzle-import.js), with the key scan of the platform. */
function checkFiles(files) {
  const pi = require('./puzzle-import');
  const scan = require(path.join(__dirname, '..', '..', 'plattform-vertrag', 'inhalt-pruefen.js'));
  const texts = files.filter(f => f.text !== null);
  const r = pi.checkTexts({ text: (texts.find(f => f.path === 'SKILL.md') || {}).text || '', files: texts.map(f => ({ path: f.path, text: f.text })) });
  const found = texts.flatMap(f => scan.scanText(f.path, f.text));
  const secrets = found.filter(x => x.level === 'secret');
  const risky = found.filter(x => x.level === 'risky');
  const result = secrets.length || r.result === 'stop' ? 'stop' : r.result;
  return { result, secrets: secrets.length, notes: r.checks.filter(c => c.ok === 'n' || c.ok === 'w').length + risky.length, checks: r.checks, findings: found.slice(0, 20).map(x => ({ file: x.file, line: x.line, rule: x.rule, level: x.level })) };
}

/** What lies at the address. Never throws: { ok: false, error } for an address that is none, not found, the limit. */
async function read(root, url, opts = {}) {
  const n = net(opts);
  let at = parse(url);
  if (!at) return { ok: false, error: 'invalid-url' };
  try {
    if (at.marketplace) at = await repoOfMarketplace(n, at.marketplace);
    const repo = await n.api(`/repos/${at.owner}/${at.repo}`);
    if (repo.private) return { ok: false, error: 'not-found' };
    const ref = at.ref || repo.default_branch || 'main';
    const sha = (await n.api(`/repos/${at.owner}/${at.repo}/commits/${encodeURIComponent(ref)}`)).sha;
    const tree = await n.api(`/repos/${at.owner}/${at.repo}/git/trees/${sha}?recursive=1`);
    const all = (tree.tree || []).filter(x => x.type === 'blob');
    const base = at.path.replace(/^\/+|\/+$/g, '');
    const inside = p => (base ? p.startsWith(base + '/') : true);
    const rel = p => (base ? p.slice(base.length + 1) : p);
    const here = all.filter(x => inside(x.path));
    if (base && !here.length) return { ok: false, error: 'not-found' };
    const top = here.filter(x => !rel(x.path).includes('/')).map(x => rel(x.path));
    const has = re => top.find(f => re.test(f));
    // what it is: a skill (SKILL.md), a GitHub Action (action.yml), else a repo or folder
    const kind = has(/^SKILL\.md$/) ? 'skill' : has(/^action\.ya?ml$/i) ? 'action' : 'repo';
    // the skills below (another address to read each)
    const skills = kind === 'skill' ? [] : here.filter(x => /(^|\/)SKILL\.md$/.test(x.path)).map(x => x.path.split('/').slice(0, -1).join('/'))
      .slice(0, 30).map(p => ({ name: p.split('/').pop(), path: p, url: folderUrl(at.owner, at.repo, sha, p) }));
    const textOf = async p => (await n.raw(at.owner, at.repo, sha, p)).toString('utf8');
    const main = kind === 'skill' ? await textOf((base ? base + '/' : '') + 'SKILL.md') : '';
    const fm = front(main);
    // the licence: a file in the folder, the head of the SKILL.md, the repo's
    const licFile = has(LICENSE_FILE);
    let license = null;
    if (licFile) {
      const id = licenseOf(await textOf((base ? base + '/' : '') + licFile));
      license = { id, name: id || licFile, from: 'folder', file: (base ? base + '/' : '') + licFile };
    } else if (repo.license && repo.license.spdx_id && repo.license.spdx_id !== 'NOASSERTION') {
      const rootFile = all.find(x => !x.path.includes('/') && LICENSE_FILE.test(x.path));
      license = { id: repo.license.spdx_id, name: repo.license.name || repo.license.spdx_id, from: 'repo', file: rootFile ? rootFile.path : '' };
    } else if (fm.license) {
      license = { id: licenseOf(fm.license) || (FREE.has(spdx(fm.license)) || COPYLEFT.has(spdx(fm.license)) ? fm.license : ''), name: fm.license.slice(0, 100), from: 'head', file: '' };
    } else if (repo.license) {
      const rootFile = all.find(x => !x.path.includes('/') && LICENSE_FILE.test(x.path));
      if (rootFile) { const id = licenseOf(await textOf(rootFile.path)); license = { id, name: id || rootFile.path, from: 'repo', file: rootFile.path }; }
    }
    const free = !!(license && FREE.has(spdx(license.id)));
    const copyleft = !!(license && COPYLEFT.has(spdx(license.id)));
    const readme = has(/^README\.md$/i);
    let check = null;
    if (kind === 'skill') {
      const files = await Promise.all(here.slice(0, LIMIT.files).map(async x => {
        const big = (x.size || 0) > LIMIT.file;
        const text = big || !/\.(md|txt|sh|bash|ps1|psm1|bat|cmd|js|mjs|cjs|ts|py|rb|json|ya?ml|toml)$/i.test(x.path) ? null : await textOf(x.path);
        return { path: rel(x.path), text };
      }));
      check = checkFiles(files);
    }
    const name = kind === 'skill' ? (fm.name || (base.split('/').pop() || at.repo)) : base ? base.split('/').pop() : at.repo;
    const description = kind === 'skill' ? (fm.description || '') : (repo.description || '');
    const size = here.reduce((s, x) => s + (x.size || 0), 0);
    const tooBig = here.length > LIMIT.files || size > LIMIT.total;
    const may = kind === 'skill' && free && check.result !== 'stop' && !tooBig ? 'take' : 'refer';
    return {
      ok: true, kind, name: String(name).slice(0, 120), description: String(description).replace(/\s+/g, ' ').trim().slice(0, 500),
      owner: at.owner, repo: at.repo, path: base, sha, url: folderUrl(at.owner, at.repo, sha, base),
      source: base ? `https://github.com/${at.owner}/${at.repo}/tree/${encodeURIComponent(ref)}/${base}` : `https://github.com/${at.owner}/${at.repo}`,
      readme: !!readme, license, free, copyleft, check, skills, files: here.length, size, tooBig, may,
    };
  } catch (e) {
    return { ok: false, error: e.code || 'unreachable' };
  }
}

// the head of a SKILL.md with these keys set (name, source, license); the rest stays
function setHead(text, keys) {
  const t = String(text || '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*\n?/.exec(t);
  const lines = m ? m[1].split('\n') : [];
  for (const [k, v] of Object.entries(keys)) {
    const line = `${k}: ${/[:#]\s|^[[\]{}>|*&!%@`'"-]/.test(v) ? JSON.stringify(v) : v}`;
    const i = lines.findIndex(l => new RegExp('^' + k + '\\s*:').test(l));
    if (i >= 0) { let j = i + 1; while (j < lines.length && /^\s/.test(lines[j])) j++; lines.splice(i, j - i, line); } else lines.push(line);
  }
  return `---\n${lines.join('\n')}\n---\n` + (m ? t.slice(m[0].length) : '\n' + t);
}

/** A skill with a free licence into the brain. → { ok, name, path, committed } or { ok: false, error } */
async function take(root, url, opts = {}) {
  const r = await read(root, url, opts);
  if (!r.ok) return r;
  if (r.kind !== 'skill') return { ok: false, error: 'not-skill' };
  if (!r.free) return { ok: false, error: r.copyleft ? 'copyleft' : 'no-license' };
  if (r.check.result === 'stop') return { ok: false, error: 'stop', check: r.check };
  if (r.tooBig) return { ok: false, error: 'too-big' };
  const n = net(opts);
  const pi = require('./puzzle-import');
  const target = pi.targetOf(root, r.name);
  const p = paths(root);
  const to = path.join(p.skillsDir, target);
  if (fs.existsSync(to)) return { ok: false, error: 'exists', name: target };
  const tree = await n.api(`/repos/${r.owner}/${r.repo}/git/trees/${r.sha}?recursive=1`).catch(() => null);
  const blobs = ((tree && tree.tree) || []).filter(x => x.type === 'blob' && (r.path ? x.path.startsWith(r.path + '/') : true));
  const got = [];
  try {
    for (const x of blobs) got.push({ rel: r.path ? x.path.slice(r.path.length + 1) : x.path, buf: await n.raw(r.owner, r.repo, r.sha, x.path) });
    // the licence of the repo goes along when the folder has none of its own
    if (r.license.from === 'repo' && r.license.file && !got.some(g => LICENSE_FILE.test(g.rel))) got.push({ rel: r.license.file.split('/').pop(), buf: await n.raw(r.owner, r.repo, r.sha, r.license.file) });
  } catch (e) { return { ok: false, error: e.code || 'unreachable' }; }
  mkdirp(to);
  for (const g of got) {
    const dst = path.join(to, ...g.rel.split('/'));
    if (!dst.startsWith(to + path.sep)) continue;
    mkdirp(path.dirname(dst));
    if (g.rel === 'SKILL.md') fs.writeFileSync(dst, setHead(g.buf.toString('utf8'), { name: target, source: r.url, license: r.license.id }), 'utf8');
    else fs.writeFileSync(dst, g.buf);
  }
  // the AI systems' copy and the pointer files, as when a skill is imported (lib/puzzle-import.js)
  if (opts.sync !== false) { try { await require('./orchestrate').runScript(root, 'sync-skills', []); } catch { /* the next sync fixes it */ } }
  let pointers = [];
  try { pointers = [...(require('./pointers').apply(root).touched || []), path.join(root, '.zeiger.json')]; } catch { pointers = []; }
  let committed = false;
  if (opts.commit !== false) {
    try {
      const host = p.host;
      const c = require('./flows').commitChangedFiles(root, [to, ...pointers, path.join(host, '.claude', 'skills', target), path.join(host, '.github', 'skills', target)], 'trinity: ' + require('./i18n').commitMsg(root, 'gh.take', { name: target, from: `${r.owner}/${r.repo}` }), false);
      committed = !!(c && c.committed);
    } catch { committed = false; }
  }
  try { require('./skills').forget && require('./skills').forget(root); } catch { /* the list reads anew */ }
  return { ok: true, name: target, path: path.relative(p.host, to).split(path.sep).join('/'), license: r.license.id, source: r.url, committed };
}

/** A reference in the catalogue of the internal (contract 1.41 createRef). */
async function refer(root, url, { topic = '', ...opts } = {}) {
  const r = await read(root, url, opts);
  if (!r.ok) return r;
  if (!topic) return { ok: false, error: 'topic' };
  const platform = require('./platform');
  const what = { skill: 'Skill', action: 'GitHub Action', repo: 'Repo' }[r.kind];
  const body = { url: r.source, name: r.name, topic: String(topic), ...(r.description ? { description: r.description } : {}), owner: r.owner, license: r.license ? r.license.name : '', what };
  const res = await platform.callAs(root, 'POST', '/refs', body).catch(() => ({ status: 0 }));
  if (res.status === 201) return { ok: true, ref: res.body };
  return { ok: false, error: (res.body && res.body.error) || (res.status ? 'server-' + res.status : 'unreachable') };
}

async function refs(root, query = {}) {
  const platform = require('./platform');
  if (!platform.connection(root).url) return { refs: [] };
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v)).toString();
  const r = await platform.callAs(root, 'GET', '/refs' + (qs ? '?' + qs : '')).catch(() => ({ status: 0 }));
  return r.status === 200 ? { refs: r.body.refs } : { refs: [], error: r.status ? 'server-' + r.status : 'unreachable' };
}
async function removeRef(root, id) {
  const r = await require('./platform').callAs(root, 'DELETE', '/refs/' + encodeURIComponent(String(id))).catch(() => ({ status: 0 }));
  return r.status === 200 ? { ok: true } : { ok: false, error: (r.body && r.body.error) || 'unreachable' };
}
async function decideRef(root, id, accept) {
  const r = await require('./platform').callAs(root, 'POST', '/refs/' + encodeURIComponent(String(id)) + '/decide', { accept: accept === true }).catch(() => ({ status: 0 }));
  return r.status === 200 ? { ok: true, ref: r.body.ref || null } : { ok: false, error: (r.body && r.body.error) || 'unreachable' };
}

module.exports = { parse, licenseOf, read, take, refer, refs, removeRef, decideRef, setHead, FREE, COPYLEFT };
