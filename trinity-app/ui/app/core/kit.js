/**
 * The kit for own code in a sealed frame (blocks of the Übersicht; later own settings pages):
 * the app's look as classes that only use the theme's tokens, so light, dark, every theme and
 * the design studio's choices (--e-* variables) carry over by themselves. blockframe.js puts it
 * into every frame, before the block's own <style>. The rules for writing such code, for people
 * and the AI: setup/ui-kit/KIT.md — keep the two in step.
 */
export const KIT = `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; background: transparent; color: var(--text); font-family: var(--font-body); font-size: calc(14px * var(--scale, 1)); line-height: 1.5; -webkit-font-smoothing: antialiased; }
body { padding: 12px 16px 16px; }
a { color: var(--accent-text); text-underline-offset: 3px; }
::selection { background: var(--accent-soft); }
h1, h2, h3 { font-family: var(--font-display); font-weight: 400; line-height: 1.2; margin: 0; text-wrap: balance; color: var(--text); }
h1 { font-size: 1.9em; } h2 { font-size: 1.55em; } h3 { font-size: 1.2em; }
p { margin: 0; }
code, .mono { font-family: var(--font-mono); font-size: .9em; }

.eyebrow { font-size: .76em; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--accent-text); }
.hintline, .t-hint { font-size: .84em; color: var(--text-3); }
.t-sub { color: var(--text-2); }
.t-strong { color: var(--text); font-weight: 600; }

.btn { font: inherit; font-weight: 600; padding: calc(8px * var(--space, 1)) 14px; border-radius: var(--e-btn-radius, calc(var(--radius, 12px) * .75)); border: 1px solid var(--e-btn-border, var(--line)); background: var(--e-btn-fill, var(--surface)); color: var(--e-btn-text, var(--text)); cursor: pointer; transition: border-color var(--m-dur, .2s), background-color var(--m-dur, .2s); }
.btn:hover { border-color: var(--e-btn-hborder, var(--text-3)); }
.btn.primary { background: var(--e-btn-primary-fill, var(--accent)); border-color: var(--e-btn-primary-border, var(--accent)); color: var(--e-btn-primary-text, var(--on-accent)); }
.btn.primary:hover { background: var(--e-btn-primary-hfill, var(--accent-hover)); }
.link { font: inherit; background: none; border: 0; padding: 0; color: var(--accent-text); cursor: pointer; font-weight: 600; }
.inp { font: inherit; border: 1px solid var(--e-inp-border, var(--line)); border-radius: var(--e-inp-radius, 8px); background: var(--e-inp-fill, var(--bg)); color: var(--e-inp-text, var(--text)); padding: 6px 10px; min-width: 0; }
.seg { display: inline-flex; border: 1px solid var(--e-seg-border, var(--line)); border-radius: var(--e-seg-radius, 9px); padding: 2px; gap: 2px; background: var(--e-seg-fill, var(--surface-2)); }
.seg button { font: inherit; font-size: .86em; padding: 4px 10px; background: transparent; color: var(--e-seg-text, var(--text-2)); border: 0; border-radius: 7px; cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--e-seg-afill, var(--surface)); color: var(--e-seg-atext, var(--text)); font-weight: 600; box-shadow: 0 0 0 1px var(--e-seg-border, var(--line)); }

.t-num { font-family: var(--font-display); font-weight: 400; font-size: 2.4em; line-height: 1; font-variant-numeric: tabular-nums; color: var(--text); }
.t-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 12px; }
.t-stat { display: grid; gap: 2px; border: 1px solid var(--line); border-radius: var(--radius, 12px); padding: 10px 12px; }
.t-stat small { color: var(--text-3); font-size: .8em; }
.t-list { display: grid; }
.t-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); min-width: 0; }
.t-list > .t-row:first-child { border-top: 0; }
.t-row > :first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.t-row .t-hint { white-space: nowrap; }
.t-chip { display: inline-flex; gap: 6px; align-items: center; border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; font-size: .86em; color: var(--text-2); }
.t-chip b { color: var(--text); font-weight: 600; }
.t-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.t-av { width: 24px; height: 24px; border-radius: 50%; display: inline-grid; place-items: center; font-size: .7em; font-weight: 700; background: var(--accent-soft); color: var(--accent-text); flex: none; }
.t-bar { height: 8px; border-radius: 4px; background: var(--surface-2); overflow: hidden; }
.t-bar > i { display: block; height: 100%; background: var(--accent); border-radius: inherit; }
.t-box { border: 1px solid var(--line); border-radius: var(--radius, 12px); background: var(--surface); padding: 12px 14px; }
.t-empty { color: var(--text-3); font-size: .92em; padding: 8px 0; }
.t-ok { color: var(--text); } .t-bad { color: var(--accent-text); font-weight: 600; }

/* series colors for charts and lanes: from the theme, the same in every block */
:root { --t-1: var(--accent); --t-2: var(--wire-2, var(--text-2)); --t-3: var(--wire-3, var(--text-3)); --t-4: var(--wire-4, var(--accent-text)); --t-5: var(--wire-5, var(--text-2)); --t-ink: var(--text); }

@media (prefers-reduced-motion: no-preference) { .t-in { animation: t-in var(--m-dur, .3s) var(--ease, ease) both; } }
@keyframes t-in { from { opacity: 0; transform: translateY(4px); } }
`;
