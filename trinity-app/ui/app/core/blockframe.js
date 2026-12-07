import { reactive } from 'vue';
import { api } from './api.js';
import { t, I18n } from './i18n.js';
import { Theme } from './theme.js';
import { KIT } from './kit.js';

/**
 * The sealed frame a code block runs in: its own HTML/CSS/JS, the theme's tokens, nothing
 * else (no workbench, no files, no network). Inside, a block has:
 *   trinity.data(key)  → Promise: a list it declared under "needs" (tasks, commits, graph,
 *                        skills, ki, pipelines, quelle:<id>); anything else is refused
 *   trinity.save(key, v) → Promise: a change it declared under "writes" (pipelines: { path, text });
 *                        the workbench shows it and writes only when the person says yes
 *   trinity.event      → what the part last reacted to (Hook + Bedingung), or null
 *   trinity.open()     → the Übersichts-Widget asks to open its Detail-Seite
 *   trinity.lang, trinity.text({ de, en, … }), trinity.ago(date), trinity.number(n)
 *                      → texts, times and numbers in the app's language
 * Every frame gets the theme as it is now (all tokens, light or dark as color-scheme, so the
 * browser paints no white page behind it) and the kit (core/kit.js): the app's look as classes.
 * When the theme, the mode or the language changes, every frame is drawn again (look.tick).
 * A card (Karten im Chat, opts.card) also has trinity.input (its values), trinity.file(path) → Promise<Blob> (only a file
 * named in its values, opts.onFile), trinity.embed(url, ratio) (another site's page below the card, opts.onEmbed) and trinity.reply(text) (into the chat's input field, opts.onReply); its CSP lets it
 * load from opts.hosts, the addresses the person said yes to.
 * An extension in a call (Erweiterungen im Call, opts.call: { me, people, state, may }) also has trinity.call: me, people(),
 * state (the kept data in this call), send(data, { keep }) and stage(on) (with may send), on('data' | 'people' | 'line', fn)
 * (people with may people, line with may transcript); the workbench answers through opts.onCall and postTo(id, msg).
 * One listener serves every frame on the page; each frame is registered under its id.
 */

const frames = new Map();   // id → { needs, max, onOpen, onError, onOk, h }
// code that can take the frame to another page (same rule as engine/lib/overview.js navLiteral): such a block does not start
const NAV_RE = /\blocation\b|\bwindow\.open\b|<a\b[^>]*\bhref\s*=|<form\b|\.submit\s*\(|<meta\b[^>]*http-equiv|\bdocument\.write(?:ln)?\b/i;
// a frame that loads again with the same page it was given has gone somewhere else: it is stopped and no longer heard
const loaded = new WeakMap();   // iframe → the srcdoc it last loaded
function onFrameLoad(e) {
  const f = e.target;
  if (!f || f.tagName !== 'IFRAME' || !f.dataset || !f.dataset.frame) return;
  const reg = frames.get(f.dataset.frame), doc = f.getAttribute('srcdoc');
  if (!reg || doc === null) return;
  if (loaded.get(f) === doc) {
    frames.delete(f.dataset.frame);
    for (let i = asks.length - 1; i >= 0; i--) if (asks[i].frame === f.dataset.frame) asks.splice(i, 1);
    f.removeAttribute('srcdoc'); f.setAttribute('src', 'about:blank');
    if (reg.onError) reg.onError(t('ov.c.navigated'));
    return;
  }
  loaded.set(f, doc);
}
let listening = false;
// max: a number, or a function of the frame (e.g. the room left in the window); h: the height the block asked for
const fit = (reg, frame) => { frame.style.height = Math.min((typeof reg.max === 'function' ? reg.max(frame) : reg.max) || 700, Math.max(48, reg.h || 0)) + 'px'; };
function refit() {
  for (const [id, reg] of frames) {
    if (typeof reg.max !== 'function' || !reg.h) continue;
    const frame = document.querySelector(`iframe[data-frame="${CSS.escape(String(id))}"]`);
    if (frame) fit(reg, frame);
  }
}

/** Every token of the current theme (set on <html> by core/theme.js), as CSS. */
function tokens() {
  const st = document.documentElement.style, cs = getComputedStyle(document.documentElement), out = [];
  for (let i = 0; i < st.length; i++) { const k = st[i]; if (k.startsWith('--')) out.push(`${k}:${cs.getPropertyValue(k).trim()}`); }
  for (const k of ['--accent', '--radius']) if (!st.getPropertyValue(k)) { const v = cs.getPropertyValue(k).trim(); if (v) out.push(`${k}:${v}`); }
  return out.join(';');
}

// theme or design applied, language changed: frames that read this are drawn again
export const look = reactive({ tick: 0 });
Theme.onApply(() => setTimeout(() => { look.tick++; }, 0));

const json = v => JSON.stringify(v === undefined ? null : v).replace(/</g, '\\u003c');

/** The page for one frame: CSP, tokens, the bridge, then the block's own code. */
export function srcdoc(html, id, { event = null, hosts = [], input, card = false, call = null } = {}) {
  void look.tick;
  const lang = I18n.state.lang || 'en';
  const root = document.documentElement;
  const mode = root.dataset.mode === 'dark' ? 'dark' : 'light';
  const dir = root.dir === 'rtl' ? 'rtl' : 'ltr';
  // a card (Karten im Chat) may load from the addresses the person said yes to, and gets files as blob: URLs it makes itself
  const ext = (hosts || []).filter(h => /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(h)).map(h => `https://${h} https://*.${h}`).join(' ');
  const csp = card || call
    ? `default-src 'none'; style-src 'unsafe-inline' ${ext}; script-src 'unsafe-inline' ${ext}; img-src data: blob: ${ext}; media-src data: blob: ${ext}; font-src data: ${ext}; connect-src blob: data: ${ext}; frame-src ${ext || "'none'"}; worker-src blob:`.replace(/ +/g, ' ').replace(/ ;/g, ';')
    : "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:";
  const bridge = `<script>(function(){var w={},sv={},sn=0,id=${json(id)},lang=${json(lang)};`
    + `window.trinity={event:${json(event)},lang:lang,mode:${json(mode)},data:function(k){return new Promise(function(r,j){(w[k]=w[k]||[]).push([r,j]);parent.postMessage({trinity:"need",id:id,key:k},"*");});},open:function(){parent.postMessage({trinity:"open",id:id},"*");},`
    // save: a change the block declared under "writes"; the workbench asks the person first
    + 'save:function(k,v){return new Promise(function(r,j){var n=++sn;sv[n]=[r,j];parent.postMessage({trinity:"save",id:id,key:k,value:v,n:n},"*");});},'
    + 'text:function(x){if(x==null||typeof x!=="object")return x==null?"":String(x);return x[lang]||x[lang.split("-")[0]]||x.en||x.de||Object.values(x)[0]||"";},'
    + 'ago:function(d){var s=(Date.now()-new Date(d))/1000,f=new Intl.RelativeTimeFormat(lang,{numeric:"auto",style:"short"});return s<3600?f.format(-Math.max(1,Math.round(s/60)),"minute"):s<86400?f.format(-Math.round(s/3600),"hour"):f.format(-Math.round(s/86400),"day");},'
    + 'number:function(n){return new Intl.NumberFormat(lang).format(n);},'
    // a card: its values, a file named in them (a Blob), text into the chat's input field
    + `input:${json(input === undefined ? null : input)},`
    + 'file:function(p){return new Promise(function(r,j){var n=++sn;sv[n]=[r,j];parent.postMessage({trinity:"file",id:id,path:String(p),n:n},"*");});},'
    + 'reply:function(t){parent.postMessage({trinity:"reply",id:id,text:String(t==null?"":t).slice(0,4000)},"*");},'
    // a page of another site (a video player …) cannot run inside this frame: the workbench puts it below the card
    + 'embed:function(u,r){parent.postMessage({trinity:"embed",id:id,url:String(u||""),ratio:String(r||"")},"*");}};'
    // an extension in a call: who is there, data to everyone, the stage; what comes back arrives as {trinity:"call",kind,value,from}
    + (call ? `trinity.call=(function(){var L={},A={},an=0,c={me:${json(call.me || '')},info:${json(call.info || {})},state:${json(call.state === undefined ? null : call.state)},_p:${json(call.people || [])},may:${json(call.may || [])},`
      + 'people:function(){return c._p;},'
      + 'send:function(v,o){parent.postMessage({trinity:"call",id:id,op:"send",data:v===undefined?null:v,keep:!!(o&&o.keep)},"*");},'
      + 'stage:function(on){parent.postMessage({trinity:"call",id:id,op:"stage",on:on!==false},"*");},'
      // a task proposal (the person says yes first) and a question to Trinity (Promise with her answer)
      + 'task:function(t){parent.postMessage({trinity:"call",id:id,op:"task",title:String(t==null?"":t).slice(0,200)},"*");},'
      + 'ask:function(q,ctx){return new Promise(function(r,j){var n=++an;A[n]=[r,j];parent.postMessage({trinity:"call",id:id,op:"ask",n:n,question:String(q==null?"":q).slice(0,2000),context:String(ctx==null?"":ctx).slice(0,12000)},"*");});},'
      + 'on:function(k,f){(L[k]=L[k]||[]).push(f);}};'
      + 'addEventListener("message",function(e){var d=e.data;if(!d||d.trinity!=="call")return;if(d.kind==="answer"){var p=A[d.n];delete A[d.n];if(p)d.error?p[1](new Error(d.error)):p[0](d.value);return;}if(d.kind==="people")c._p=d.value;if(d.kind==="data")c.state=d.value;(L[d.kind]||[]).forEach(function(f){try{f(d.value,d.from);}catch(x){}});});return c;})();' : '')
    + 'addEventListener("message",function(e){var d=e.data;if(d&&(d.trinity==="saved"||d.trinity==="file")&&sv[d.n]){var p=sv[d.n];delete sv[d.n];d.error?p[1](new Error(d.error)):p[0](d.value);return;}if(!d||d.trinity!=="data")return;(w[d.key]||[]).forEach(function(p){d.error?p[1](new Error(d.error)):p[0](d.value);});w[d.key]=[];});'
    + 'addEventListener("error",function(e){parent.postMessage({trinity:"error",id:id,msg:String(e.message||e)},"*");});'
    + 'addEventListener("unhandledrejection",function(e){parent.postMessage({trinity:"error",id:id,msg:String(e.reason&&e.reason.message||e.reason)},"*");});'
    // the wheel at the frame's edge scrolls the app: not every browser view hands it on by itself
    + 'var can=function(n,dy){for(;n&&n.nodeType===1&&n!==document.documentElement;n=n.parentElement){var o=getComputedStyle(n).overflowY;if((o==="auto"||o==="scroll")&&(dy<0?n.scrollTop>0:n.scrollTop+n.clientHeight<n.scrollHeight-1))return true;}var d=document.scrollingElement;return dy<0?d.scrollTop>0:d.scrollTop+innerHeight<d.scrollHeight-1;};'
    + 'addEventListener("wheel",function(e){if(!e.deltaY||e.ctrlKey||can(e.target,e.deltaY))return;e.preventDefault();parent.postMessage({trinity:"wheel",id:id,dy:e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?innerHeight:1)},"*");},{passive:false});'
    + 'var s=function(){parent.postMessage({trinity:"size",id:id,h:document.documentElement.scrollHeight},"*");};addEventListener("load",function(){s();parent.postMessage({trinity:"ok",id:id},"*");});new ResizeObserver(s).observe(document.documentElement);})();<\/script>';
  return `<!doctype html><html lang="${lang}" dir="${dir}" data-mode="${mode}"><head><meta charset="utf-8"><meta name="color-scheme" content="${mode}"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>:root{${tokens()};--font:var(--font-body);color-scheme:${mode}}${KIT}</style>${bridge}</head><body>${html}</body></html><!-- ${look.tick} -->`;
}

async function onMessage(e) {
  const d = e.data; if (!d || !d.trinity || !d.id) return;
  // only the sealed block page (opaque origin "null"): a page the frame navigated to has an origin and is not heard
  if (e.origin !== 'null') return;
  const reg = frames.get(d.id);
  const frame = document.querySelector(`iframe[data-frame="${CSS.escape(String(d.id))}"]`);
  if (!reg || !frame || e.source !== frame.contentWindow) return;
  if (d.trinity === 'size') { reg.h = d.h; fit(reg, frame); return; }
  if (d.trinity === 'wheel') {
    // the nearest part of the app that scrolls, else the window
    for (let n = frame.parentElement; n && n !== document.body; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) { n.scrollBy({ top: +d.dy || 0 }); return; }
    }
    window.scrollBy({ top: +d.dy || 0 });
    return;
  }
  if (d.trinity === 'open') { if (reg.onOpen) reg.onOpen(); return; }
  if (d.trinity === 'error') { if (reg.onError) reg.onError(d.msg); return; }
  if (d.trinity === 'ok') { if (reg.onOk) reg.onOk(); return; }
  if (d.trinity === 'reply') { if (reg.onReply) reg.onReply(String(d.text || '')); return; }
  if (d.trinity === 'embed') { if (reg.onEmbed) reg.onEmbed(String(d.url || ''), String(d.ratio || '')); return; }
  if (d.trinity === 'call') { if (reg.onCall) reg.onCall(d); return; }
  if (d.trinity === 'file') {
    const reply = (error, value) => { try { frame.contentWindow.postMessage({ trinity: 'file', n: d.n, ...(error ? { error } : { value }) }, '*'); } catch { /* gone */ } };
    if (!reg.onFile) { reply(t('cards.err.nofile')); return; }
    try { reply('', await reg.onFile(String(d.path || ''))); } catch (err) { reply(err.message); }
    return;
  }
  if (d.trinity === 'save') {
    const reply = (error, value) => { try { frame.contentWindow.postMessage({ trinity: 'saved', n: d.n, ...(error ? { error } : { value }) }, '*'); } catch { /* the frame is gone */ } };
    if (!reg.block || !(reg.writes || []).includes(d.key)) { reply(t('ov.w.denied', { key: d.key })); return; }
    // one open question per block: more are turned down right away
    if (asks.some(a => a.block.id === reg.block.id)) { reply(t('ov.w.busy')); return; }
    // what would change: the person sees it and decides (components/BlockWriteAsk.js)
    try {
      const info = await api.overviewWrite({ block: reg.block.id, key: d.key, value: d.value, dry: true });
      if (!info.ok) { reply(info.error || 'error'); return; }
      asks.push({ n: d.n, frame: d.id, block: reg.block, key: d.key, value: d.value, info, reply });
    } catch (err) { reply(err.message); }
    return;
  }
  if (d.trinity === 'need') {
    const allowed = (reg.needs || []).includes(d.key);
    let msg;
    if (!allowed) { msg = { trinity: 'data', key: d.key, error: t('ov.c.denied', { key: d.key }) }; if (reg.onError) reg.onError(t('ov.c.denied.hint', { key: d.key })); }
    else { try { msg = { trinity: 'data', key: d.key, value: (await api.overviewData(d.key)).value }; } catch (err) { msg = { trinity: 'data', key: d.key, error: err.message }; } }
    try { frame.contentWindow.postMessage(msg, '*'); } catch { /* the frame is gone (page changed while loading) */ }
  }
}

/**
 * Register a frame before it renders: what it may read and who hears it.
 * Returns the srcdoc; the permissions are part of it, so changing them starts the block again.
 */
export function frameFor(id, html, needs, opts = {}) {
  if (!listening) { window.addEventListener('message', onMessage); window.addEventListener('resize', refit); document.addEventListener('load', onFrameLoad, true); listening = true; }
  const nav = NAV_RE.exec(String(html || ''));
  if (nav) {
    frames.delete(id);
    if (opts.onError) setTimeout(() => opts.onError(t('ov.c.nav', { code: nav[0] })), 0);
    return srcdoc('<p class="t-hint">' + t('ov.c.nav', { code: nav[0] }).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) + '</p>', id, opts);
  }
  frames.set(id, { needs: needs || [], writes: opts.writes || [], block: opts.block || null, max: opts.max, onOpen: opts.onOpen, onError: opts.onError, onOk: opts.onOk, onFile: opts.onFile, onReply: opts.onReply, onEmbed: opts.onEmbed, onCall: opts.onCall });
  return srcdoc(html, id, opts) + '<!-- may: ' + (needs || []).join(',') + (opts.writes && opts.writes.length ? ' writes: ' + opts.writes.join(',') : '') + ' -->';
}

/**
 * Changes blocks asked for (trinity.save), waiting for the person: { block, key, info: { path, isNew, added,
 * removed }, value }. answer(ask, true) writes and tells the block; false tells it "abgelehnt".
 */
export const asks = reactive([]);
export async function answer(ask, yes) {
  const i = asks.indexOf(ask);
  if (i >= 0) asks.splice(i, 1);
  if (!yes) { ask.reply(t('ov.w.no')); return { ok: false }; }
  try {
    const r = await api.overviewWrite({ block: ask.block.id, key: ask.key, value: ask.value, dry: false });
    ask.reply(r.ok ? '' : r.error || 'error', r);
    return r;
  } catch (err) { ask.reply(err.message); return { ok: false, error: err.message }; }
}
/** A message into one frame (an extension in a call: data, people, lines). */
export function postTo(id, msg) {
  const frame = document.querySelector(`iframe[data-frame="${CSS.escape(String(id))}"]`);
  try { if (frame && frame.contentWindow) frame.contentWindow.postMessage(msg, '*'); } catch { /* gone */ }
}
export function dropFrame(id) {
  frames.delete(id);
  // its open questions go with it
  for (let i = asks.length - 1; i >= 0; i--) if (asks[i].frame === id) asks.splice(i, 1);
}

export const PARTS = ['widget', 'page', 'modal'];
