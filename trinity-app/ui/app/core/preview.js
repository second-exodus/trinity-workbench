import { reactive } from 'vue';

/**
 * The preview beside Trinity's chat (design entwicklung/design/live-vorschau.html, 2026-12-03): like Claude, a page
 * she writes opens on the right, live while she writes and with every version she wrote; the same column can show
 * the project's running app (a dev server on localhost).
 *
 * Pages are not stored anywhere of their own: they are the ```html blocks of her answers in the open chat. A block
 * names its file after the language (```html startseite.html); without a name it takes the page's <title>. The same
 * name again is the next version of that page. „In den Artifacts ablegen“ puts one into the library.
 *
 *   open    the column is shown (only in the big chat; the small window opens the big one)
 *   mode    'pages' | 'canvas' (all pages side by side, components/LiveCanvas.js) | 'app'
 *   name    the page shown ('' = the latest)          ver   its version (-1 = the latest)
 *   view    'preview' | 'code'                         big   the column covers the chat
 *   width   its width in px (0 = the default), kept in the browser
 *   url     the app's address, kept in the browser     hist / at   the addresses typed, for back and forward
 *   live    while she writes: { name, html } of the page that is coming (shown every half second)
 *   picked  the person chose the view while she writes (then it stays)
 */
const WIDTH = 'trinity.preview.width', URL_KEY = 'trinity.preview.url';
const kept = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
export const preview = reactive({
  open: false, mode: 'pages', name: '', ver: -1, view: 'preview', big: false,
  width: Number(kept(WIDTH, 0)) || 0, url: kept(URL_KEY, 'http://localhost:5173/'), hist: [], at: -1,
  live: null, picked: false, frame: 0,
});
/** The big chat hands its send here while it is open, for the canvas's instructions (LiveCanvas). */
// the canvas (LiveCanvas) and the chat: what is chosen on the canvas shows as a chip at the chat's field (ref: { label,
// page }); wrap(q) puts what Trinity needs around the question (the page, the element, the notes) and lets the choice go
export const canvasAsk = reactive({ ref: null, wrap: null, drop: null });
export function keepWidth(px) { preview.width = Math.round(px); try { localStorage.setItem(WIDTH, String(preview.width)); } catch { /* not kept */ } }

// a block is a page when it is a whole document or has a name; a few lines of markup stay a code block
// (?![\s\S]) is the end of the text; $ would be the end of every line here (m)
const FENCE = /^[ \t]*```[ \t]*html?(?:[ \t]+([^\s`]+))?[^\n]*\n([\s\S]*?)(?:\n[ \t]*```[ \t]*(?:\n|(?![\s\S]))|(?![\s\S]))/gim;
const isPage = (name, html) => !!name || /<(!doctype|html|body|head)\b/i.test(html) || html.length > 600;
const titleOf = html => ((/<title[^>]*>([^<]{1,80})<\/title>/i.exec(html) || [])[1] || '').trim();
const fileName = s => String(s || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').toLowerCase().replace(/^-+|-+$/g, '').slice(0, 60);
/** The pages of one answer, in order: [{ name, html, done }] (done: the block is closed; the last one may still be coming). */
export function blocksOf(text) {
  const out = [];
  FENCE.lastIndex = 0;
  let m, n = 0;
  while ((m = FENCE.exec(String(text || '')))) {
    const html = m[2] || '';
    const named = fileName(m[1]);
    n++;
    if (!isPage(named, html)) continue;
    const done = /\n[ \t]*```[ \t]*(\n|$)/.test(m[0]);
    let name = named || fileName(titleOf(html)) || 'seite-' + n;
    if (!/\.html?$/.test(name)) name += '.html';
    out.push({ name, html, done });
  }
  return out;
}
/** The pages of a chat: [{ name, versions: [{ html, at, msg }] }], the one written last first. */
export function pagesOf(messages) {
  const by = new Map();
  for (const m of messages || []) {
    if (m.role !== 'assistant' || !m.content) continue;
    for (const b of blocksOf(m.content)) {
      if (!b.done) continue;
      const p = by.get(b.name) || { name: b.name, versions: [], last: '' };
      if (!p.versions.length || p.versions[p.versions.length - 1].html !== b.html) p.versions.push({ html: b.html, at: m.at || '', msg: m });
      p.last = m.at || p.last;
      by.delete(b.name); by.set(b.name, p);
    }
  }
  return [...by.values()].reverse();
}

export function showPage(name, ver = -1) {
  // on the canvas the page's frame comes into view instead
  Object.assign(preview, { open: true, mode: preview.open && preview.mode === 'canvas' ? 'canvas' : 'pages', name, ver, picked: false });
  if (!preview.live) preview.view = 'preview';
}
export function showCanvas() { Object.assign(preview, { open: true, mode: 'canvas' }); }
export function showApp() { Object.assign(preview, { open: true, mode: 'app' }); if (preview.at < 0) go(preview.url); }
export function closePreview() { preview.open = false; preview.big = false; }

// the app: only an address on this computer (localhost, 127.0.0.1, [::1]) and never the workbench itself
export function appUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) s = 'localhost:' + s;
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  let u; try { u = new URL(s); } catch { return null; }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return null;
  if (u.origin === location.origin) return null;
  return u.href;
}
export function go(raw) {
  const u = appUrl(raw);
  if (!u) return false;
  preview.hist = [...preview.hist.slice(0, preview.at + 1), u];
  preview.at = preview.hist.length - 1;
  preview.url = u; preview.frame++;
  try { localStorage.setItem(URL_KEY, u); } catch { /* not kept */ }
  return true;
}
export function step(by) {
  const at = preview.at + by;
  if (at < 0 || at >= preview.hist.length) return;
  preview.at = at; preview.url = preview.hist[at]; preview.frame++;
}

// a page in its frame: its own scripts run, nothing reaches the network but styles, fonts, pictures and scripts from
// https (as pages from Claude load Google Fonts or a library), no fetch, no form, no other origin than its own (none)
const CSP = "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src 'none'; form-action 'none'; base-uri 'none'";
export function framed(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP}">`;
  const s = String(html || '');
  if (/<head[^>]*>/i.test(s)) return s.replace(/<head[^>]*>/i, h => h + meta);
  if (/<html[^>]*>/i.test(s)) return s.replace(/<html[^>]*>/i, h => h + '<head>' + meta + '</head>');
  return meta + s;
}
/** A tab of its own for a page: a small page holding it in the same closed frame (never the workbench's own origin). */
export function openInTab(name, html) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const wrap = `<!doctype html><meta charset="utf-8"><title>${esc(name)}</title><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style><iframe sandbox="allow-scripts" srcdoc="${esc(framed(html))}"></iframe>`;
  const url = URL.createObjectURL(new Blob([wrap], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
