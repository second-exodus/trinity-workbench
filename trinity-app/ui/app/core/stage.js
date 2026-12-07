import { reactive } from 'vue';
import { addSketch } from './chat.js';

/**
 * Trinity's stage in the page (components/StageModal.js; engine/lib/stage.js says what an item may be).
 * The AI opens it over /api/live (event "stage", core/live.js); a picture in the chat opens it too.
 * The last stage stays, so "Bühne wieder öffnen" can bring it back after closing.
 */
// draw: a sketch handed to the drawing board („Weiterzeichnen“, trinity_board draw); chats: how many chats could take it
// (AiChat counts itself); boards: how many drawing boards are open; add / shut: Trinity adds to the open board or closes it
// explain: steps another AI wants explained on the open board (trinity_board explain)
export const stage = reactive({ open: false, title: '', items: [], at: 0, run: 0, draw: null, chats: 0, boards: 0, add: null, shut: 0, explain: null });

export function openStage(s) {
  if (!s || !Array.isArray(s.items) || !s.items.length) return;
  stage.title = String(s.title || '');
  stage.items = s.items;
  stage.at = Math.min(Math.max(0, s.at | 0), s.items.length - 1);
  stage.run++;           // a sketch draws itself again
  stage.open = true;
}
export function closeStage() { stage.open = false; }
export function reopenStage() { if (stage.items.length) { stage.run++; stage.open = true; } }

/** „Weiterzeichnen“: her sketch goes into the drawing board of the chat (AiChat takes stage.draw), the stage closes. */
export function continueSketch(item) {
  if (!item || item.kind !== 'sketch' || !stage.chats) return;
  stage.draw = { kind: 'trinity-sketch', version: 1, shapes: JSON.parse(JSON.stringify(item.shapes || [])), relations: JSON.parse(JSON.stringify(item.relations || [])), n: Date.now() };
  closeStage();
}

/**
 * Trinity at the drawing board (live event "board", trinity_board, engine/ui.js): draw opens it in the chat with her
 * sketch (without a chat it goes on the stage, with „Weiterzeichnen“), add puts her shapes onto the open board, close
 * closes it.
 */
export function onBoardEvent(data) {
  if (!data) return;
  if (data.do === 'close') { stage.shut++; return; }
  // Erklären from another AI (trinity_board explain): the open board plays it; else the chat opens an empty board
  // with it; without a chat her drawing goes on the stage as one sketch
  if (data.do === 'explain') {
    const steps = Array.isArray(data.steps) ? data.steps : [];
    if (stage.boards) { stage.explain = { steps, n: Date.now() }; return; }
    if (stage.chats) { stage.draw = { kind: 'trinity-sketch', version: 1, shapes: [], relations: [], board: true, explain: steps, n: Date.now() }; return; }
    openStage({ title: data.title || '', items: [{ kind: 'sketch', title: data.title || '', shapes: steps.flatMap(x => x.shapes || []) }] });
    return;
  }
  // drawIn: the board draws her shapes in one after another (one watches her draw), not all there at once
  const sketch = { kind: 'trinity-sketch', version: 1, shapes: data.shapes || [], relations: data.relations || [], board: true, drawIn: true, n: Date.now() };
  // her drawing also goes into her answer as a card (core/chat.js); an add on the open board does that once applied (DrawBoard)
  if (data.do === 'add' && stage.boards) { stage.add = sketch; return; }
  addSketch({ title: data.title || '', shapes: sketch.shapes, relations: sketch.relations }, { grows: data.do === 'add' });
  if (stage.chats) { stage.draw = sketch; return; }
  openStage({ title: data.title || '', items: [{ kind: 'sketch', title: data.title || '', shapes: sketch.shapes, relations: sketch.relations }] });
}

/** What the AI sent (live event "stage"): open it, or close. */
export function onStageEvent(data) {
  if (data && data.close) return closeStage();
  // a sketch on her stage stays in her answer as a card
  for (const x of (data && Array.isArray(data.items) ? data.items : [])) if (x && x.kind === 'sketch') addSketch({ title: x.title || data.title || '', shapes: x.shapes || [], relations: x.relations || [] });
  openStage(data);
}

/**
 * A file from the chat (a file card in her answer), large: { kind: 'file', path (in the project), src, title } —
 * the stage reads it: Markdown as a page, other text as text, a PDF in the browser's viewer, the rest to download.
 * Only the page makes this kind; the AI shows text with kind "text".
 */
export function showFile(path, src, title = '') { openStage({ title, items: [{ kind: 'file', path, src: src || fileSrc(path), title }] }); }
const fileSrc = p => '/api/assets/file?path=' + encodeURIComponent(p);
/**
 * Several files at once, one tab each: { path, title?, text? } — with text the stage shows that text (what she
 * wants to write, before it is there) instead of reading the file.
 */
export function showFiles(list, title = '') {
  const items = (list || []).filter(f => f && f.path).map(f => ({ kind: 'file', path: f.path, src: fileSrc(f.path), title: f.title || f.path.split('/').pop(), ...(typeof f.text === 'string' ? { text: f.text } : {}) }));
  openStage({ title, items });
}

/** One picture from the chat, large. */
export function showImage(src, title = '') { openStage({ title, items: [{ kind: 'image', src, title }] }); }
