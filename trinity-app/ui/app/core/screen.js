import { reactive } from 'vue';

/**
 * Large screens: the whole interface grows with the window, like the scaling setting of
 * the operating system (+10 % from 1800 px, +33 % from 2200 px). After that, from 1600 px
 * of usable width, screens switch to their wide layout (html.wide).
 * Coordinates from getBoundingClientRect are zoomed; divide by `screen.zoom` before
 * using them as CSS lengths (see Coach.js).
 */

export const screen = reactive({ zoom: 1, wide: false });

function apply() {
  const w = window.innerWidth;
  const zoom = w >= 2200 ? 1.33 : w >= 1800 ? 1.1 : 1;
  const root = document.documentElement;
  root.style.zoom = zoom === 1 ? '' : String(zoom);
  // for parts that measure text themselves (editor, console) and undo the zoom (app.css → .tl-cm, .tl-xterm)
  root.style.setProperty('--zoom', String(zoom));
  screen.zoom = zoom;
  screen.wide = w / zoom >= 1600;
  root.classList.toggle('wide', screen.wide);
}

export function initScreen() {
  apply();
  window.addEventListener('resize', apply);
}
