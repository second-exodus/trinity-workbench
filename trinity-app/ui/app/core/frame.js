import { reactive, watch, onBeforeUnmount } from 'vue';

/**
 * The page frame of the workbench (design standard B): every page sits in one of two frames,
 * both with the same padding left and right —
 *   read  a reading column (max 1320px, running text 760px): lists, details, editors, Projekt, Verlauf …
 *   full  the whole width: boards, the gallery, the docs reader, the Übersicht, Fokus, Trinity.
 * screens/Home.js gives every tab its frame (FRAME). A page whose sub-page needs the other frame
 * (the docs reader inside Dokumentation, a workflow canvas inside Agents) says so while it shows:
 *
 *   import { usePageFrame } from '../core/frame.js';
 *   usePageFrame(() => (st.page === 'type' ? 'full' : ''));   // '' = the tab's own frame
 *
 * The wish ends by itself when the page closes.
 */
export const frame = reactive({ wish: '' });

let owner = 0;
export function usePageFrame(get) {
  const me = ++owner;
  const stop = watch(get, v => { owner = me; frame.wish = v === 'full' || v === 'read' ? v : ''; }, { immediate: true });
  onBeforeUnmount(() => { stop(); if (owner === me) frame.wish = ''; });
}
