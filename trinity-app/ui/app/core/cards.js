import { reactive } from 'vue';
import { api } from './api.js';
import { t } from './i18n.js';
import { app, openSettings } from './store.js';
import { frameFor, dropFrame } from './blockframe.js';
import { iconMarkup } from '../components/Icon.js';

/**
 * Karten im Chat (engine/lib/cards.js, docs/chat-karten.md): the cards there are, and a card in Trinity's answer.
 * Her answer has a code block ```karte <name> with the values as JSON (core/tasks.js marks it data-card); cardify()
 * puts the card in its place: the same head as the media cards (components/AiChat.js), the page in the sealed frame
 * (core/blockframe.js, opts.card) with the values, the addresses the person said yes to, and the files named in the
 * values. Off, waiting for a yes, unknown or wrong values: a line why, „Einstellungen ›“ and „Als Text zeigen“.
 */
export const cards = reactive({ list: [], ready: false, rev: 0, error: '' });
let loading = null;
export function loadCards(force = false) {
  if (loading && !force) return loading;
  loading = api.cards().then(r => { cards.list = r.cards || []; cards.ready = true; cards.rev++; cards.error = ''; return cards.list; })
    .catch(e => { cards.error = e.message; cards.ready = true; return []; });
  return loading;
}
export function setCards(list) { cards.list = list || []; cards.rev++; }
export const cardOf = name => cards.list.find(c => c.name === name) || null;


/** Check the values against the card's inputs (the same rules as engine/lib/cards.js → check). */
export function checkInput(card, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: t('cards.err.json') };
  const out = {};
  for (const i of card.inputs || []) {
    const v = input[i.key];
    if (v === undefined || v === null || v === '') { if (i.required) return { ok: false, error: t('cards.err.missing', { key: i.key }) }; continue; }
    const str = x => (typeof x === 'string' || typeof x === 'number' ? String(x).slice(0, 2000) : null);
    const rel = x => { const s = str(x); return s && !s.split(/[\\/]/).includes('..') ? s : null; };
    let ok;
    if (i.type === 'number') ok = Number.isFinite(+v) ? +v : null;
    else if (i.type === 'bool') ok = typeof v === 'boolean' ? v : null;
    else if (i.type === 'file') ok = rel(v);
    else if (i.type === 'files' || i.type === 'list') ok = Array.isArray(v) ? v.slice(0, 50).map(i.type === 'files' ? rel : str) : null;
    else ok = str(v);
    if (ok === null || (Array.isArray(ok) && ok.some(x => x === null))) return { ok: false, error: t('cards.err.type', { key: i.key, type: t('cards.type.' + i.type) }) };
    out[i.key] = ok;
  }
  return { ok: true, value: out };
}

/** The files a card may read: exactly the ones named in its values (inputs of type file / files). */
const filesIn = (card, value) => (card.inputs || []).filter(i => i.type === 'file' || i.type === 'files').flatMap(i => [].concat(value[i.key] || [])).filter(Boolean);
async function fileFor(card, value, p) {
  if (!(card.may || []).includes('files')) throw new Error(t('cards.err.nofile'));
  if (!filesIn(card, value).includes(p)) throw new Error(t('cards.err.notnamed', { path: p }));
  const url = p.startsWith('song:') ? '/api/focus/song?id=' + encodeURIComponent(p.slice(5)) : '/api/assets/file?path=' + encodeURIComponent(p);
  const r = await fetch(url);
  if (!r.ok) throw new Error(t('cards.err.nofound', { path: p }));
  return r.blob();
}

/**
 * A page of another site the card asked for (trinity.embed): only https, only a host the person said yes to. Such a page
 * needs its own origin (a player does not run inside the sealed frame), so the workbench puts it as a frame of its own
 * below the card: sandboxed, with the origin of that site, never of the app. → { src, ratio, allow } or { error }
 */
export function embedOf(card, url, ratio) {
  let u;
  try { u = new URL(url); } catch { return { error: t('cards.err.embed', { url: String(url).slice(0, 80) }) }; }
  const ok = (card.confirmed || []).filter(h => (card.hosts || []).includes(h));
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || !ok.some(h => host === h || host.endsWith('.' + h))) return { error: t('cards.err.embed', { url: u.origin }) };
  const r = /^\d{1,2}\s*\/\s*\d{1,2}$/.test(ratio) ? ratio.replace(/\s/g, '') : '16/9';
  const may = card.may || [];
  return { src: u.href, ratio: r, allow: [may.includes('fullscreen') ? 'fullscreen' : '', may.includes('sound') ? 'autoplay' : '', 'encrypted-media', 'picture-in-picture'].filter(Boolean).join('; '), fullscreen: may.includes('fullscreen') };
}
/** The frame for one embed (embedOf) in a box: made once, the address changed when the card asks again. */
export function placeEmbed(box, e, title) {
  let f = box.querySelector(':scope > iframe.mdc-embed');
  if (!f) {
    f = document.createElement('iframe'); f.className = 'mdc-embed';
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    box.append(f);
  }
  f.setAttribute('allow', e.allow); if (e.fullscreen) f.setAttribute('allowfullscreen', ''); else f.removeAttribute('allowfullscreen');
  f.style.aspectRatio = e.ratio; f.title = title || '';
  if (f.getAttribute('src') !== e.src) f.setAttribute('src', e.src);
  return f;
}

let n = 0;
/**
 * The frame of a card with these values (also the preview in Karte bauen). opts: { id, onReply, onError, onOk, max }.
 * Returns { srcdoc, id, allow }.
 */
export function cardFrame(card, value, opts = {}) {
  const id = opts.id || 'card-' + (++n);
  const may = card.may || [];
  const srcdoc = frameFor(id, card.html, [], {
    card: true, input: value, hosts: card.status === 'on' || opts.preview ? card.hosts : [], max: opts.max || 640,
    onFile: p => fileFor(card, value, p), onReply: may.includes('reply') ? opts.onReply : undefined, onError: opts.onError, onOk: opts.onOk, onEmbed: opts.onEmbed,
  });
  const allow = [may.includes('fullscreen') ? 'fullscreen' : '', may.includes('sound') ? 'autoplay' : ''].filter(Boolean).join('; ');
  return { srcdoc, id, allow };
}

/** Put the card in place of one code block of her answer. onReply(text): into the chat's input field. */
export function cardify(pre, { onReply } = {}) {
  const name = pre.dataset.card;
  const old = pre.closest('.mdc-card');
  if (old && old.dataset.rev === String(cards.rev)) return;
  if (old) { if (old.dataset.frame) dropFrame(old.dataset.frame); old.before(pre); old.remove(); }
  pre.hidden = false;
  const card = cardOf(name);
  let value = null, why = '';
  if (!card) why = t('cards.err.unknown', { name });
  else {
    let raw = null;
    try { raw = JSON.parse(pre.textContent || '{}'); } catch { why = t('cards.err.json'); }
    if (!why) { const r = checkInput(card, raw); if (r.ok) value = r.value; else why = r.error; }
    if (!why && card.status === 'off') why = t('cards.st.offline', { name: card.title });
    if (!why && card.status === 'ask') why = t('cards.st.askline', { name: card.title, hosts: card.missing.join(', ') });
  }
  const c = document.createElement('div');
  c.className = 'mdc mdc-card'; c.dataset.rev = String(cards.rev);
  const head = document.createElement('div'); head.className = 'mdc-head';
  head.innerHTML = `<span class="mdc-ic">${iconMarkup('card')}</span><b></b><span class="mdc-name"></span><span class="aic-sp"></span>`;
  head.querySelector('b').textContent = card ? card.title : t('cards.k');
  head.querySelector('.mdc-name').textContent = card ? card.name : name;
  const body = document.createElement('div'); body.className = 'mdc-body';
  const foot = document.createElement('div'); foot.className = 'mdc-cfoot';
  pre.before(c); c.append(head, body);
  pre.hidden = true; body.append(pre);
  const textBtn = document.createElement('button'); textBtn.type = 'button'; textBtn.className = 'link mdc-astext';
  const setText = on => { pre.hidden = !on; textBtn.textContent = on ? t('cards.astext.hide') : t('cards.astext'); };
  textBtn.onclick = () => setText(pre.hidden);
  if (why) {
    const box = document.createElement('div'); box.className = 'mdc-off';
    const line = document.createElement('span'); line.textContent = why;
    const row = document.createElement('span'); row.className = 'row';
    if (card && card.status !== 'on') {
      const go = document.createElement('button'); go.type = 'button'; go.className = 'btn';
      go.textContent = t('cards.st.settings');
      go.onclick = () => { app.aiTopic = 'cards'; openSettings('ai'); };
      row.append(go);
    }
    row.append(textBtn); box.append(line, row); body.prepend(box);
    setText(false);
    return;
  }
  const showErr = msg => { err.textContent = msg; err.hidden = false; };
  const f = cardFrame(card, value, { onReply, onError: msg => showErr(t('cards.err.frame', { msg })),
    onEmbed: (url, ratio) => { const e = embedOf(card, url, ratio); if (e.error) showErr(e.error); else placeEmbed(body, e, card.title); } });
  c.dataset.frame = f.id;
  const frame = document.createElement('iframe');
  frame.className = 'mdc-frame'; frame.setAttribute('sandbox', 'allow-scripts'); frame.dataset.frame = f.id;
  if (f.allow) frame.setAttribute('allow', f.allow);
  if ((card.may || []).includes('fullscreen')) frame.setAttribute('allowfullscreen', '');
  frame.title = card.title; frame.setAttribute('srcdoc', f.srcdoc);
  const err = document.createElement('p'); err.className = 'mdc-err'; err.hidden = true; err.setAttribute('role', 'status');
  body.prepend(frame, err);
  const bits = [t('cards.foot.card', { name: card.name })];
  const files = filesIn(card, value);
  if (files.length) bits.push(files.length === 1 ? t('cards.foot.reads', { what: files[0] }) : t('cards.foot.readsn', { n: files.length }));
  if (card.hosts.length) bits.push(t('cards.foot.hosts', { hosts: card.hosts.join(', ') }));
  if ((card.may || []).includes('sound')) bits.push(t('cards.foot.sound'));
  foot.textContent = bits.join(' · ');
  foot.append(' ', textBtn); setText(false);
  c.append(foot);
}
