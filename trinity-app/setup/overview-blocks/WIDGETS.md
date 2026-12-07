# Overview blocks

Rules for everyone who builds a block here, the AI included. Each block is a folder under
`blocks/<id>/` with up to three parts. Each part is a single file with HTML, `<style>` and `<script>`.

| Part | File | Where it appears |
|---|---|---|
| Overview widget | `widget.html` | as a tile in the overview, required |
| Detail page | `page.html` | a page of its own; Trinity builds the head with “← Overview” |
| Modal | `modal.html` | a slide in the welcome when the app opens |

`block.json` holds the title, the width (`span`: 3, 4, 6, 8, 9, 12), what the block may read (`needs`) and, per
part, its trigger (`triggers`).

## Look and language

The kit for own code applies: `KIT.md` (in Trinity under `setup/ui-kit/`). In short:

- Colors only through tokens, classes from the kit (`t-num`, `t-list`, `t-row`, `t-chip`, …), texts through
  `trinity.text({ de, en, … })`, times through `trinity.ago()`. Trinity refuses fixed color values on save.
- The widget stays calm and small. A click on it may open the detail page with `trinity.open()`.

## Page

- No back button of your own: Trinity sets the head with “← Overview” above it.
- The page loads its own data, every time it opens.

## Modal

- A slide says one thing: a heading (`<h2>`), one sentence below it, then the picture.
- What happened is in `trinity.event`: `hook`, `at`, `ich` (“me”: who works here, with name and email) and `neu` (“new”: the new entries).
- A slide appears only when the modal's hook fires and its condition holds.

## Triggers: hook → condition → action

```json
"triggers": {
  "widget": { "hook": "git:commit", "condition": null },
  "modal":  { "hook": "github:neu", "condition": { "code": "neu.some(c => c.author === 'Patric')" } }
}
```

- **Hook**: when something happens. `git:commit` (new commits here, also after a pull), `open` (page opened)
  or `<source>:neu` (something new) for a source from Settings › Overview.
- **Condition**: only if this holds. An expression over `ereignis` (the event) and `neu` (its new entries), or a saved
  condition: `{ "saved": "<id>" }`. Without a condition the part reacts to every hook.
- **Action** follows from the part: redraw the widget, reload the page, show a slide in the modal.

## Data and security

- A block runs sealed off: no files, no network, no console of the app.
- Data only through `trinity.data(key)` and only what is listed under `needs`. Each key returns a list, newest first:

  | key | one entry |
  |---|---|
  | `tasks` | `{ id, title, kind, flow, step, open, inProgress, created, done, person }` |
  | `commits` | `{ hash, author, date, subject }` (the last 300) |
  | `graph` | `{ hash, parents: [hash], author, email, date, subject, branch }` (the last 40, for a tree) |
  | `skills` | `{ id, origin, author, version, description }` |
  | `ki` | per AI that is switched on: `{ id, name, file: { path, exists, chars, limit }, rules: [{ name, how, applies, path, chars }], skills, agents, hooks, mcp, tokens }`; `skills` and the others as `{ n, path }` or `null` |
  | `pipelines` | per pipeline file of the project: `{ path, format, text }`; `format` is `azure`, `github`, `gitlab` or `yaml` |
  | `pipeline-runs` | per pipeline file, the last run: `{ path, provider, pipeline, run: { number, state, branch, at, url }, stages, jobs: [{ id, name, stage, state }] }` or `{ path, error }`; `state` is `ok`, `err`, `go`, `wait`, `skip`. Asks Azure DevOps or GitHub (access from the `.env` or the Git login), read only, kept for 60 s |
  | `quelle:<id>` | what the source (`quelle`) fetched last, as its tool delivers it |

  Dates are ISO text (`2026-10-21T09:12:00+02:00`).
- Insert text from data with `textContent`, never with `innerHTML`.
- A block stays on its page: no links (`<a href>`), forms, `location`, `window.open`, `document.write`,
  no `meta refresh`. Trinity does not save or start such code, and it stops a block whose frame loads
  another page anyway.

## Changing (writes)

A block that names something under `"writes"` in `block.json` may ask to change it:
`trinity.save('pipelines', { path, text })`. Trinity then shows a bar with the file and the line count;
it writes only when the person presses “Save”. Nothing is committed. The promise returns
`{ ok, path, isNew, added, removed }` or fails with “Not saved”.

| key | what |
|---|---|
| `pipelines` | a pipeline file of the project, or a new one in a usual place (`azure-pipelines*.yml`, `.github/workflows/`, `.gitlab-ci.yml`, `pipelines/`) |

## Whole page

On a page, a block with `"part": "page"` (in `pages.json`) shows its detail page in place of a tile.
This turns a page of your own under Brain or Memory into a tool.
