/**
 * The screen the workbench opens with (core/store.js openApp). Without Vue, so engine/test/start-rules.test.js checks it.
 *
 *   state         the detection (engine/lib/setup-detect.js); '' when it did not answer
 *   setUp         without the detection: the old ledger answer
 *   explainSeen   per person, but only in this browser at this address and port (localStorage)
 *   setupStarted  a setup was started here (progress.started)
 *   ranHere       a setup ran on this computer: the ledger (setup-state.json, never committed) has steps
 *   explainAgain  the person took the tick „Erklärung angesehen“ away (Einstellungen › Einführung & Setup)
 *   tourAgain     the same for „Oberfläche gezeigt“
 *
 * → { screen, tour }   tour: Trinity erwacht and her question about the tour, once (askTourOnce)
 */
export function startScreen({ state = '', setUp = false, explainSeen = false, setupStarted = false, ranHere = false, explainAgain = false, tourAgain = false } = {}) {
  // A project that already has Trinity opens the workbench. „Explanation seen“ lives in the browser per address and
  // port, so the welcome came back in every project and on every new computer, and „neu“ (the team list does not know
  // your git address) opened the setup. Both stay reachable: ? and Einstellungen › Einführung & Setup (joining too).
  // Trinity erwacht belongs after the first setup: only when that setup ran on this computer, not in a fresh clone.
  // A tick taken away under Einstellungen still brings its part back at the next start, as the page says.
  if (state === 'drin' || state === 'neu' || (!state && setUp)) return explainAgain ? { screen: 'welcome', tour: false } : { screen: 'home', tour: ranHere || tourAgain };
  // update and repair right away; a new setup after the explanation (once seen, straight into the setup)
  if (state) return { screen: ['alt', 'kaputt'].includes(state) || explainSeen ? 'setup' : 'welcome', tour: false };
  return { screen: setupStarted && explainSeen ? 'home' : 'welcome', tour: false };
}
