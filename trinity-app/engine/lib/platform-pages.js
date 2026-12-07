'use strict';

/**
 * platform-pages — Projekt › Seiten in trinity-internal (T-DX9D step 4c, design entwicklung/design/seiten-internal.html,
 * docs/speicherort.md): the pages of any project the person sees, from two places.
 *   repo      the project's pages in its repo (trinity-memory/pages), read from the read copy of the repo (Thema F,
 *             lib/platform-repo.js materialize) with the same page engine as the workbench (lib/pages.js, databases.js)
 *   internal  the pages that live on the internal (A15, contract 1.46: listPages, getPage, listEntries)
 * Keys: "repo:<path>" and "internal:<page id>". Reading only — a person's own project is edited in the workbench itself
 * (components/PlatformPages.js shows the workbench page there); writing into other projects comes later.
 *
 *   list(root, id)       { ok, repo: [tree] | null, repoError, internal: [tree] | null, internalError, fromRepo }
 *   page(root, id, key)  { ok, source, key, title, kind, body, schema?, entries?, file?, by?, at?, fromRepo? }
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REPO_PATH = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

function pidOf(root, id) {
  const platform = require('./platform');
  return !id || id === 'local' ? platform.projectId(platform.local(root).repo) : String(id);
}

// the repo pages as a tree with keys repo:<path>
function repoTree(nodes) {
  return (nodes || []).filter(n => n.where === 'git').map(n => ({ key: 'repo:' + n.path, title: n.title, kind: n.kind || 'seite', children: repoTree(n.children) }));
}
// the internal pages (flat with parent) as a tree with keys internal:<id>
function internalTree(pages) {
  const by = new Map(), roots = [];
  for (const p of pages || []) by.set(p.id, { key: 'internal:' + p.id, title: p.title, kind: p.kind || 'seite', order: p.order, children: [] });
  for (const p of pages || []) { const n = by.get(p.id); const up = p.parent && by.get(p.parent); (up ? up.children : roots).push(n); }
  const sort = list => { list.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || String(a.title).localeCompare(String(b.title))); list.forEach(n => sort(n.children)); return list; };
  return sort(roots);
}
const errOf = r => (r && r.body && r.body.error) || (r && r.status ? 'http-' + r.status : 'unreachable');

async function list(root, id) {
  const pid = pidOf(root, id);
  if (!pid) return { ok: false, error: 'missing' };
  const out = { ok: true, repo: null, repoError: '', internal: null, internalError: '', fromRepo: null };
  try {
    const m = await require('./platform-repo').materialize(root, pid);
    if (m.ok) {
      out.repo = repoTree(await require('./pages').tree(m.dir));
      out.fromRepo = { branch: m.branch, commit: m.commit, at: m.readAt };
    } else out.repoError = m.error || 'x';
  } catch (e) { out.repoError = e.message || 'x'; }
  try {
    const r = await require('./platform').callAs(root, 'GET', `/projects/${pid}/pages`);
    if (r.status === 200 && r.body) out.internal = internalTree(r.body.pages);
    else out.internalError = errOf(r);
  } catch (e) { out.internalError = e.message || 'x'; }
  return out;
}

async function page(root, id, key) {
  const pid = pidOf(root, id);
  const [source, ...rest] = String(key || '').split(':'), ref = rest.join(':');
  if (!pid) return { ok: false, error: 'missing' };
  if (source === 'repo') {
    if (!REPO_PATH.test(ref)) return { ok: false, error: 'id' };
    const m = await require('./platform-repo').materialize(root, pid);
    if (!m.ok) return { ok: false, error: m.error || 'x' };
    const P = require('./pages'), D = require('./databases'), gid = 'git:' + ref;
    const r = await P.read(m.dir, gid);
    if (!r.ok) return r;
    const out = { ok: true, source, key, title: r.title, kind: r.kind || 'seite', body: r.body || '', file: r.file,
      children: (r.children || []).map(c => ({ key: 'repo:' + c.id.slice(4), title: c.title })), fromRepo: { branch: m.branch, commit: m.commit, at: m.readAt } };
    if (out.kind === 'datenbank') {
      const s = await D.schema(m.dir, gid), e = await D.entries(m.dir, gid);
      if (s.ok) out.schema = { fields: s.fields, views: s.views };
      if (e.ok) out.entries = e.entries;
    }
    return out;
  }
  if (source === 'internal') {
    if (!SLUG.test(ref)) return { ok: false, error: 'id' };
    const platform = require('./platform');
    const r = await platform.callAs(root, 'GET', `/projects/${pid}/pages/${ref}`);
    if (r.status !== 200 || !r.body) return { ok: false, error: errOf(r) };
    const p = r.body;
    const out = { ok: true, source, key, title: p.title, kind: p.kind || 'seite', body: p.body || '', by: p.by || null, at: p.at || '', viewers: p.viewers || [], editor: p.editor || null };
    if (out.kind === 'datenbank') {
      out.schema = p.schema || { fields: [], views: [] };
      const e = await platform.callAs(root, 'GET', `/projects/${pid}/pages/${ref}/entries`);
      out.entries = e.status === 200 && e.body ? (e.body.entries || []) : [];
    }
    return out;
  }
  return { ok: false, error: 'id' };
}

module.exports = { list, page, repoTree, internalTree };
