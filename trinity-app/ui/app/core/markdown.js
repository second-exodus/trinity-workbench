/**
 * A small, safe Markdown renderer for the app (task files, Brain, Trinity's chat, a puzzle's README). No library, no
 * raw HTML from the text: everything is escaped first; only a few harmless tags come back (br, kbd, sub, sup, b, i,
 * em, strong, del, details, summary — without attributes).
 *
 * Blocks: headings (# … ######), paragraphs, lists (bulleted, numbered, nested by indent, task lists), tables (with
 * column alignment :--- :---: ---:, \| inside a cell), fenced code (``` and ~~~, with language), quotes over several
 * lines with GitHub/Azure alerts (> [!NOTE] TIP IMPORTANT WARNING CAUTION), rules, <details>/<summary>.
 * A ```mermaid block is not drawn: it stays its text, in a frame with a caption that says so (markdown.mermaid). Drawing it
 * needs the Mermaid library (some MB, or a server on the web); the workbench works without network and keeps its
 * vendor folder small, so the diagram is shown as what it is (docs/projekt-doku.md › Mermaid).
 * Inline: **bold** __bold__ *italic* _italic_ ***both*** ~~struck~~ `code` [links](…) ![pictures](…).
 *
 *   opts.base   the folder of the file, so relative pictures and links resolve (Memory › Assets)
 *   opts.chat   Trinity's answers: pictures from the web, videos, audio, file cards, a lone address as a card;
 *               every line stays a line (as she wrote it)
 *   opts.doc    a document read like on GitHub or Azure DevOps (a README): lines of a paragraph run together, web links
 *               and bare addresses are links, pictures from the web show
 * Nothing in the text runs: no attributes, no scripts, links only http(s) or files of the project.
 */
// a relative path in a Markdown file, resolved against the file's folder (../ and ./ allowed, never above the project)
export function resolveRel(base, p) {
  const out = String(base || '').split('/').filter(Boolean);
  for (const seg of String(p).split('/')) { if (seg === '..') out.pop(); else if (seg && seg !== '.') out.push(seg); }
  return out.join('/');
}

const ALERTS = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };
// the module has no texts of its own: the app hands it its translator (main.js), a test or another page goes without
let translate = null;
export function setMdTranslator(fn) { translate = typeof fn === 'function' ? fn : null; }
const label = (key, fallback) => { const v = translate ? translate(key) : ''; return v && v !== key ? v : fallback; };
const SAFE_TAGS = /&lt;(\/?)(kbd|sub|sup|b|i|em|strong|del|br)\s*\/?&gt;/gi;

export function mdToHtml(src, opts = {}) {
  const web = !!(opts.chat || opts.doc);
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fileUrl = p => '/api/assets/file?path=' + encodeURIComponent(resolveRel(opts.base, p.replace(/&amp;/g, '&')));
  // opts.chat (Trinity's answers): pictures from the web too, videos and audio with a player, files to open
  const kind = p => { const e = (String(p).split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
    return /^(mp4|webm|mov)$/.test(e) ? 'video' : /^(mp3|m4a|wav|ogg|oga|flac)$/.test(e) ? 'audio' : /^(png|jpe?g|gif|webp|svg|avif)$/.test(e) ? 'image' : e ? 'file' : ''; };
  const name = p => decodeURIComponent(String(p).split(/[?#]/)[0].split('/').pop() || p);
  const media = (alt, src, k) => k === 'video' ? `<video class="md-media md-video" src="${src}" controls preload="metadata" title="${alt}"></video>`
    : k === 'audio' ? `<span class="md-media md-audio"><audio src="${src}" controls preload="metadata"></audio><small>${alt || name(src)}</small></span>`
    : `<img class="md-img${opts.chat ? ' md-media' : ''}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer" src="${src}" data-stage="image">`;
  const img = (alt, p) => {
    const isWeb = /^https?:\/\//.test(p);
    if (isWeb && !web) return `<span class="md-link" title="${p}">${alt || p}</span>`;
    return media(alt, isWeb ? p : fileUrl(p), opts.chat ? (kind(p) || 'image') : 'image');
  };
  const link = (txt, p) => {
    if (/^https?:\/\//.test(p)) return web || !opts.plainLinks ? `<a class="md-a" href="${p}" target="_blank" rel="noopener noreferrer">${txt}</a>` : `<span class="md-link" title="${p}">${txt}</span>`;
    if (/^#[\w-]+$/.test(p)) return `<span class="md-link" title="${p}">${txt}</span>`;
    // a file of the project: data-path lets the chat show a text file in the editor instead of downloading it
    if (opts.chat && kind(p) === 'file') return `<a class="md-file" href="${fileUrl(p)}" data-path="${esc(resolveRel(opts.base, p.replace(/&amp;/g, '&')))}" target="_blank" rel="noopener"><i aria-hidden="true">${esc(kind(p) && (String(p).match(/\.([a-z0-9]+)$/i) || [, ''])[1].toUpperCase().slice(0, 4))}</i><span>${txt}</span></a>`;
    if (opts.chat && kind(p)) return media(txt, fileUrl(p), kind(p));
    return `<span class="md-link" title="${p}">${txt}</span>`;
  };
  // a line that is only a web address: a card with its host and path (chat)
  const card = u => { let h = u, rest = ''; try { const x = new URL(u.replace(/&amp;/g, '&')); h = x.host; rest = (x.pathname + x.search).replace(/\/$/, ''); } catch { /* shown as is */ }
    return `<a class="md-linkcard" href="${u}" target="_blank" rel="noopener noreferrer"><b>${esc(h)}</b><span>${esc(rest) || '/'}</span></a>`; };
  // a path of the project written as code (`notizen\Notiz.txt`, how an AI often names a file it wrote): in the chat
  // it becomes the same file card as a link, so it can be opened; absolute paths and web addresses stay code
  const isPath = c => /^(?:\.[\\/])?[\w.-]+(?:[\\/][\w. -]+)*\.[a-z0-9]{1,8}$/i.test(c) && /[\\/]/.test(c) && !/^[a-z]:/i.test(c);
  const inline = s => {
    const codes = [];
    // inline code first, kept aside, so nothing inside it turns into bold or links
    let h = esc(s).replace(/`([^`]+)`/g, (m, c) => { codes.push(opts.chat && isPath(c) ? link(c, c.replace(/\\/g, '/')) : `<code>${c}</code>`); return `\u0000${codes.length - 1}\u0000`; });
    h = h
      .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, alt, p) => img(alt, p))
      .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, txt, p) => link(txt, p))
      .replace(/\*\*\*([^*]+)\*\*\*/g, '<b><i>$1</i></b>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^\w])__([^_]+)__(?!\w)/g, '$1<b>$2</b>')
      .replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, '$1<i>$2</i>')
      .replace(/(^|[^\w])_([^_\s](?:[^_]*[^_\s])?)_(?!\w)/g, '$1<i>$2</i>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>')
      .replace(SAFE_TAGS, (m, close, tag) => (tag.toLowerCase() === 'br' ? '<br>' : `<${close}${tag.toLowerCase()}>`));
    // bare web addresses become links (chat, documents); not inside a tag or code
    if (web) h = h.replace(/(^|[\s(])(https?:\/\/[^\s<)"]+)/g, (m, pre, u) => {
      const k = kind(u);
      return pre + (opts.chat && (k === 'image' || k === 'video' || k === 'audio') ? media('', u, k) : `<a class="md-a" href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
    });
    return h.replace(/\u0000(\d+)\u0000/g, (m, i) => codes[Number(i)]);
  };

  // front matter and HTML comments (Trinity's markers like <!-- trinity:contents -->) are not shown
  const text = String(src || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/<!--[\s\S]*?-->/g, '');
  const lines = text.split(/\r?\n/);
  const out = [];

  // ── a table: "| a | b |" rows, the "|---|:---:|" line under the head says how each column aligns ──
  const cells = row => row.trim().replace(/\\\|/g, '\u0001').replace(/^\||\|$/g, '').split('|').map(c => c.trim().replace(/\u0001/g, '|'));
  function table(rows) {
    const sep = rows.findIndex(r => /^\s*\|?\s*:?-{2,}/.test(r));
    const head = sep === 1 ? cells(rows[0]) : null;
    const align = sep >= 0 ? cells(rows[sep]).map(c => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : '')) : [];
    const st = i => (align[i] ? ` style="text-align:${align[i]}"` : '');
    const body = rows.filter((r, i) => i !== sep && !(head && i === 0)).map(cells);
    return '<table class="md-table">' + (head ? `<thead><tr>${head.map((c, i) => `<th${st(i)}>${inline(c)}</th>`).join('')}</tr></thead>` : '')
      + `<tbody>${body.map(r => `<tr>${r.map((c, i) => `<td${st(i)}>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  // ── lists, nested by indent: bulleted, numbered, tasks ──
  const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  function list(items) {
    const html = [], stack = [];
    const open = (type, start) => { html.push(type === 'ol' ? `<ol class="md-ol"${start > 1 ? ` start="${start}"` : ''}>` : '<ul class="md-ul">'); };
    for (const it of items) {
      while (stack.length && it.indent < stack[stack.length - 1].indent) { html.push(`</li></${stack.pop().type}>`); }
      const top = stack[stack.length - 1];
      if (!top || it.indent > top.indent) { stack.push({ indent: it.indent, type: it.type }); open(it.type, it.num); }
      else { html.push('</li>'); if (top.type !== it.type) { html.push(`</${top.type}>`); stack.pop(); stack.push({ indent: it.indent, type: it.type }); open(it.type, it.num); } }
      const cb = /^\[( |x|X)\]\s+(.*)$/.exec(it.text);
      if (cb) html.push(`<li class="md-task${cb[1] === ' ' ? '' : ' on'}"><i></i><span>${inline(cb[2])}</span>`);
      else html.push(`<li>${inline(it.text)}`);
    }
    while (stack.length) html.push(`</li></${stack.pop().type}>`);
    // a list of only tasks keeps its old look (md-check)
    const all = html.join('');
    return items.every(i => /^\[( |x|X)\]\s/.test(i.text)) && items.every(i => i.indent === items[0].indent) ? all.replace('<ul class="md-ul">', '<ul class="md-ul md-check">') : all;
  }

  let i = 0;
  const blankOrBlock = l => !l.trim() || /^\s*(```|~~~)/.test(l) || /^#{1,6}\s/.test(l) || /^\s*>/.test(l) || ITEM.test(l) || /^\s*\|.*\|\s*$/.test(l) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(l) || /^\s*<\/?(details|summary)\b/i.test(l);
  while (i < lines.length) {
    const raw = lines[i];
    // fenced code (``` or ~~~), a ```karte <name> block is a card in the chat
    const fence = /^\s*(```|~~~)(.*)$/.exec(raw);
    if (fence) {
      const mark = fence[1], w = fence[2].trim().split(/\s+/);
      const lang = (w[0] || '').slice(0, 24);
      const cardName = /^(karte|card)$/i.test(lang) ? (w[1] || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) : '';
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(mark)) code.push(lines[i++]);
      i++;
      // a Mermaid diagram: its text, labelled, never drawn (see the head of this file)
      if (/^mermaid$/i.test(lang)) { out.push(`<figure class="md-diagram" data-lang="mermaid"><figcaption>${esc(label('markdown.mermaid', 'Mermaid'))}</figcaption><pre class="md-code" data-lang="mermaid">${esc(code.join('\n'))}</pre></figure>`); continue; }
      // ```html startseite.html: the file's name goes along (core/preview.js names her pages by it)
      const fileName = /^html?$/i.test(lang) && w[1] ? w[1].slice(0, 80) : '';
      out.push(`<pre class="md-code" data-lang="${esc(lang.toLowerCase() === 'htm' ? 'html' : lang)}"${cardName ? ` data-card="${cardName}"` : ''}${fileName ? ` data-name="${esc(fileName)}"` : ''}>${esc(code.join('\n'))}</pre>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(raw)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      out.push(table(rows));
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(raw);
    if (h) { const n = Math.min(h[1].length + 2, 6); out.push(`<h${n} class="md-h">${inline(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) { out.push('<hr class="md-hr">'); i++; continue; }
    // <details> / <summary>: folded parts, as on GitHub; the text between is rendered as usual
    const det = /^\s*<(\/?)details>\s*$/i.exec(raw);
    if (det) { out.push(det[1] ? '</details>' : '<details class="md-details">'); i++; continue; }
    const sum = /^\s*<summary>(.*)<\/summary>\s*$/i.exec(raw);
    if (sum) { out.push(`<summary>${inline(sum[1])}</summary>`); i++; continue; }
    // a quote over several lines; > [!NOTE] … the alerts of GitHub and Azure DevOps
    if (/^\s*>/.test(raw)) {
      const inner = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) inner.push(lines[i++].replace(/^\s*>\s?/, ''));
      const alert = /^\[!(note|tip|important|warning|caution)\]\s*$/i.exec((inner[0] || '').trim());
      if (alert) {
        const k = alert[1].toLowerCase();
        out.push(`<div class="md-alert md-alert-${k}"><b>${ALERTS[k]}</b>${mdToHtml(inner.slice(1).join('\n'), opts)}</div>`);
      } else if (opts.chat) for (const q of inner) out.push(`<blockquote class="md-q">${inline(q)}</blockquote>`);
      else out.push(`<blockquote class="md-q">${mdToHtml(inner.join('\n'), opts)}</blockquote>`);
      continue;
    }
    if (ITEM.test(raw)) {
      const items = [];
      while (i < lines.length) {
        const m = ITEM.exec(lines[i]);
        if (m) { items.push({ indent: m[1].replace(/\t/g, '    ').length, type: /\d/.test(m[2]) ? 'ol' : 'ul', num: parseInt(m[2], 10) || 1, text: m[3] }); i++; continue; }
        // a line under an item, indented: it belongs to that item
        if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !blankOrBlock(lines[i])) { items[items.length - 1].text += ' ' + lines[i].trim(); i++; continue; }
        break;
      }
      // in the chat a numbered list kept its bullets so far; documents number it
      if (!opts.doc) for (const it of items) if (it.type === 'ol' && !opts.numbers) it.type = 'ul';
      out.push(list(items));
      continue;
    }
    if (!raw.trim()) { i++; continue; }
    const only = opts.chat && /^\s*(https?:\/\/[^\s<>"]+)\s*$/.exec(raw);
    if (only && !/^(image|video|audio)$/.test(kind(only[1]))) { out.push(card(esc(only[1]))); i++; continue; }
    if (opts.doc) {
      // a paragraph runs over its lines, as on GitHub; two spaces or \ at the end of a line keep the break
      const para = [];
      while (i < lines.length && !blankOrBlock(lines[i])) para.push(lines[i++]);
      out.push(`<p class="md-p">${para.map((l, k) => inline(l.replace(/\s+$/, '').replace(/\\$/, '')) + (k < para.length - 1 ? (/( {2,}|\\)$/.test(l) ? '<br>' : ' ') : '')).join('')}</p>`);
      continue;
    }
    out.push(`<p class="md-p">${inline(raw)}</p>`);
    i++;
  }
  return out.join('\n');
}
