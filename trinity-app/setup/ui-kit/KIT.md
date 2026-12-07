# Own code in Trinity: the kit (Baukasten) and the rules

Applies to everything that runs as own code in a sealed frame in the app: overview blocks
(overview widget, detail page, modal) and own pages in the settings. For people and for the AI.
Goal: the code looks like the app, follows every theme, light and dark, and speaks the app's language.

## 1. The look comes from the app, never from your own code

- The frame gets the tokens of the current theme and redraws on every change (theme, light/dark,
  language). So: **every color through a token**, never as a hex, `rgb()` or `hsl()` value.
  Trinity refuses code with fixed color values on save.
- Tokens: `--bg`, `--surface`, `--surface-2`, `--line`, `--text`, `--text-2`, `--text-3`, `--accent`,
  `--accent-text`, `--accent-soft`, `--on-accent`, `--radius`, fonts `--font-body`, `--font-display`, `--font-mono`.
- Series for charts and lines: `--t-ink` (main line), `--t-1` … `--t-5`. They come from the theme.
- The background stays transparent: Trinity provides the tile, the page and the slide. No border of your own,
  no shadow of your own around the whole.
- Restrained: hairlines (`1px solid var(--line)`) instead of shadows, no glow, no gradients as decoration.
  An animation runs once, and only without `prefers-reduced-motion` (the class `t-in` does this right).
- Sizes in `em`, so the font size from Appearance takes effect.

## 2. The kit: these classes already exist in every frame

| Class | what for |
|---|---|
| `h1`, `h2`, `h3` | headings in the app's display font |
| `eyebrow` | small line above a heading |
| `hintline` / `t-hint` | quiet hint, times |
| `t-sub`, `t-strong` | second text color, emphasized |
| `t-num` | large number (key figure) |
| `t-stats` + `t-stat` (`<small>` inside) | row of key figures |
| `t-list` + `t-row` | list with hairlines; text on the left (truncates), value on the right |
| `t-chips` + `t-chip` | small tags, e.g. people with a count |
| `t-av` | circle with initials |
| `t-bar` with `<i style="width: 40%">` | bar |
| `t-box` | set-off area inside the part |
| `t-empty` | “Nothing yet” |
| `t-ok`, `t-bad` | good / needs attention |
| `btn`, `btn primary`, `link`, `inp`, `seg` | controls as in the app |
| `t-in` | fade in gently, once |

Use the kit first. Write your own CSS only for what the kit lacks, and then only with tokens.

## 3. Language: texts in the app's language

- No visible text fixed in the HTML. Texts sit in an object per language and come through `trinity.text`:

  ```js
  var T = { title: { de: 'Neue Commits', en: 'New commits' } };
  h2.textContent = trinity.text(T.title);   // the app's language, else English
  ```
- Times and numbers: `trinity.ago(datum)` (“5 min. ago”), `trinity.number(1234)`. The language is in `trinity.lang`.
- At least German and English; the app knows 13 languages, and every further one is welcome.

## 4. Data and security

- No network, no files, no console of the app. Data only through `trinity.data(key)`, and only what is allowed.
- Always insert text from data with `textContent`, never with `innerHTML`.
- Show errors instead of swallowing them: `.catch(function (e) { box.textContent = e.message; })`.

## 5. Well built means

- One thing per part, clearly readable at a glance. The most important thing large, the rest quiet.
- Works with empty data (`t-empty`), with lots of data (truncate, do not let it wrap) and narrow (at ¼ width).
- Looks equally good in light and dark: the preview in Build a block has the Light/Dark switch for this.
