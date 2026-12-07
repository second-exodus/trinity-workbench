import { computed, reactive, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { t } from '../core/i18n.js';
import { chat, addHandVersion } from '../core/chat.js';
import { preview, pagesOf, framed, canvasAsk } from '../core/preview.js';
import { Icon } from './Icon.js';

/**
 * LiveCanvas — „Leinwand“ in the preview column (design entwicklung/design/leinwand.html, 2026-12-03), like the
 * design canvas in Claude: every page of this chat is a frame side by side, in its format (post 4:5, story 9:16,
 * phone, web page, slide, A4 …), with zoom and pan, and things one adds by hand: an empty frame in a format (Trinity
 * fills it), text, shapes, drawing with the pen, notes. „Auf etwas zeigen“ picks an element in a page; the field
 * below tells Trinity what to change; she answers with the next version of that page, which the frame then shows.
 *
 * What lies where is kept in the browser per chat (localStorage trinity.canvas.<chat>): the frames' places and
 * formats, the added things, the view. The pages themselves stay the ```html blocks of the chat (core/preview.js).
 *
 * The pages run in closed frames (sandbox allow-scripts, the CSP of framed()); a small script goes in with each page
 * and answers only by postMessage: what was clicked while picking, and Ctrl/⌘ + wheel over the page (so the canvas
 * zooms there too and not the browser).
 */
export const FORMATS = {
  post: [1080, 1350], square: [1080, 1080], story: [1080, 1920], phone: [390, 844],
  web: [1440, 1024], slide: [1920, 1080], a4: [794, 1123],
};
const GAP = 120;
const keyOf = id => 'trinity.canvas.' + (id || 'new');
const load = id => { try { return JSON.parse(localStorage.getItem(keyOf(id)) || 'null'); } catch { return null; } };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// the size a page asks for itself: a fixed root (<body style> or the first element with width and height in px)
export function guessFormat(html) {
  const s = String(html || '').slice(0, 6000);
  const m = /width:\s*(\d{3,4})px;\s*height:\s*(\d{3,4})px/i.exec(s) || /"\$preview"\s*:\s*\{\s*"width"\s*:\s*(\d+)\s*,\s*"height"\s*:\s*(\d+)/.exec(s);
  if (m) {
    const w = +m[1], h = +m[2];
    const hit = Object.entries(FORMATS).find(([, [a, b]]) => a === w && b === h);
    return hit ? { fmt: hit[0] } : { fmt: 'own', w, h };
  }
  if (/width=device-width/i.test(s) && /max-width:\s*(3\d\d|4\d\d)px/i.test(s)) return { fmt: 'phone' };
  return { fmt: 'web' };
}

// goes into every page: picking (hover outlines, a click answers with the element) and Ctrl/⌘ + wheel — nothing else
const PICK = `<script>(function(){var on=false,last=null,col='',cur=null;function sel(e){var p=[];while(e&&e.nodeType===1&&p.length<4&&e!==document.body){var s=e.tagName.toLowerCase();if(e.id){p.unshift(s+'#'+e.id);break}var c=(e.getAttribute('class')||'').trim().split(/\\s+/).filter(Boolean).slice(0,2);if(c.length)s+='.'+c.join('.');p.unshift(s);e=e.parentElement}return p.join(' > ')}
function off(){if(last){last.style.outline=last.__o||'';last=null}}
function unmark(){if(cur){cur.style.outline=cur.__m||'';cur.style.outlineOffset=cur.__mo||''}}
function mark(e){unmark();cur=e;cur.__m=cur.style.outline;cur.__mo=cur.style.outlineOffset;cur.style.outline='2px solid '+(col||'Highlight');cur.style.outlineOffset='1px'}
function clean(e){var o=e.style.outline,f=e.style.outlineOffset;if(e===cur){e.style.outline=e.__m||'';e.style.outlineOffset=e.__mo||''}var h=e.outerHTML.replace(' style=""','');if(e===cur){e.style.outline=o;e.style.outlineOffset=f}return h}
function pathOf(e){var p=[];while(e&&e!==document.documentElement){var i=0,x=e;while((x=x.previousElementSibling))i++;p.unshift(i);e=e.parentElement}return p}
function byPath(p){var n=document.documentElement;for(var i=0;i<p.length&&n;i++)n=n.children[p[i]];return n}
function info(e){var c=getComputedStyle(e),r=e.getBoundingClientRect();return{tag:e.tagName.toLowerCase(),leaf:!e.children.length,text:e.children.length?'':e.textContent,ff:c.fontFamily,fs:c.fontSize,fw:c.fontWeight,color:c.color,bg:c.backgroundColor,pad:c.padding,mar:c.margin,bw:c.borderTopWidth,bc:c.borderTopColor,br:c.borderTopLeftRadius,ta:c.textAlign,lh:c.lineHeight,w:Math.round(r.width),h:Math.round(r.height),op:c.opacity,disp:c.display,dir:c.flexDirection,gap:c.columnGap}}
function pal(){var m={},n=0;document.querySelectorAll('body *').forEach(function(x){if(n++>500)return;var c=getComputedStyle(x);[c.color,c.backgroundColor].forEach(function(v){if(v&&!/,\\s*0\\)$/.test(v)&&v!=='transparent')m[v]=(m[v]||0)+1})});return Object.keys(m).sort(function(a,b){return m[b]-m[a]}).slice(0,10)}
var SKIP={script:1,style:1,link:1,meta:1,template:1,noscript:1};
function tree(){var out=[];(function w(e,d){for(var i=0;i<e.children.length&&out.length<400;i++){var c=e.children[i],g=c.tagName.toLowerCase();if(SKIP[g])continue;out.push({p:pathOf(c),t:g,c:(c.getAttribute('class')||'').trim().split(' ')[0]||'',x:c.children.length?'':(c.textContent||'').trim().slice(0,32),d:d,h:getComputedStyle(c).display==='none'});if(d<12)w(c,d+1)}})(document.body,0);return out}
function ok(e){return !!e&&e.nodeType===1&&e!==document.documentElement&&e!==document.body}
function pick(e,m){mark(e);parent.postMessage({trinityPicked:{sel:sel(e),text:(e.innerText||e.getAttribute('alt')||'').replace(/\\s+/g,' ').trim().slice(0,80),html:clean(e).slice(0,600),path:pathOf(e),info:info(e),pal:pal(),tree:tree(),menu:m||null}},'*')}
addEventListener('message',function(ev){if(ev.source!==parent||!ev.data)return;var d=ev.data,e;
if(d.trinityPick!==undefined){on=!!d.trinityPick;col=String(d.color||'').slice(0,40);if(!on)off();document.documentElement.style.cursor=on?'crosshair':'';return}
if(d.trinitySelect){e=byPath(d.trinitySelect.path||[]);if(ok(e)){pick(e);try{e.scrollIntoView({block:'nearest'})}catch(x){}}else{unmark();cur=null;parent.postMessage({trinityGone:1},'*')}return}
if(d.trinityAt){e=document.elementFromPoint(+d.trinityAt.x||0,+d.trinityAt.y||0);if(ok(e))pick(e,d.trinityAt.menu?{x:+d.trinityAt.x,y:+d.trinityAt.y}:null);return}
if(d.trinityDrop){unmark();cur=null;return}
if(d.trinityEdit&&cur){var t=d.trinityEdit;if(typeof t.text==='string'&&!cur.children.length)cur.textContent=t.text;if(t.css)for(var k in t.css){if(k!=='outline')cur.style.setProperty(k,String(t.css[k]))}parent.postMessage({trinityInfo:info(cur)},'*')}});
addEventListener('mouseover',function(ev){if(!on)return;off();last=ev.target;last.__o=last.style.outline;last.style.outline='2px solid '+(col||'Highlight')},true);
addEventListener('wheel',function(ev){if(!(ev.ctrlKey||ev.metaKey))return;ev.preventDefault();parent.postMessage({trinityWheel:{dy:ev.deltaY*(ev.deltaMode===1?33:1),x:ev.clientX,y:ev.clientY}},'*')},{passive:false});
addEventListener('click',function(ev){if(!on)return;ev.preventDefault();ev.stopPropagation();off();if(ok(ev.target))pick(ev.target)},true);
addEventListener('contextmenu',function(ev){if(!on)return;ev.preventDefault();off();if(ok(ev.target))pick(ev.target,{x:ev.clientX,y:ev.clientY})},true);
addEventListener('keydown',function(ev){var g=ev.target&&ev.target.closest&&ev.target.closest('input,textarea,select,[contenteditable]');if(g)return;var k=ev.key,c=ev.ctrlKey||ev.metaKey;if(!cur&&!(on&&c&&/^[zy]$/i.test(k)))return;if(k==='Delete'||k==='Backspace'||k==='Escape'||k==='['||k===']'||(c&&'dcxvzygh'.indexOf(k.toLowerCase())>=0)){ev.preventDefault();parent.postMessage({trinityKey:{key:k,ctrl:c,shift:ev.shiftKey}},'*')}},true)})();<\/script>`;
const withPick = html => { const s = framed(html); return /<\/body>/i.test(s) ? s.replace(/<\/body>/i, PICK + '</body>') : s + PICK; };

// a step of „Eigenschaften“ on the parsed page (LiveCanvas); false when the element is not where it was
function nodeAt(doc, path) { let n = doc.documentElement; for (const i of path) n = n && n.children[i]; return n || null; }
function runOp(doc, o) {
  const n = nodeAt(doc, o.path);
  if (!n || n.tagName.toLowerCase() !== o.tag) return false;
  if (o.op === 'style') for (const [k, v] of Object.entries(o.css)) n.style.setProperty(k, v);
  else if (o.op === 'text') { if (!n.children.length) n.textContent = o.text; }
  else if (o.op === 'remove') n.remove();
  else if (o.op === 'dup') n.after(n.cloneNode(true));
  else if (o.op === 'paste') { const tp = doc.createElement('template'); tp.innerHTML = o.html; n.after(tp.content); }
  else if (o.op === 'up') { const p = n.previousElementSibling; if (p) p.before(n); }
  else if (o.op === 'down') { const x = n.nextElementSibling; if (x) x.after(n); }
  else if (o.op === 'group') { const g = doc.createElement('div'); n.before(g); g.append(n); }
  else if (o.op === 'ungroup') n.replaceWith(...n.childNodes);
  if (n.getAttribute && n.getAttribute('style') === '') n.removeAttribute('style');
  return true;
}
function applyOps(html, ops) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const o of ops) if (!runOp(doc, o)) return null;
  const dt = (/^\s*(<!doctype[^>]*>)/i.exec(html) || [])[1];
  return (dt ? dt + '\n' : '') + doc.documentElement.outerHTML;
}

export default {
  components: { Icon },
  setup() {
    const pages = computed(() => pagesOf(chat.cur.messages));
    // frames: { page: { x, y, fmt, w?, h? } }   items: [{ id, kind: text|rect|path|frame|note, x, y, w, h, text, size, pts, name, fmt }]
    const st = reactive({ frames: {}, items: [], view: { x: 40, y: 60, z: 0.2 }, gone: {} });
    const tool = ref('select');
    const sel = ref('');        // a page's frame
    const selItem = ref('');    // an added thing
    const playing = ref('');
    const dd = ref('');
    const picked = ref(null);
    const el = ref(null);
    const draft = ref(null);    // the shape, frame or line being drawn
    const editing = ref('');    // the text being typed
    const newFmt = ref('post'); // the format of the next empty frame
    const edits = reactive({});  // Eigenschaften: page → { ops: [step], redo: [step] } (below)
    let fitted = false;

    function restore() {
      const d = load(chat.cur.id) || {};
      // notes of the first version (d.notes) become items
      st.frames = d.frames || {}; st.gone = d.gone || {}; st.items = d.items || (d.notes || []).map(n => ({ ...n, kind: 'note' })); st.view = d.view || { x: 40, y: 60, z: 0.2 };
      fitted = !!d.view; picked.value = null; sel.value = ''; selItem.value = ''; editing.value = '';
    }
    let saveT = 0;
    function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(keyOf(chat.cur.id), JSON.stringify({ frames: st.frames, items: st.items, view: st.view, gone: st.gone })); } catch { /* not kept */ } }, 300); }
    watch(() => chat.cur.id, restore, { immediate: true });

    // the frames: one per page, plus the page that is being written; a new one goes right of the others, or takes the
    // place of the empty frame of the same name (Trinity filled it)
    const list = computed(() => {
      const out = pages.value.slice().reverse().map(p => ({ name: p.name, html: p.versions[p.versions.length - 1].html, n: p.versions.length, writing: false }));
      if (preview.live) {
        const i = out.findIndex(f => f.name === preview.live.name);
        const f = { name: preview.live.name, html: preview.live.html, n: i >= 0 ? out[i].n + 1 : 1, writing: true };
        if (i >= 0) out[i] = f; else out.push(f);
      }
      return out.filter(f => f.writing || !(st.gone[f.name] >= f.n));
    });
    const dims = p => (p.fmt === 'own' ? [p.w, p.h] : FORMATS[p.fmt] || FORMATS.web);
    const sizeOf = f => dims(st.frames[f.name] || {});
    const blanks = computed(() => st.items.filter(i => i.kind === 'frame'));
    function rightEdge() {
      const xs = [...Object.values(st.frames).map(p => p.x + dims(p)[0]), ...blanks.value.map(b => b.x + dims(b)[0])];
      return xs.length ? Math.max(...xs) + GAP : 0;
    }
    watch(list, l => {
      for (const f of l) {
        if (st.frames[f.name]) continue;
        const b = blanks.value.find(x => x.name === f.name);
        if (b) { st.frames[f.name] = { x: b.x, y: b.y, fmt: b.fmt, ...(b.fmt === 'own' ? { w: b.w, h: b.h } : {}) }; st.items = st.items.filter(x => x !== b); continue; }
        st.frames[f.name] = { x: rightEdge(), y: 0, ...guessFormat(f.html) };
      }
      if (!fitted && l.length) nextTick(fit);
      save();
    }, { immediate: true });
    // the page shown elsewhere (a card in the chat): its frame comes into view
    watch(() => preview.name, n => { if (n && st.frames[n]) { sel.value = n; nextTick(() => focusFrame(n)); } });

    // the frame's srcdoc changes only when its page does (while she writes at most every half second)
    const docs = reactive({});
    const lastAt = {};
    watch(list, l => {
      for (const f of l) {
        const now = Date.now();
        if (!f.writing || !lastAt[f.name] || now - lastAt[f.name] > 500) {
          const e = edits[f.name];
          const d = withPick(e && e.ops.length && !f.writing ? applyOps(f.html, e.ops) || f.html : f.html);
          if (docs[f.name] !== d) { docs[f.name] = d; lastAt[f.name] = now; }
        }
      }
    }, { immediate: true, deep: true });

    // view: wheel pans, Ctrl/⌘ + wheel (and a pinch on the touchpad) zooms at the pointer
    const clampZ = z => Math.min(4, Math.max(0.02, z));
    function zoomAt(z, cx, cy) {
      const v = st.view, nz = clampZ(z);
      v.x = cx - (cx - v.x) * (nz / v.z); v.y = cy - (cy - v.y) * (nz / v.z); v.z = nz; save();
    }
    const zoomBy = (dy, cx, cy) => zoomAt(st.view.z * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.006), cx, cy);
    function wheel(e) {
      if (e.target.closest && e.target.closest('textarea') && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = el.value.getBoundingClientRect();
      const k = e.deltaMode === 1 ? 33 : 1;
      if (e.ctrlKey || e.metaKey) zoomBy(e.deltaY * k, e.clientX - r.left, e.clientY - r.top);
      else if (e.shiftKey) { st.view.x -= (e.deltaY || e.deltaX) * k; save(); }
      else { st.view.x -= e.deltaX * k; st.view.y -= e.deltaY * k; save(); }
    }
    function fit() {
      const host = el.value; if (!host) return;
      const boxes = [...list.value.map(f => [st.frames[f.name], sizeOf(f)]), ...st.items.map(i => [i, i.kind === 'frame' ? dims(i) : [i.w || 200, i.h || 120]])].filter(([p]) => p);
      if (!boxes.length) return;
      const x0 = Math.min(...boxes.map(([p]) => p.x)), y0 = Math.min(...boxes.map(([p]) => p.y));
      const x1 = Math.max(...boxes.map(([p, s]) => p.x + s[0])), y1 = Math.max(...boxes.map(([p, s]) => p.y + s[1]));
      const W = host.clientWidth - 80, H = host.clientHeight - 160;
      const z = clampZ(Math.min(W / (x1 - x0), H / (y1 - y0), 1));
      Object.assign(st.view, { z, x: 40 + (W - (x1 - x0) * z) / 2 - x0 * z, y: 70 - y0 * z });
      fitted = true; save();
    }
    function focusFrame(n) {
      const host = el.value; const f = list.value.find(x => x.name === n); const b = !f && blanks.value.find(x => x.name === n);
      const p = f ? st.frames[n] : b; if (!host || !p) return;
      const [w, h] = f ? sizeOf(f) : dims(b);
      const z = clampZ(Math.min((host.clientWidth - 80) / w, (host.clientHeight - 160) / h, 1));
      Object.assign(st.view, { z, x: (host.clientWidth - w * z) / 2 - p.x * z, y: 60 - p.y * z }); save();
    }
    // the box of what is chosen (a page, a thing, the page of a picked element), else of everything; in canvas px
    function targetBox() {
      const n = sel.value || (picked.value && picked.value.page) || '';
      if (n && st.frames[n]) { const f = list.value.find(x => x.name === n); if (f) { const [w, h] = sizeOf(f); return { x: st.frames[n].x, y: st.frames[n].y, w, h }; } }
      const it = selected.value;
      if (it) { const [w, h] = it.kind === 'frame' ? dims(it) : [it.w || 200, it.h || 60]; return { x: it.x, y: it.y, w, h }; }
      const boxes = [...list.value.map(f => [st.frames[f.name], sizeOf(f)]), ...st.items.map(i => [i, i.kind === 'frame' ? dims(i) : [i.w || 200, i.h || 120]])].filter(([q]) => q);
      if (!boxes.length) return null;
      const x0 = Math.min(...boxes.map(([q]) => q.x)), y0 = Math.min(...boxes.map(([q]) => q.y));
      return { x: x0, y: y0, w: Math.max(...boxes.map(([q, d]) => q.x + d[0])) - x0, h: Math.max(...boxes.map(([q, d]) => q.y + d[1])) - y0 };
    }
    // a zoom step: what is chosen stays in the middle; when it is taller than the view, its top stays in view
    function setZoom(z) {
      dd.value = '';
      const h = el.value, b = targetBox(); if (!h) return;
      if (!b) { zoomAt(z, h.clientWidth / 2, h.clientHeight / 2); return; }
      const nz = clampZ(z);
      const y = b.h * nz > h.clientHeight - 140 ? 70 - b.y * nz : (h.clientHeight - b.h * nz) / 2 - b.y * nz;
      Object.assign(st.view, { z: nz, x: (h.clientWidth - b.w * nz) / 2 - b.x * nz, y }); save();
    }
    // Shift+2: the chosen thing fills the view
    function zoomToSel() {
      dd.value = '';
      const h = el.value, b = targetBox(); if (!h || !b) return;
      const z = clampZ(Math.min((h.clientWidth - 80) / b.w, (h.clientHeight - 160) / b.h, 2));
      Object.assign(st.view, { z, x: (h.clientWidth - b.w * z) / 2 - b.x * z, y: 60 + (h.clientHeight - 160 - b.h * z) / 2 - b.y * z }); save();
    }

    const toWorld = (cx, cy) => { const r = el.value.getBoundingClientRect(), v = st.view; return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z }; };
    const typing = e => !!(e.target.closest && e.target.closest('input, textarea, [contenteditable="true"]'));
    let space = false;
    const KEYS = { v: 'select', h: 'hand', t: 'text', f: 'frame', r: 'rect', p: 'pen', n: 'note', z: 'pick' };
    const keyDown = e => {
      if (!el.value || typing(e)) return;
      const over = el.value.matches(':hover');
      if (e.code === 'Space' && over) { space = true; e.preventDefault(); return; }
      if ((e.ctrlKey || e.metaKey) && over && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0')) {
        e.preventDefault(); const h = el.value;
        if (e.key === '0') setZoom(1); else zoomAt(st.view.z * (e.key === '-' ? 0.8 : 1.25), h.clientWidth / 2, h.clientHeight / 2);
        return;
      }
      if (focus.value) {
        if (e.key === 'Escape') { e.preventDefault(); closeFocus(); return; }
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); stepFocus(e.key === 'ArrowRight' ? 1 : -1); return; }
        return;
      }
      if (over && e.shiftKey && e.key === '!') { fit(); return; }
      if (over && e.shiftKey && (e.key === '"' || e.key === '@' || e.code === 'Digit2')) { e.preventDefault(); zoomToSel(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selItem.value) { e.preventDefault(); dropItem(selItem.value); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selItem.value) { e.preventDefault(); itemAct('dup'); return; }
      if (!e.altKey && elementKey(e.key, e.ctrlKey || e.metaKey, e.shiftKey)) { e.preventDefault(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel.value && !selItem.value) { e.preventDefault(); hidePage(sel.value); return; }
      const k = KEYS[e.key.toLowerCase()];
      if (k && !e.ctrlKey && !e.metaKey && !e.altKey && over) setTool(k);
      if (e.key === 'Escape') { if (tool.value !== 'select') setTool('select'); playing.value = ''; dd.value = ''; selItem.value = ''; menu.value = null; itemMenu.value = null; }
    };
    const keyUp = e => { if (e.code === 'Space') space = false; };

    function drag(e, move, end) {
      const sx = e.clientX, sy = e.clientY;
      const tgt = e.currentTarget; tgt.setPointerCapture && tgt.setPointerCapture(e.pointerId);
      const mv = ev => move(ev.clientX - sx, ev.clientY - sy, ev);
      const up = ev => { tgt.removeEventListener('pointermove', mv); tgt.removeEventListener('pointerup', up); if (end) end(ev); save(); };
      tgt.addEventListener('pointermove', mv); tgt.addEventListener('pointerup', up);
    }
    function pan(e) { const ox = st.view.x, oy = st.view.y; drag(e, (dx, dy) => { st.view.x = ox + dx; st.view.y = oy + dy; }); }

    // the ground: drawing with the tools, or panning
    // the drawing tools work everywhere, also over a page or a thing already there
    const DRAW = new Set(['text', 'note', 'rect', 'frame', 'pen']);
    function ground(e) {
      if (!DRAW.has(tool.value) && e.target !== e.currentTarget && !e.target.classList.contains('lc-world')) return;
      dd.value = ''; menu.value = null; itemMenu.value = null;
      if (e.button === 1 || space || tool.value === 'hand') { e.preventDefault(); pan(e); return; }
      if (e.button !== 0) return;
      const at = toWorld(e.clientX, e.clientY), z = st.view.z;
      const k = tool.value;
      if (k === 'note' || k === 'text') {
        e.preventDefault();
        const it = k === 'note' ? { id: uid(), kind: 'note', x: at.x, y: at.y, text: '' } : { id: uid(), kind: 'text', x: at.x, y: at.y, text: '', size: Math.round(20 / z) };
        st.items.push(it); selItem.value = it.id; editing.value = it.id; save(); setTool('select');
        setTimeout(() => { const ta = el.value && el.value.querySelector(`[data-item="${it.id}"] textarea`); if (ta) ta.focus(); }, 30);
        return;
      }
      if (k === 'rect' || k === 'frame') {
        e.preventDefault();
        const d = { id: uid(), kind: k, x: at.x, y: at.y, w: 0, h: 0 };
        draft.value = d;
        drag(e, (dx, dy) => { d.w = dx / z; d.h = dy / z; }, () => {
          let { x, y, w, h } = d;
          if (w < 0) { x += w; w = -w; } if (h < 0) { y += h; h = -h; }
          draft.value = null;
          if (k === 'rect') { if (w * z < 6 || h * z < 6) { w = 240 / z; h = 160 / z; } st.items.push({ id: d.id, kind: 'rect', x, y, w, h }); selItem.value = d.id; }
          else addFrame(x, y, w * z > 30 && h * z > 30 ? { fmt: 'own', w: Math.round(w), h: Math.round(h) } : { fmt: newFmt.value });
          setTool('select');
        });
        return;
      }
      if (k === 'pen') {
        e.preventDefault();
        const d = { id: uid(), kind: 'path', pts: [[Math.round(at.x), Math.round(at.y)]], width: 3 / z };
        draft.value = d;
        drag(e, (dx, dy, ev) => { const p = toWorld(ev.clientX, ev.clientY); d.pts.push([Math.round(p.x), Math.round(p.y)]); }, () => {
          draft.value = null;
          if (d.pts.length > 1) { const xs = d.pts.map(p => p[0]), ys = d.pts.map(p => p[1]); const x = Math.min(...xs), y = Math.min(...ys); st.items.push({ ...d, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }); }
        });
        return;
      }
      sel.value = ''; selItem.value = ''; editing.value = ''; playing.value = '';
      pan(e);
    }
    function addFrame(x, y, f) {
      const used = new Set([...Object.keys(st.frames), ...blanks.value.map(b => b.name)]);
      let n = 1; while (used.has(`rahmen-${n}.html`)) n++;
      const it = { id: uid(), kind: 'frame', name: `rahmen-${n}.html`, x, y, ...f };
      st.items.push(it); selItem.value = it.id; sel.value = ''; save();
      nextTick(() => { const i = document.querySelector('.aic-ta'); if (i) i.focus(); });
    }
    function moveFrame(e, n) {
      if (e.button !== 0 || e.target.closest('button')) return;
      if (DRAW.has(tool.value)) { ground(e); return; }
      if (tool.value === 'hand' || space) { pan(e); return; }
      sel.value = n; selItem.value = ''; letGo();
      const p = st.frames[n], ox = p.x, oy = p.y, z = st.view.z;
      drag(e, (dx, dy) => { p.x = Math.round(ox + dx / z); p.y = Math.round(oy + dy / z); });
    }
    function moveItem(e, it) {
      if (e.button !== 0 || e.target.closest('button') || (editing.value === it.id && e.target.closest('textarea'))) return;
      if (DRAW.has(tool.value)) { ground(e); return; }
      if (tool.value === 'hand' || space) { pan(e); return; }
      e.preventDefault();
      selItem.value = it.id; sel.value = ''; letGo();
      const ox = it.x, oy = it.y, z = st.view.z, pts = it.pts ? it.pts.map(p => [...p]) : null;
      let moved = false;
      drag(e, (dx, dy) => { moved = moved || Math.abs(dx) + Math.abs(dy) > 3; it.x = ox + dx / z; it.y = oy + dy / z; if (pts) it.pts = pts.map(([a, b]) => [Math.round(a + dx / z), Math.round(b + dy / z)]); },
        () => { if (!moved && (it.kind === 'text' || it.kind === 'note')) { editing.value = it.id; nextTick(() => { const ta = el.value.querySelector(`[data-item="${it.id}"] textarea`); if (ta) ta.focus(); }); } });
    }
    function resizeItem(e, it) {
      if (e.button !== 0) return;
      e.preventDefault();
      const ow = it.kind === 'frame' ? dims(it)[0] : it.w, oh = it.kind === 'frame' ? dims(it)[1] : it.h, z = st.view.z;
      drag(e, (dx, dy) => {
        const w = Math.max(20, Math.round(ow + dx / z)), h = Math.max(20, Math.round(oh + dy / z));
        if (it.kind === 'frame') { it.fmt = 'own'; it.w = w; it.h = h; } else { it.w = w; it.h = h; }
      });
    }
    function textDone(it) { editing.value = ''; if (!(it.text || '').trim()) dropItem(it.id); }
    // a thing on the canvas chosen: a page element chosen before is let go, and the keys come to the canvas again
    // (not to a page or a field that still has them)
    function letGo() {
      picked.value = null; menu.value = null; itemMenu.value = null;
      const a = document.activeElement;
      if (a && a !== document.body && (a.tagName === 'IFRAME' || (el.value && el.value.contains(a)))) a.blur();
    }
    // the right-click menu of a thing on the canvas (box, text, line, note, empty frame)
    const itemMenu = ref(null);
    function openItemMenu(e, it) {
      selItem.value = it.id; sel.value = ''; letGo();
      const r = el.value.getBoundingClientRect();
      itemMenu.value = { x: Math.max(8, Math.min(e.clientX - r.left, el.value.clientWidth - 240)), y: Math.max(8, Math.min(e.clientY - r.top, el.value.clientHeight - 200)) };
    }
    function itemAct(a) {
      itemMenu.value = null;
      const i = st.items.findIndex(x => x.id === selItem.value); if (i < 0) return;
      const it = st.items[i];
      if (a === 'del') { dropItem(it.id); return; }
      if (a === 'dup') {
        const d = 24 / st.view.z, c = JSON.parse(JSON.stringify(it));
        c.id = uid(); c.x += d; c.y += d;
        if (c.pts) c.pts = c.pts.map(([x, y]) => [Math.round(x + d), Math.round(y + d)]);
        if (c.kind === 'frame') { const used = new Set([...Object.keys(st.frames), ...blanks.value.map(b => b.name)]); let n = 1; while (used.has(`rahmen-${n}.html`)) n++; c.name = `rahmen-${n}.html`; }
        st.items.push(c); selItem.value = c.id;
      }
      else if (a === 'front') { st.items.splice(i, 1); st.items.push(it); }
      else if (a === 'back') { st.items.splice(i, 1); st.items.unshift(it); }
      save();
    }
    const dropItem = id => { st.items = st.items.filter(i => i.id !== id); if (selItem.value === id) selItem.value = ''; save(); };
    function setFormat(n, fmt) { const p = st.frames[n]; if (!p) return; p.fmt = fmt; delete p.w; delete p.h; dd.value = ''; save(); }
    function setBlankFormat(it, fmt) { it.fmt = fmt; delete it.w; delete it.h; dd.value = ''; save(); }
    const pathOf = it => it.pts.map(([x, y], i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ');
    const selected = computed(() => st.items.find(i => i.id === selItem.value) || null);

    // picking: the frames are told to pick, and the one clicked answers; Ctrl/⌘ + wheel over a page zooms the canvas
    const frames = {};
    const frameRef = n => e => { if (e) frames[n] = e; else delete frames[n]; };
    const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    function tellPick() { for (const f of Object.values(frames)) try { f.contentWindow.postMessage({ trinityPick: tool.value === 'pick', color: accent() }, '*'); } catch { /* gone */ } }
    function setTool(k) { tool.value = k; if (k !== 'select') { playing.value = ''; editing.value = ''; } tellPick(); }
    function onMsg(e) {
      const name = Object.keys(frames).find(n => frames[n].contentWindow === e.source); if (!name) return;
      const w = e.data && e.data.trinityWheel;
      if (w) {
        const fr = frames[name].getBoundingClientRect(), r = el.value.getBoundingClientRect(), z = st.view.z;
        zoomBy(Number(w.dy) || 0, fr.left - r.left + (Number(w.x) || 0) * z, fr.top - r.top + (Number(w.y) || 0) * z);
        return;
      }
      if (e.data && e.data.trinityGone) { if (picked.value && picked.value.page === name) picked.value = null; return; }
      const k = e.data && e.data.trinityKey;
      if (k) { elementKey(String(k.key || ''), !!k.ctrl, !!k.shift); return; }
      const inf = e.data && e.data.trinityInfo;
      if (inf) { if (picked.value && picked.value.page === name) picked.value.info = cleanInfo(inf); return; }
      const d = e.data && e.data.trinityPicked; if (!d) return;
      picked.value = { page: name, sel: String(d.sel || '').slice(0, 200), text: String(d.text || '').slice(0, 80), html: String(d.html || '').slice(0, 600), path: cleanPath(d.path), info: cleanInfo(d.info), pal: (Array.isArray(d.pal) ? d.pal : []).map(String).slice(0, 10), tree: cleanTree(d.tree) };
      if (d.menu) { const fr = frames[name].getBoundingClientRect(), r = el.value.getBoundingClientRect(), z = st.view.z; openMenu(fr.left - r.left + (Number(d.menu.x) || 0) * z, fr.top - r.top + (Number(d.menu.y) || 0) * z); }
      else menu.value = null;
      ptab.value = 'props';
      sel.value = name; selItem.value = '';
    }
    const loaded = n => {
      tellPick();
      if (n in pend) { const p = pend[n]; delete pend[n]; if (p) post(n, { trinitySelect: { path: p } }); }
    };

    // Eigenschaften (design entwicklung/design/eigenschaften.html): the picked element, changed by hand as on Claude's
    // canvas. Every change is a step on the page's newest version (style, text, remove, dup, paste, up, down, group,
    // ungroup). A style or text step shows at once (the page's script applies it); the others load the page anew from
    // its source with all steps, parsed here and never run. Rückgängig takes the last step back; „Als Fassung
    // speichern“ puts the result into the chat as the page's next version.
    const ptab = ref('props');
    const saved = ref('');
    const menu = ref(null);       // the right-click menu: { x, y } on the canvas
    const clip = ref('');         // what Kopieren took: an element's HTML
    const badEdit = ref(false);
    const INFO = ['tag', 'text', 'ff', 'fs', 'fw', 'color', 'bg', 'pad', 'mar', 'bw', 'bc', 'br', 'ta', 'lh', 'w', 'h', 'op', 'disp', 'dir', 'gap'];
    const cleanInfo = i => { const o = {}; for (const k of INFO) o[k] = String((i || {})[k] ?? '').slice(0, 2000); o.leaf = !!(i || {}).leaf; return o; };
    const cleanPath = a => (Array.isArray(a) ? a : []).map(Number).filter(n => Number.isInteger(n) && n >= 0).slice(0, 40);
    const cleanTree = tr => (Array.isArray(tr) ? tr : []).slice(0, 400).map(n => ({ p: cleanPath(n.p), t: String(n.t || '').slice(0, 20), c: String(n.c || '').slice(0, 40), x: String(n.x || '').slice(0, 40), d: Math.min(12, Math.max(0, Number(n.d) || 0)), h: !!n.h }));
    const px = v => { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n * 10) / 10 : ''; };
    // the colour field wants #rrggbb; without a colour it starts at black (or white: base 255)
    function hex(c, base = 0) {
      const m = /(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)/.exec(String(c || '')) || [0, base, base, base];
      return '#' + [m[1], m[2], m[3]].map(x => Math.max(0, Math.min(255, Math.round(+x))).toString(16).padStart(2, '0')).join('');
    }
    const clear = c => !c || /,\s*0\)$/.test(c) || c === 'transparent';
    const edOf = n => edits[n] || (edits[n] = { ops: [], redo: [] });
    const samePath = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    const srcOf = n => { const f = list.value.find(x => x.name === n); return f ? f.html : ''; };
    const htmlOf = n => { const e = edits[n]; return e && e.ops.length ? applyOps(srcOf(n), e.ops) : srcOf(n); };
    // (a copy: Vue's reactive arrays cannot be sent)
    const post = (n, msg) => { const f = frames[n]; if (f) try { f.contentWindow.postMessage(JSON.parse(JSON.stringify(msg)), '*'); } catch { /* gone */ } };
    let gen = 0;
    const pend = {};
    // the page anew with its steps; the element at selPath is chosen again once it has loaded
    function rerender(n, selPath) {
      const h = htmlOf(n);
      if (h == null) { badEdit.value = true; return; }
      pend[n] = selPath || null;
      docs[n] = withPick(h) + '<!--' + (++gen) + '-->';
    }
    const pageEd = computed(() => (picked.value && edits[picked.value.page]) || { ops: [], redo: [] });
    // counted as the person sees it: each property changed, each element added, moved or removed
    const editCount = computed(() => pageEd.value.ops.reduce((n, o) => n + (o.op === 'style' ? Object.keys(o.css).length : 1), 0));
    const changed = k => !!picked.value && pageEd.value.ops.some(o => samePath(o.path, picked.value.path) && (k === 'text' ? o.op === 'text' : o.op === 'style' && k in o.css));
    function push(n, o) { const e = edOf(n); e.ops.push(o); e.redo = []; saved.value = ''; badEdit.value = false; }
    function setProp(css, text) {
      const p = picked.value; if (!p || !p.path.length) return;
      const e = edOf(p.page), last = e.ops[e.ops.length - 1];
      if (css) {
        if (last && last.op === 'style' && samePath(last.path, p.path)) { Object.assign(last.css, css); e.redo = []; saved.value = ''; }
        else push(p.page, { op: 'style', path: [...p.path], tag: p.info.tag, css: { ...css } });
      }
      if (text != null) {
        if (last && last.op === 'text' && samePath(last.path, p.path)) last.text = text;
        else push(p.page, { op: 'text', path: [...p.path], tag: p.info.tag, text });
      }
      post(p.page, { trinityEdit: { css: css || null, ...(text != null ? { text } : {}) } });
    }
    const setPx = (prop, v) => { const n = parseFloat(v); if (Number.isFinite(n) && n >= 0) setProp({ [prop]: n + 'px' }); };
    const setSize = (prop, v) => { const s = String(v).trim(); if (!s) setProp({ [prop]: 'auto' }); else setPx(prop, s); };
    function setBorder(v) { const n = parseFloat(v); if (!Number.isFinite(n) || n < 0) return; setProp(n ? { 'border-width': n + 'px', 'border-style': 'solid' } : { 'border-width': '0px', 'border-style': 'none' }); }
    const layoutOf = i => (i.disp === 'grid' || i.disp === 'inline-grid' ? 'grid' : /flex/.test(i.disp) ? (/column/.test(i.dir) ? 'col' : 'row') : 'block');
    function setLayout(v) { setProp(v === 'grid' ? { display: 'grid' } : v === 'row' ? { display: 'flex', 'flex-direction': 'row' } : v === 'col' ? { display: 'flex', 'flex-direction': 'column' } : { display: 'block' }); }
    const setOpacity = v => { const n = parseFloat(v); if (Number.isFinite(n)) setProp({ opacity: String(Math.max(0, Math.min(100, n)) / 100) }); };
    const hidden = computed(() => !!picked.value && picked.value.info.disp === 'none');

    // Ansehen (as Claude's focus view): one page alone, as on its device, fitted to the canvas and usable; ← → the
    // next page, Esc back. An element picked on it is marked there too.
    const focus = ref('');
    const stage = reactive({ w: 800, h: 600 });
    // what can be looked at: the chat's pages and the empty frames drawn by hand (an empty frame shows a blank page)
    const BLANK = '<!doctype html><html><body style="margin:0;background:white"></body></html>';
    const focusList = computed(() => [...list.value.map(f => ({ name: f.name, p: st.frames[f.name] || {}, doc: docs[f.name] })), ...blanks.value.map(b => ({ name: b.name, p: b, doc: BLANK, blank: b.id }))]);
    const focusF = computed(() => focusList.value.find(f => f.name === focus.value) || null);
    // the device the page is seen on: chosen by its format (a post or story on a phone, a web page or slide on a
    // screen, A4 without one) or picked in the head. A web or phone page is laid out at the device's own width, as a
    // browser would; a fixed format (post, story, slide …) is fitted into the device's screen.
    const DEVICES = { phone: [390, 844, 12, 0], tablet: [820, 1180, 16, 0], desktop: [1440, 900, 12, 70], none: [0, 0, 0, 0] };
    const devPick = ref('');
    // the free room under the head, measured (the head wraps when the panel is narrow)
    const fst = reactive({ w: 800, h: 600 }); let fro = null;
    const fstageRef = e => { if (fro) { fro.disconnect(); fro = null; } if (!e) return; const m = () => { fst.w = e.clientWidth; fst.h = e.clientHeight; }; m(); fro = new ResizeObserver(m); fro.observe(e); };
    const devAuto = computed(() => { const p = focusF.value && focusF.value.p; const k = p && p.fmt; return ['phone', 'story', 'post', 'square'].includes(k) ? 'phone' : ['web', 'slide'].includes(k) || k === 'own' && p.w > p.h ? 'desktop' : 'none'; });
    const focusDev = computed(() => devPick.value || devAuto.value);
    const focusV = computed(() => {
      const f = focusF.value; if (!f) return null;
      const [fw, fh] = dims(f.p), fmt = f.p.fmt, dev = focusDev.value;
      const W = fst.w - 48, H = fst.h - 48;
      if (dev === 'none') { const k = Math.min(W / fw, H / fh, 1); return { dev, k, sw: fw * k, sh: fh * k, iw: fw, ih: fh, ik: k, ox: 0, oy: 0, pct: k }; }
      let [dw, dh, b, foot] = DEVICES[dev];
      if (dev === 'tablet' && fw > fh) [dw, dh] = [dh, dw];
      const k = Math.min((W - 2 * b) / dw, (H - 2 * b - foot) / dh, 1);
      const sw = dw * k, sh = dh * k;
      if (fmt === 'web' || fmt === 'phone') return { dev, k, sw, sh, iw: dw, ih: dh, ik: k, ox: 0, oy: 0, pct: k };
      const c = Math.min(dw / fw, dh / fh) * k;
      return { dev, k, sw, sh, iw: fw, ih: fh, ik: c, ox: (sw - fw * c) / 2, oy: (sh - fh * c) / 2, pct: c };
    });
    const focusK = computed(() => focusV.value ? focusV.value.pct : 1);
    const focusI = computed(() => focusList.value.findIndex(f => f.name === focus.value));

    function openFocus(n) { dd.value = ''; menu.value = null; itemMenu.value = null; playing.value = ''; focus.value = n; markFocus(); }
    function markFocus() { const f = focusF.value; if (!f) return; if (f.blank) { sel.value = ''; selItem.value = f.blank; } else { sel.value = f.name; selItem.value = ''; } }
    function closeFocus() { const n = focus.value; focus.value = ''; if (n) nextTick(() => focusFrame(n)); }
    function stepFocus(d) { const l = focusList.value; if (!l.length) return; focus.value = l[(focusI.value + d + l.length) % l.length].name; markFocus(); }
    function focusLoaded(e) {
      const p = picked.value;
      if (p && p.page === focus.value) try { e.target.contentWindow.postMessage(JSON.parse(JSON.stringify({ trinityPick: false, color: accent() })), '*'); e.target.contentWindow.postMessage(JSON.parse(JSON.stringify({ trinitySelect: { path: p.path } })), '*'); } catch { /* gone */ }
    }

    // the right-click menu and the keys: as on Claude's canvas
    function act(a) {
      menu.value = null;
      if (a === 'undo' || a === 'redo') { undoRedo(a); return; }
      const p = picked.value; if (!p || !p.path.length) return;
      if (a === 'hide') { setProp({ display: hidden.value ? 'revert' : 'none' }); return; }
      const n = p.page, path = [...p.path], tag = p.info.tag, last = path[path.length - 1], up = path.slice(0, -1);
      const doc = new DOMParser().parseFromString(htmlOf(n) || '', 'text/html'), node = nodeAt(doc, path);
      if (!node || node.tagName.toLowerCase() !== tag) { badEdit.value = true; return; }
      if (a === 'copy' || a === 'cut' || a === 'html') {
        clip.value = node.outerHTML;
        try { if (navigator.clipboard) navigator.clipboard.writeText(node.outerHTML).catch(() => {}); } catch { /* not allowed */ }
        if (a !== 'cut') return;
      }
      let o = null, to = null;
      if (a === 'del' || a === 'cut') { o = { op: 'remove' }; to = up.length > 1 ? up : null; }
      else if (a === 'dup') { o = { op: 'dup' }; to = [...up, last + 1]; }
      else if (a === 'paste') { if (!clip.value) return; o = { op: 'paste', html: clip.value }; to = [...up, last + 1]; }
      else if (a === 'up') { if (!node.previousElementSibling) return; o = { op: 'up' }; to = [...up, last - 1]; }
      else if (a === 'down') { if (!node.nextElementSibling) return; o = { op: 'down' }; to = [...up, last + 1]; }
      else if (a === 'group') { o = { op: 'group' }; to = path; }
      else if (a === 'ungroup') { if (!node.children.length) return; o = { op: 'ungroup' }; to = path; }
      if (!o) return;
      push(n, { ...o, path, tag });
      if (!to) picked.value = null;
      rerender(n, to);
    }
    function undoRedo(a) {
      const p = picked.value;
      const n = p && edits[p.page] ? p.page : Object.keys(edits).find(k => (a === 'undo' ? edits[k].ops : edits[k].redo).length);
      if (!n) return;
      const e = edOf(n);
      if (a === 'undo') { if (!e.ops.length) return; e.redo.push(e.ops.pop()); } else { if (!e.redo.length) return; e.ops.push(e.redo.pop()); }
      saved.value = ''; badEdit.value = false;
      rerender(n, p && p.page === n ? p.path : null);
    }
    const anyEdits = () => Object.values(edits).some(e => e.ops.length || e.redo.length);
    function elementKey(key, ctrl, shift) {
      const l = key.toLowerCase();
      if (ctrl && l === 'z') { if (!anyEdits()) return false; undoRedo(shift ? 'redo' : 'undo'); return true; }
      if (ctrl && l === 'y') { if (!anyEdits()) return false; undoRedo('redo'); return true; }
      if (!picked.value) return false;
      if (key === 'Escape') { closeProps(); return true; }
      if (key === 'Delete' || key === 'Backspace') { act('del'); return true; }
      if (key === '[') { act('up'); return true; }
      if (key === ']') { act('down'); return true; }
      if (ctrl) { const m = { d: 'dup', c: 'copy', x: 'cut', v: 'paste', g: shift ? 'ungroup' : 'group', h: shift ? 'hide' : '' }[l]; if (m) { act(m); return true; } }
      return false;
    }
    function openMenu(x, y) {
      const h = el.value; if (!h) return;
      menu.value = { x: Math.max(8, Math.min(x, h.clientWidth - 260)), y: Math.max(8, Math.min(y, h.clientHeight - 470)) };
    }
    // in the select tool: a double click goes into the page (and a right click opens the menu there)
    function intoFrame(e, n, withMenu) {
      if (playing.value === n || !frames[n]) return;
      const fr = frames[n].getBoundingClientRect(), z = st.view.z;
      setTool('pick');
      post(n, { trinityAt: { x: (e.clientX - fr.left) / z, y: (e.clientY - fr.top) / z, menu: withMenu } });
    }
    const selectPath = path => { if (picked.value) post(picked.value.page, { trinitySelect: { path } }); };
    function discard() { const p = picked.value; if (!p) return; delete edits[p.page]; picked.value = null; rerender(p.page, null); }
    const nextVer = computed(() => { const p = picked.value && pages.value.find(x => x.name === picked.value.page); return p ? p.versions.length + 1 : 2; });
    function saveEdits() {
      const p = picked.value; if (!p || !editCount.value) return;
      const out = htmlOf(p.page);
      if (!out) { badEdit.value = true; return; }
      badEdit.value = false;
      const n = editCount.value, ver = nextVer.value;
      addHandVersion(p.page, out, t('cvs.p.hand', { what: p.sel.split(' > ').pop(), n }));
      delete edits[p.page];
      saved.value = t('cvs.p.saved', { n: ver });
      picked.value = null;
    }
    const closeProps = () => { picked.value = null; badEdit.value = false; menu.value = null; };
    watch(picked, (v, old) => {
      if (!v && old) post(old.page, { trinityDrop: 1 });
      if (v) nextTick(() => { const r = el.value && el.value.querySelector('.lc-ly.on'); if (r) r.scrollIntoView({ block: 'nearest' }); });
    });
    const FW = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];
    const K = computed(() => t('cvs.k.ctrl'));

    // pages taken off the canvas (Delete on a chosen page, or its ×): back with their next version, or with „Zurückholen“
    function hidePage(n) { const f = list.value.find(x => x.name === n); if (!f) return; st.gone[n] = f.n; if (sel.value === n) sel.value = ''; if (picked.value && picked.value.page === n) picked.value = null; save(); }
    const goneN = computed(() => pages.value.filter(p => st.gone[p.name] >= p.versions.length).length);
    function bringBack() { st.gone = {}; save(); }


    // the instruction goes into the chat: what was picked or the empty frame chosen, the notes and texts, and that
    // the whole page comes back (as its next version, or as the page of the empty frame)
    const notesText = computed(() => st.items.filter(i => (i.kind === 'note' || i.kind === 'text') && (i.text || '').trim()).map(i => i.text.trim()));
    // the question from the chat (its chip shows what is chosen here): what Trinity needs goes around it, and the
    // choice counts for this one message
    function wrap(raw) {
      const blank = selected.value && selected.value.kind === 'frame' ? selected.value : null;
      const notes = notesText.value.length ? '\n\n' + t('cvs.ask.notes') + '\n' + notesText.value.map(x => '- ' + x).join('\n') : '';
      let q;
      if (blank) {
        const [w, h] = dims(blank);
        q = t('cvs.ask.blank', { page: blank.name, w, h, fmt: blank.fmt === 'own' ? `${w}×${h}` : t('cvs.fmt.' + blank.fmt) }) + '\n\n' + raw.trim() + notes;
      } else {
        const page = picked.value ? picked.value.page : sel.value || '';
        if (!page) return raw;
        q = t('cvs.ask.page', { page });
        if (picked.value) q += ' ' + t('cvs.ask.el', { sel: picked.value.sel, text: picked.value.text }) + '\n```html\n' + picked.value.html + '\n```';
        q += '\n\n' + raw.trim() + notes + '\n\n' + t('cvs.ask.back', { page });
      }
      picked.value = null; sel.value = ''; selItem.value = ''; setTool('select');
      return q.trim();
    }
    const chosen = computed(() => {
      if (picked.value) return { label: picked.value.sel.split(' > ').pop(), page: picked.value.page };
      if (selected.value && selected.value.kind === 'frame') return { label: selected.value.name, page: t('cvs.blank') };
      if (sel.value) return { label: sel.value, page: t('cvs.s') };
      return null;
    });
    watch(chosen, c => { canvasAsk.ref = c; }, { immediate: true });
    canvasAsk.wrap = wrap;
    canvasAsk.drop = () => { picked.value = null; sel.value = ''; selItem.value = ''; };
    onBeforeUnmount(() => { if (canvasAsk.wrap === wrap) { canvasAsk.ref = null; canvasAsk.wrap = null; canvasAsk.drop = null; } });

    let ro = null;
    onMounted(() => {
      window.addEventListener('message', onMsg); document.addEventListener('keydown', keyDown); document.addEventListener('keyup', keyUp);
      el.value.addEventListener('wheel', wheel, { passive: false });
      const measure = () => { if (el.value) { stage.w = el.value.clientWidth; stage.h = el.value.clientHeight; } };
      measure(); ro = new ResizeObserver(measure); ro.observe(el.value);
      if (!fitted) nextTick(fit);
    });
    onBeforeUnmount(() => { if (ro) ro.disconnect(); window.removeEventListener('message', onMsg); document.removeEventListener('keydown', keyDown); document.removeEventListener('keyup', keyUp); el.value && el.value.removeEventListener('wheel', wheel); clearTimeout(saveT); });

    const fmtName = p => (p.fmt === 'own' ? `${p.w}×${p.h}` : t('cvs.fmt.' + (p.fmt || 'web')));
    const fmtLabel = n => fmtName(st.frames[n] || {});
    const TOOLS = [['select', 'draw-arrow', 'V'], ['hand', 'draw-hand', 'H'], ['text', 'draw-text', 'T'], ['frame', 'pages', 'F'], ['rect', 'draw-rect', 'R'], ['pen', 'draw-pen', 'P'], ['note', 'notes', 'N'], ['pick', 'chat', 'Z']];
    // the dots of the ground move and scale with the view (every 24 canvas px; sparser when far out)
    const dots = computed(() => {
      const v = st.view; let step = 24 * v.z;
      while (step < 12) step *= 4;
      return { backgroundSize: step + 'px ' + step + 'px', backgroundPosition: v.x + 'px ' + v.y + 'px' };
    });
    return { t, dots, ptab, edits, saved, px, hex, clear, editCount, changed, setProp, setPx, setSize, setBorder, setLayout, layoutOf, setOpacity, hidden, discard, saveEdits, nextVer, badEdit, closeProps, FW, K, menu, clip, act, openMenu, intoFrame, selectPath, samePath, pageEd, hidePage, goneN, bringBack, focus, focusF, focusK, focusI, focusDev, focusV, focusList, fstageRef, devPick, devAuto, openFocus, closeFocus, stepFocus, focusLoaded, zoomToSel, itemMenu, openItemMenu, itemAct, st, list, sizeOf, dims, docs, tool, setTool, sel, selItem, selected, playing, dd, picked, el, draft, editing, newFmt, ground, moveFrame, moveItem, resizeItem, dropItem, textDone, setFormat, setBlankFormat, pathOf, frameRef, loaded, fit, setZoom,  fmtLabel, fmtName, FORMATS: Object.keys(FORMATS), TOOLS, save, notesText, chat };
  },
  template: `
  <div ref="el" class="lc" :class="'lc-t-' + tool" :style="dots" @pointerdown="ground">
    <div class="lc-world" :style="{ transform: 'translate(' + st.view.x + 'px,' + st.view.y + 'px) scale(' + st.view.z + ')' }">
      <div v-for="f in list" :key="f.name" class="lc-frame" :class="{ sel: sel === f.name, play: playing === f.name }" :style="{ left: st.frames[f.name].x + 'px', top: st.frames[f.name].y + 'px', width: sizeOf(f)[0] + 'px' }">
        <header :style="{ transform: 'scale(' + (1 / st.view.z) + ')', width: (sizeOf(f)[0] * st.view.z) + 'px' }" @pointerdown.stop="moveFrame($event, f.name)" @dblclick="openFocus(f.name)">
          <button class="lc-view" type="button" :aria-label="t('cvs.focus')" :title="t('cvs.focus')" @pointerdown.stop @click.stop="openFocus(f.name)">▷</button><b>{{ f.name }}</b><i>{{ t('pv.ver', { n: f.n }) }}<template v-if="f.writing"> · {{ t('cvs.writing') }}</template></i>
          <span class="lc-acts" @pointerdown.stop>
          <span class="tflt-dd">
            <button class="lc-chip" type="button" aria-haspopup="menu" :aria-expanded="String(dd === 'fmt:' + f.name)" @click.stop="dd = dd === 'fmt:' + f.name ? '' : 'fmt:' + f.name">{{ fmtLabel(f.name) }} ▾</button>
            <div v-if="dd === 'fmt:' + f.name" class="tflt-pop lc-pop-l" role="menu" @pointerdown.stop>
              <button v-for="k in FORMATS" :key="k" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(st.frames[f.name].fmt === k)" @click="setFormat(f.name, k)"><span class="cbx"></span>{{ t('cvs.fmt.' + k) }}</button>
            </div>
          </span>
          <button class="lc-chip" type="button" :aria-pressed="String(playing === f.name)" @click.stop="playing = playing === f.name ? '' : f.name; setTool('select')">{{ playing === f.name ? t('cvs.stop') : t('cvs.play') }}</button>
          <button v-if="!f.writing" class="lc-chip" type="button" :aria-label="t('cvs.frame.hide')" :title="t('cvs.frame.hide')" @click.stop="hidePage(f.name)">×</button>
          </span>
        </header>
        <div class="lc-box" :style="{ height: sizeOf(f)[1] + 'px' }" @dblclick="intoFrame($event, f.name, false)" @contextmenu.prevent="intoFrame($event, f.name, true)">
          <iframe :ref="frameRef(f.name)" :srcdoc="docs[f.name]" sandbox="allow-scripts" :title="f.name" :style="{ width: sizeOf(f)[0] + 'px', height: sizeOf(f)[1] + 'px' }" @load="loaded(f.name)"></iframe>
        </div>
      </div>

      <template v-for="it in st.items" :key="it.id">
        <div v-if="it.kind === 'frame'" class="lc-frame lc-blank" :class="{ sel: selItem === it.id }" :data-item="it.id" :style="{ left: it.x + 'px', top: it.y + 'px', width: dims(it)[0] + 'px' }">
          <header :style="{ transform: 'scale(' + (1 / st.view.z) + ')', width: (dims(it)[0] * st.view.z) + 'px' }" @pointerdown.stop="moveItem($event, it)">
            <button class="lc-view" type="button" :aria-label="t('cvs.focus')" :title="t('cvs.focus')" @pointerdown.stop @click.stop="openFocus(it.name)">▷</button><b>{{ it.name }}</b><i>{{ t('cvs.blank') }}</i>
            <span class="lc-acts" @pointerdown.stop>
            <span class="tflt-dd">
              <button class="lc-chip" type="button" aria-haspopup="menu" :aria-expanded="String(dd === 'bfmt:' + it.id)" @click.stop="dd = dd === 'bfmt:' + it.id ? '' : 'bfmt:' + it.id">{{ fmtName(it) }} ▾</button>
              <div v-if="dd === 'bfmt:' + it.id" class="tflt-pop lc-pop-l" role="menu" @pointerdown.stop>
                <button v-for="k in FORMATS" :key="k" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(it.fmt === k)" @click="setBlankFormat(it, k)"><span class="cbx"></span>{{ t('cvs.fmt.' + k) }}</button>
              </div>
            </span>
            <button class="lc-chip" type="button" :aria-label="t('cvs.del')" :title="t('cvs.del')" @click.stop="dropItem(it.id)">×</button>
            </span>
          </header>
          <div class="lc-box lc-empty-box" :style="{ height: dims(it)[1] + 'px' }" @pointerdown.stop="moveItem($event, it)" @contextmenu.prevent.stop="openItemMenu($event, it)"><p :style="{ fontSize: (14 / st.view.z) + 'px' }">{{ t('cvs.blank.d') }}</p></div>
          <span v-if="selItem === it.id" class="lc-size" :style="{ transform: 'scale(' + (1 / st.view.z) + ')' }" @pointerdown.stop="resizeItem($event, it)"></span>
        </div>
        <div v-else-if="it.kind === 'note'" class="lc-note" :class="{ sel: selItem === it.id }" :data-item="it.id" :style="{ left: it.x + 'px', top: it.y + 'px', transform: 'scale(' + (1 / st.view.z) + ')' }" @pointerdown.stop="moveItem($event, it)" @contextmenu.prevent.stop="openItemMenu($event, it)">
          <button class="lc-x" type="button" :aria-label="t('cvs.note.del')" :title="t('cvs.note.del')" @click="dropItem(it.id)">×</button>
          <textarea v-model="it.text" rows="3" :placeholder="t('cvs.note.ph')" :aria-label="t('cvs.note')" @input="save" @focus="editing = it.id"></textarea>
        </div>
        <div v-else-if="it.kind === 'text'" class="lc-text" :class="{ sel: selItem === it.id, edit: editing === it.id }" :data-item="it.id" :style="{ left: it.x + 'px', top: it.y + 'px', fontSize: it.size + 'px' }" @pointerdown.stop="moveItem($event, it)" @contextmenu.prevent.stop="openItemMenu($event, it)">
          <textarea v-if="editing === it.id" v-model="it.text" :rows="Math.max(1, it.text.split('\\n').length)" :placeholder="t('cvs.text.ph')" :aria-label="t('cvs.tool.text')" :style="{ width: Math.max(4, ...it.text.split('\\n').map(l => l.length + 1)) + 'ch' }" @input="save" @blur="textDone(it)" @keydown.escape.stop="$event.target.blur()"></textarea>
          <span v-else>{{ it.text }}</span>
        </div>
        <div v-else-if="it.kind === 'rect'" class="lc-rect" :class="{ sel: selItem === it.id }" :data-item="it.id" :style="{ left: it.x + 'px', top: it.y + 'px', width: it.w + 'px', height: it.h + 'px', borderWidth: (2 / st.view.z) + 'px' }" @pointerdown.stop="moveItem($event, it)" @contextmenu.prevent.stop="openItemMenu($event, it)">
          <span v-if="selItem === it.id" class="lc-size" :style="{ transform: 'scale(' + (1 / st.view.z) + ')' }" @pointerdown.stop="resizeItem($event, it)"></span>
        </div>
        <svg v-else-if="it.kind === 'path'" class="lc-path" :class="{ sel: selItem === it.id }" :data-item="it.id" :style="{ left: '0px', top: '0px' }" width="1" height="1" overflow="visible" aria-hidden="true">
          <path :d="pathOf(it)" :stroke-width="it.width" fill="none" stroke-linecap="round" stroke-linejoin="round" @pointerdown.stop="moveItem($event, it)" @contextmenu.prevent.stop="openItemMenu($event, it)"></path>
        </svg>
      </template>

      <button v-if="selected && (selected.kind === 'rect' || selected.kind === 'text' || selected.kind === 'path') && editing !== selected.id" class="lc-chip lc-itemx" type="button" :style="{ left: selected.x + 'px', top: selected.y + 'px', transform: 'translate(-100%, -100%) scale(' + (1 / st.view.z) + ')' }" :aria-label="t('cvs.del')" :title="t('cvs.del') + ' (' + t('cvs.k.del') + ')'" @pointerdown.stop @click="dropItem(selected.id)">×</button>
      <div v-if="draft && (draft.kind === 'rect' || draft.kind === 'frame')" class="lc-rect lc-draft" :style="{ left: Math.min(draft.x, draft.x + draft.w) + 'px', top: Math.min(draft.y, draft.y + draft.h) + 'px', width: Math.abs(draft.w) + 'px', height: Math.abs(draft.h) + 'px', borderWidth: (2 / st.view.z) + 'px' }"></div>
      <svg v-if="draft && draft.kind === 'path'" class="lc-path" width="1" height="1" overflow="visible" aria-hidden="true"><path :d="pathOf(draft)" :stroke-width="draft.width" fill="none" stroke-linecap="round" stroke-linejoin="round"></path></svg>
    </div>

    <div v-if="!list.length && !st.items.length" class="pv-empty lc-empty"><b>{{ t('cvs.none.t') }}</b><p>{{ t('cvs.none.d') }}</p></div>

    <div class="lc-bar" @pointerdown.stop>
      <template v-for="[k, ic, key] in TOOLS" :key="k">
        <span v-if="k === 'frame'" class="tflt-dd lc-tool">
          <button class="icon-btn" type="button" :class="{ on: tool === k }" :aria-pressed="String(tool === k)" :title="t('cvs.tool.frame') + ' (F) · ' + t('cvs.fmt.' + newFmt)" :aria-label="t('cvs.tool.frame')" @click="setTool(k)"><Icon :name="ic" /></button>
          <button class="lc-more" type="button" aria-haspopup="menu" :aria-expanded="String(dd === 'newfmt')" :aria-label="t('cvs.fmt.pick')" :title="t('cvs.fmt.pick')" @click="dd = dd === 'newfmt' ? '' : 'newfmt'">▾</button>
          <div v-if="dd === 'newfmt'" class="tflt-pop lc-up" role="menu">
            <button v-for="f in FORMATS" :key="f" class="tflt-opt" type="button" role="menuitemradio" :aria-checked="String(newFmt === f)" @click="newFmt = f; dd = ''; setTool('frame')"><span class="cbx"></span>{{ t('cvs.fmt.' + f) }}</button>
          </div>
        </span>
        <button v-else class="icon-btn" type="button" :class="{ on: tool === k }" :aria-pressed="String(tool === k)" :title="t('cvs.tool.' + k) + ' (' + key + ')'" :aria-label="t('cvs.tool.' + k)" @click="setTool(k)"><Icon :name="ic" /></button>
      </template>
    </div>
    <aside v-if="picked && picked.info" class="lc-props" :aria-label="t('cvs.p.title')" @pointerdown.stop @wheel.stop>
      <header>
        <span class="seg" role="radiogroup">
          <button type="button" role="radio" :aria-checked="String(ptab === 'props')" @click="ptab = 'props'">{{ t('cvs.p.title') }}</button>
          <button type="button" role="radio" :aria-checked="String(ptab === 'code')" @click="ptab = 'code'">{{ t('pv.code') }}</button>
        </span>
        <span class="sp"></span>
        <button class="icon-btn" type="button" :aria-label="t('cvs.focus')" :title="t('cvs.focus')" @click="openFocus(picked.page)"><span aria-hidden="true">▷</span></button>
        <button class="icon-btn" type="button" :aria-label="t('cvs.m.del')" :title="t('cvs.m.del') + ' (' + t('cvs.k.del') + ')'" @click="act('del')"><Icon name="delete" /></button>
        <button class="icon-btn" type="button" :aria-label="t('cvs.p.more')" :title="t('cvs.p.more')" @click="menu ? (menu = null) : openMenu(el.clientWidth - 560, 60)"><span aria-hidden="true">⋯</span></button>
        <button class="icon-btn" type="button" :aria-label="t('cvs.p.close')" :title="t('cvs.p.close') + ' (Esc)'" @click="closeProps"><Icon name="close" /></button>
      </header>
      <div class="lc-layers" role="tree" :aria-label="t('cvs.p.layers')">
        <button v-for="n in picked.tree" :key="n.p.join('.')" type="button" role="treeitem" class="lc-ly" :class="{ on: samePath(n.p, picked.path), off: n.h }" :aria-selected="String(samePath(n.p, picked.path))" :style="{ paddingInlineStart: (8 + n.d * 12) + 'px' }" @click="selectPath(n.p)"><b>{{ n.t }}</b><small>{{ n.c ? '.' + n.c : '' }}{{ n.x ? ' “' + n.x + '”' : '' }}</small></button>
      </div>
      <div class="lc-p-who"><b>{{ picked.info.tag }}<i v-if="hidden"> · {{ t('cvs.p.hidden') }}</i></b><small>{{ picked.sel }} · {{ picked.page }}</small></div>
      <div v-if="ptab === 'code'" class="lc-p-scroll"><pre class="lc-p-code">{{ picked.html }}</pre></div>
      <div v-else class="lc-p-scroll">
        <section v-if="picked.info.leaf">
          <h4>{{ t('cvs.p.text') }}</h4>
          <textarea class="lc-f" :class="{ ch: changed('text') }" rows="2" :value="picked.info.text" :aria-label="t('cvs.p.text')" @change="setProp(null, $event.target.value)"></textarea>
        </section>
        <section>
          <h4>{{ t('cvs.p.font') }}</h4>
          <input class="lc-f" :class="{ ch: changed('font-family') }" :value="picked.info.ff" :aria-label="t('cvs.p.font')" @change="setProp({ 'font-family': $event.target.value })">
          <div class="lc-r">
            <label class="lc-f" :class="{ ch: changed('font-size') }"><input type="number" min="1" step="1" :value="px(picked.info.fs)" :aria-label="t('cvs.p.fsize')" @change="setPx('font-size', $event.target.value)"><small>{{ t('cvs.p.size') }}</small></label>
            <label class="lc-f" :class="{ ch: changed('font-weight') }"><select :value="picked.info.fw" :aria-label="t('cvs.p.weight')" @change="setProp({ 'font-weight': $event.target.value })"><option v-for="w in FW" :key="w" :value="w">{{ w }}</option></select><small>{{ t('cvs.p.weight') }}</small></label>
          </div>
          <div class="lc-r">
            <label class="lc-f" :class="{ ch: changed('line-height') }"><input :value="picked.info.lh" :aria-label="t('cvs.p.lh')" @change="setProp({ 'line-height': $event.target.value })"><small>{{ t('cvs.p.lh') }}</small></label>
            <span class="seg lc-al" role="radiogroup" :aria-label="t('cvs.p.align')">
              <button v-for="a in ['left', 'center', 'right', 'justify']" :key="a" type="button" role="radio" :aria-checked="String(picked.info.ta === a || (a === 'left' && picked.info.ta === 'start'))" :class="{ ch: changed('text-align') && picked.info.ta === a }" :title="t('cvs.p.al.' + a)" :aria-label="t('cvs.p.al.' + a)" @click="setProp({ 'text-align': a })"><i :class="'lc-al-i lc-al-' + a" aria-hidden="true"></i></button>
            </span>
          </div>
        </section>
        <section>
          <h4>{{ t('cvs.p.color') }}</h4>
          <div class="lc-r">
            <input type="color" class="lc-sw" :class="{ ch: changed('color') }" :value="hex(picked.info.color)" :aria-label="t('cvs.p.fg')" @input="setProp({ color: $event.target.value })">
            <button v-for="c in picked.pal" :key="'f' + c" type="button" class="lc-sw" :class="{ on: c === picked.info.color }" :style="{ background: c }" :aria-label="c" @click="setProp({ color: c })"></button>
            <small>{{ t('cvs.p.fg') }}</small>
          </div>
          <div class="lc-r">
            <input type="color" class="lc-sw" :class="{ ch: changed('background-color') }" :value="hex(picked.info.bg, 255)" :aria-label="t('cvs.p.bg')" @input="setProp({ 'background-color': $event.target.value })">
            <button type="button" class="lc-sw lc-none" :class="{ on: clear(picked.info.bg) }" :aria-label="t('cvs.p.none')" :title="t('cvs.p.none')" @click="setProp({ 'background-color': 'transparent' })"></button>
            <button v-for="c in picked.pal" :key="'b' + c" type="button" class="lc-sw" :class="{ on: c === picked.info.bg }" :style="{ background: c }" :aria-label="c" @click="setProp({ 'background-color': c })"></button>
            <small>{{ t('cvs.p.bg') }}</small>
          </div>
          <div class="lc-r">
            <label class="lc-f" :class="{ ch: changed('opacity') }"><input type="number" min="0" max="100" step="5" :value="Math.round(parseFloat(picked.info.op || 1) * 100)" :aria-label="t('cvs.p.opacity')" @change="setOpacity($event.target.value)"><small>% {{ t('cvs.p.opacity') }}</small></label>
          </div>
        </section>
        <section>
          <h4>{{ t('cvs.p.sizes') }}</h4>
          <div class="lc-r">
            <label class="lc-f" :class="{ ch: changed('width') }"><input :value="picked.info.w" :aria-label="t('cvs.p.w')" :placeholder="t('cvs.p.auto')" @change="setSize('width', $event.target.value)"><small>{{ t('cvs.p.w') }}</small></label>
            <label class="lc-f" :class="{ ch: changed('height') }"><input :value="picked.info.h" :aria-label="t('cvs.p.h')" :placeholder="t('cvs.p.auto')" @change="setSize('height', $event.target.value)"><small>{{ t('cvs.p.h') }}</small></label>
          </div>
        </section>
        <section>
          <h4>{{ t('cvs.p.layout') }}</h4>
          <div class="lc-r">
            <label class="lc-f" :class="{ ch: changed('display') }"><select :value="layoutOf(picked.info)" :aria-label="t('cvs.p.layout')" @change="setLayout($event.target.value)"><option v-for="v in ['block', 'row', 'col', 'grid']" :key="v" :value="v">{{ t('cvs.p.ly.' + v) }}</option></select></label>
            <label class="lc-f" :class="{ ch: changed('gap') }"><input :value="picked.info.gap === 'normal' ? '' : picked.info.gap" placeholder="0" :aria-label="t('cvs.p.gap')" @change="setProp({ gap: $event.target.value })"><small>{{ t('cvs.p.gap') }}</small></label>
          </div>
          <div class="lc-r">
            <label class="lc-f" :class="{ ch: changed('padding') }"><input :value="picked.info.pad" :aria-label="t('cvs.p.pad')" @change="setProp({ padding: $event.target.value })"><small>{{ t('cvs.p.pad') }}</small></label>
            <label class="lc-f" :class="{ ch: changed('margin') }"><input :value="picked.info.mar" :aria-label="t('cvs.p.mar')" @change="setProp({ margin: $event.target.value })"><small>{{ t('cvs.p.mar') }}</small></label>
          </div>
        </section>
        <section>
          <h4>{{ t('cvs.p.border') }}</h4>
          <div class="lc-r">
            <label class="lc-f" :class="{ ch: changed('border-width') }"><input type="number" min="0" step="1" :value="px(picked.info.bw)" :aria-label="t('cvs.p.line')" @change="setBorder($event.target.value)"><small>{{ t('cvs.p.line') }}</small></label>
            <input type="color" class="lc-sw" :class="{ ch: changed('border-color') }" :value="hex(picked.info.bc)" :aria-label="t('cvs.p.linecolor')" @input="setProp({ 'border-color': $event.target.value })">
            <label class="lc-f" :class="{ ch: changed('border-radius') }"><input type="number" min="0" step="1" :value="px(picked.info.br)" :aria-label="t('cvs.p.radius')" @change="setPx('border-radius', $event.target.value)"><small>{{ t('cvs.p.radius') }}</small></label>
          </div>
        </section>
      </div>
      <footer>
        <p v-if="badEdit" class="lc-p-bad" role="alert">{{ t('cvs.p.bad') }}</p>
        <small v-else-if="editCount">{{ t('cvs.p.n', { n: editCount }) }}</small>
        <small v-else>{{ t('cvs.p.n0') }}</small>
        <button class="icon-btn" type="button" :disabled="!pageEd.ops.length" :aria-label="t('cvs.m.undo')" :title="t('cvs.m.undo') + ' (' + K + '+Z)'" @click="act('undo')"><span aria-hidden="true">↶</span></button>
        <button class="icon-btn" type="button" :disabled="!pageEd.redo.length" :aria-label="t('cvs.m.redo')" :title="t('cvs.m.redo') + ' (' + K + '+Shift+Z)'" @click="act('redo')"><span aria-hidden="true">↷</span></button>
        <template v-if="editCount">
          <button class="btn" type="button" @click="discard">{{ t('cvs.p.discard') }}</button>
          <button class="btn primary" type="button" @click="saveEdits">{{ t('cvs.p.save', { n: nextVer }) }}</button>
        </template>
      </footer>
    </aside>
    <div v-if="menu && picked" class="tflt-pop lc-menu" role="menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" @pointerdown.stop @contextmenu.prevent>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('cut')">{{ t('cvs.m.cut') }}<em>{{ K }}+X</em></button>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('copy')">{{ t('cvs.m.copy') }}<em>{{ K }}+C</em></button>
      <button class="tflt-opt" type="button" role="menuitem" :disabled="!clip" @click="act('paste')">{{ t('cvs.m.paste') }}<em>{{ K }}+V</em></button>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('dup')">{{ t('cvs.m.dup') }}<em>{{ K }}+D</em></button>
      <div class="tflt-sep"></div>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('html')">{{ t('cvs.m.html') }}</button>
      <div class="tflt-sep"></div>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('up')">{{ t('cvs.m.up') }}<em>[</em></button>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('down')">{{ t('cvs.m.down') }}<em>]</em></button>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('group')">{{ t('cvs.m.group') }}<em>{{ K }}+G</em></button>
      <button class="tflt-opt" type="button" role="menuitem" :disabled="picked.info.leaf" @click="act('ungroup')">{{ t('cvs.m.ungroup') }}<em>{{ K }}+Shift+G</em></button>
      <button class="tflt-opt" type="button" role="menuitem" @click="act('hide')">{{ hidden ? t('cvs.m.show') : t('cvs.m.hide') }}<em>{{ K }}+Shift+H</em></button>
      <div class="tflt-sep"></div>
      <button class="tflt-opt" type="button" role="menuitem" :disabled="!pageEd.ops.length" @click="act('undo')">{{ t('cvs.m.undo') }}<em>{{ K }}+Z</em></button>
      <button class="tflt-opt" type="button" role="menuitem" :disabled="!pageEd.redo.length" @click="act('redo')">{{ t('cvs.m.redo') }}<em>{{ K }}+Shift+Z</em></button>
      <div class="tflt-sep"></div>
      <button class="tflt-opt lc-m-del" type="button" role="menuitem" @click="act('del')">{{ t('cvs.m.del') }}<em>{{ t('cvs.k.del') }}</em></button>
    </div>
    <div v-if="itemMenu && selected" class="tflt-pop lc-menu" role="menu" :style="{ left: itemMenu.x + 'px', top: itemMenu.y + 'px' }" @pointerdown.stop @contextmenu.prevent>
      <button class="tflt-opt" type="button" role="menuitem" @click="itemAct('dup')">{{ t('cvs.m.dup') }}<em>{{ K }}+D</em></button>
      <button class="tflt-opt" type="button" role="menuitem" @click="itemAct('front')">{{ t('cvs.m.front') }}</button>
      <button class="tflt-opt" type="button" role="menuitem" @click="itemAct('back')">{{ t('cvs.m.back') }}</button>
      <div class="tflt-sep"></div>
      <button class="tflt-opt lc-m-del" type="button" role="menuitem" @click="itemAct('del')">{{ t('cvs.m.del') }}<em>{{ t('cvs.k.del') }}</em></button>
    </div>
    <p v-if="goneN" class="lc-gone" role="status">{{ t('cvs.gone', { n: goneN }) }} <button class="link" type="button" @click="bringBack">{{ t('cvs.gone.back') }}</button></p>
    <p v-if="saved && !picked" class="lc-saved" role="status">{{ saved }}</p>
    <span class="tflt-dd lc-zoom" @pointerdown.stop>
      <button class="lc-chip" type="button" aria-haspopup="menu" :aria-expanded="String(dd === 'zoom')" :title="t('cvs.zoom.keys')" @click="dd = dd === 'zoom' ? '' : 'zoom'">{{ Math.round(st.view.z * 100) }} % ▾</button>
      <div v-if="dd === 'zoom'" class="tflt-pop pv-pop-r" role="menu">
        <button class="tflt-opt" type="button" role="menuitem" @click="fit(); dd = ''">{{ t('cvs.fit') }}<em>Shift+1</em></button>
        <button class="tflt-opt" type="button" role="menuitem" @click="zoomToSel">{{ t('cvs.zoom.sel') }}<em>Shift+2</em></button>
        <div class="tflt-sep"></div>
        <button v-for="z in [0.25, 0.5, 1, 2]" :key="z" class="tflt-opt" type="button" role="menuitem" @click="setZoom(z)">{{ z * 100 }} %<em v-if="z === 1">{{ K }}+0</em></button>
      </div>
    </span>
    <div v-if="focusF" class="lc-focus" role="dialog" :aria-label="t('cvs.focus') + ' · ' + focusF.name" @pointerdown.stop @wheel.stop>
      <header>
        <b>{{ focusF.name }}</b><i>{{ fmtName(focusF.p) }} · {{ Math.round(focusK * 100) }} %</i>
        <span class="sp"></span>
        <span class="seg" role="radiogroup" :aria-label="t('cvs.dev')">
          <button v-for="d in ['phone', 'tablet', 'desktop', 'none']" :key="d" type="button" role="radio" :aria-checked="String(focusDev === d)" @click="devPick = d === devAuto ? '' : d">{{ t('cvs.dev.' + d) }}</button>
        </span>
        <button class="icon-btn" type="button" :disabled="focusList.length < 2" :aria-label="t('cvs.focus.prev')" :title="t('cvs.focus.prev') + ' (←)'" @click="stepFocus(-1)"><Icon name="chevron-left" /></button>
        <small>{{ focusI + 1 }} / {{ focusList.length }}</small>
        <button class="icon-btn" type="button" :disabled="focusList.length < 2" :aria-label="t('cvs.focus.next')" :title="t('cvs.focus.next') + ' (→)'" @click="stepFocus(1)"><Icon name="chevron-right" /></button>
        <button class="btn" type="button" @click="closeFocus">{{ t('cvs.focus.back') }}</button>
      </header>
      <div :ref="fstageRef" class="lc-focus-stage">
        <div class="lc-device" :class="'lc-dev-' + focusV.dev">
          <div class="lc-screen" :style="{ width: focusV.sw + 'px', height: focusV.sh + 'px' }">
            <iframe :key="focusF.name + focusV.dev" :srcdoc="focusF.doc" sandbox="allow-scripts" :title="focusF.name" :style="{ width: focusV.iw + 'px', height: focusV.ih + 'px', left: focusV.ox + 'px', top: focusV.oy + 'px', transform: 'scale(' + focusV.ik + ')' }" @load="focusLoaded"></iframe>
          </div>
        </div>
      </div>
    </div>
    <p v-if="notesText.length" class="lc-hint">{{ t('cvs.notes.n', { n: notesText.length }) }}</p>
  </div>`,
};
