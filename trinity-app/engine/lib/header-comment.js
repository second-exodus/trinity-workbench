'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * The first sentence of a file's header comment: what the registry shows next to a code file.
 *
 *   // hook.js — what every hook entry Trinity writes calls.      → "what every hook entry Trinity writes calls."
 *   # Azure DevOps Pipeline / Build Daten fuer DORA vorbereiten.  → that line
 *   <# .SYNOPSIS  Holt die Teams. #>                               → "Holt die Teams."
 *   <!-- Wochenansicht der Support-Tickets -->                     → that text
 *
 * Only a comment at the very top counts (after a shebang, 'use strict', an encoding line or an
 * opening <script>/<template> tag); a comment further down says something about that place,
 * not about the file. Without one: ''.
 */

const MAX = 200;
const HEAD_BYTES = 8192;

const SKIP = [/^#!/, /^['"]use strict['"];?$/, /^#\s*-\*-.*-\*-$/, /^<script\b[^>]*>$/i, /^<template\b[^>]*>$/i, /^<\?xml\b/, /^<!doctype\b/i];

/** Text of the first comment block, or ''. */
function block(text) {
  const lines = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length && (!lines[i].trim() || SKIP.some(r => r.test(lines[i].trim())))) i++;
  const first = (lines[i] || '').trim();
  const take = (end, strip) => {
    const out = [];
    for (let j = i; j < lines.length; j++) {
      out.push(strip(lines[j]));
      if (end(lines[j], j)) break;
    }
    return out.join('\n');
  };
  if (first.startsWith('/*')) return take(l => l.includes('*/'), l => l.replace(/^\s*\/\*+!?/, '').replace(/\*+\/.*$/, '').replace(/^\s*\*\s?/, ''));
  if (first.startsWith('<#')) return take(l => l.includes('#>'), l => l.replace(/^\s*<#/, '').replace(/#>.*$/, ''));
  if (first.startsWith('<!--')) return take(l => l.includes('-->'), l => l.replace(/^\s*<!--/, '').replace(/-->.*$/, ''));
  if (/^("""|''')/.test(first)) {
    const q = first.slice(0, 3);
    return take((l, j) => (j === i ? l.trim().length > 3 && l.trim().endsWith(q) : l.includes(q)), l => l.split(q).join(''));
  }
  const mark = first.startsWith('//') ? '//' : first.startsWith('#') ? '#' : first.startsWith('--') ? '--' : first.startsWith(';') ? ';' : '';
  if (!mark) return '';
  const out = [];
  for (let j = i; j < lines.length && lines[j].trim().startsWith(mark); j++) out.push(lines[j].trim().slice(mark.length).replace(/^[/#!]*\s?/, ''));
  return out.join('\n');
}

/** The first sentence of a comment's text, without "file.js —" in front. */
function sentence(text, name = '') {
  let t = String(text || '');
  // PowerShell help: the .SYNOPSIS text, else .DESCRIPTION
  const help = /^\s*\.(SYNOPSIS|DESCRIPTION)\s*\n([\s\S]*?)(?=^\s*\.[A-Z]+\b|$(?![\s\S]))/m.exec(t);
  if (help) t = help[2];
  // the first paragraph
  t = t.split(/\n\s*\n/).map(p => p.trim()).find(Boolean) || '';
  t = t.replace(/\s+/g, ' ').trim();
  if (name) {
    const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp('^' + n + '\\s*[—–:-]+\\s*', 'i'), '');
  }
  const end = /^(.+?[.!?])(\s|$)/.exec(t);
  if (end) t = end[1];
  return t.length > MAX ? t.slice(0, MAX - 1).trimEnd() + '…' : t;
}

/** The file's one sentence, or '' (no header comment, not readable). */
function of(file) {
  let head = '';
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    fs.closeSync(fd);
    head = buf.slice(0, n).toString('utf8');
  } catch { return ''; }
  const ext = path.extname(file).toLowerCase();
  if (ext === '.md' || ext === '.markdown') return markdown(head);
  if (ext === '.json') return '';
  return sentence(block(head), path.basename(file));
}

/** A Markdown file has no comment: its description in the head, else its first paragraph. */
function markdown(text) {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  if (fm) {
    const d = /^description:\s*(.+)$/m.exec(fm[1]);
    if (d && !/^[>|]/.test(d[1].trim())) return sentence(d[1].trim().replace(/^["']|["']$/g, ''));
  }
  const body = fm ? src.slice(fm[0].length) : src;
  const para = body.split(/\n\s*\n/).map(p => p.trim()).find(p => p && !/^(#|<!--|\||```|---|!\[|>)/.test(p));
  return para ? sentence(para) : '';
}

module.exports = { of, block, sentence };
