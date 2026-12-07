/**
 * Vendored libraries that are only needed sometimes (ui/app/vendor/): loaded as classic scripts the first
 * time a tool needs them — xterm.js for the consoles, CodeMirror 5 for the editor. No CDN, no build.
 */
const loading = new Map();

function script(src) {
  if (!loading.has(src)) loading.set(src, new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = () => resolve(); s.onerror = () => { loading.delete(src); reject(new Error(src)); };
    document.head.appendChild(s);
  }));
  return loading.get(src);
}
function style(href) {
  if (document.querySelector(`link[data-vendor="${href}"]`)) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = href; l.dataset.vendor = href;
  // before app.css, so the app's tokens win
  const first = document.querySelector('link[rel="stylesheet"]');
  document.head.insertBefore(l, first || null);
}

export async function xterm() {
  style('./vendor/xterm/xterm.css');
  await script('./vendor/xterm/xterm.js');
  await script('./vendor/xterm/addon-fit.js');
  return { Terminal: window.Terminal, FitAddon: window.FitAddon.FitAddon };
}

const MODES = ['xml', 'javascript', 'css', 'htmlmixed', 'markdown', 'powershell', 'shell', 'python', 'yaml', 'sql', 'clike', 'toml'];
export async function codemirror() {
  style('./vendor/codemirror/codemirror.css');
  await script('./vendor/codemirror/codemirror.js');
  await Promise.all(MODES.map(m => script('./vendor/codemirror/mode/' + m + '.js')));
  return window.CodeMirror;
}

/** The editor's mode for a file name (CodeMirror 5 mode spec). */
export function modeFor(name) {
  const ext = (String(name).match(/\.([^.\\/]+)$/) || [, ''])[1].toLowerCase();
  return {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript', json: { name: 'javascript', json: true }, ts: 'text/typescript', tsx: 'text/typescript', jsx: 'javascript',
    vue: 'htmlmixed', html: 'htmlmixed', htm: 'htmlmixed', xml: 'xml', svg: 'xml', css: 'css', scss: 'text/x-scss', less: 'text/x-less',
    md: 'markdown', markdown: 'markdown', ps1: 'powershell', psm1: 'powershell', psd1: 'powershell', sh: 'shell', bash: 'shell',
    py: 'python', yml: 'yaml', yaml: 'yaml', sql: 'sql', c: 'text/x-csrc', h: 'text/x-csrc', cpp: 'text/x-c++src', cs: 'text/x-csharp',
    java: 'text/x-java', kt: 'text/x-kotlin', toml: 'toml',
  }[ext] || null;
}
