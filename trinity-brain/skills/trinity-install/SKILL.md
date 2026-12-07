---
name: trinity-install
description: Sets Trinity up in a project once, in a way beginners can follow. Before anything else it checks with the company's internal platform whether the project is known there already; if so, it fetches it from that repository rather than setting it up a second time. If not, it asks the same short questions as the workbench in the browser (project name, the assistant if it is not obvious, the platform, the areas), lists the company's puzzles that suit those areas (community ones only for viewing), pulls the fitting skills from the platform, lays out the project skeleton and then passes on to an area's own setup for the details. Triggered by "setup", "set up new project", "configure project", "onboarding".
test-types: ["*"]
category: workflow
---

# Skill: trinity-install

## Goal
Get Trinity running in a new project for **whoever** is in front of it, developer or not. The skill
finds out what the project needs, pulls the matching **skills** from the company's **internal
platform**, creates the project skeleton, and then **passes on to the area's own setup** (for
example `trinity-setup-testing`) for everything specific. It runs a single time; after that the
user only ever says `start`.

**Area details are not this skill's business.** Addresses of the app, Playwright, test strategy —
the area's setup asks about those. The moment you catch yourself asking such a question here, stop:
it belongs further down the line.

Setting up in the chat and in the workbench is **one flow**: the same questions in the same order
and the same wording, driven by one orchestrator (`trinity-app/engine/lib/orchestrate.js`). Whoever
changes the sequence here must change it in `ui/app/core/store.js` (`steps()`) and in the
orchestrator as well.

---

## Ground rules for talking to the user

1. **Everyday words, and the shared ones.** The user hears **Plattform** (the internal platform),
   **Workbench**, **Skills** and **Bereiche** (areas). Internal terms stay internal: "MCP",
   "registry", "marketplace", "catalogue", "discipline", "work area", "subtree", "skill set".
   "discipline" only lives on as the name of a script argument (`select-discipline`).
2. **Announce each step.** Before building anything: one sentence on what happens now, one on what
   the user can do afterwards. Those sentences already exist (see "Where the wording comes from") —
   use them rather than writing new ones.
3. **Ask the minimum.** The name, always (a description is optional). The assistant, only when it
   is unclear. A test account, only when a testing area was picked.
4. **Every question has a default and a reason.** Pressing Enter must be a valid answer.
5. **Works on every system.** Create files and folders with your file tools or the Node scripts,
   **never** with shell-only constructs (`mkdir -p`, `{a,b,c}`, `cat`, `cp`) — Windows is likely.
6. **A smooth hand-over** to the area's setup, but one the user notices.
7. **Optional things never block.** Take the default and keep going; only a real error stops you.
8. **No raw errors.** Every failure is explained as cause plus next action in plain words —
   `node trinity.js doctor` prints exactly that. A stack trace does not count as an answer.
9. **Secrets stay out of the chat.** Passwords and tokens are typed by the user into their own
   terminal or the workbench form — never sent to you, never shown by you.

---

## Offer the browser workbench before anything else

The workbench runs the very same flow, with a short introduction to Trinity, the setup screens and
a guided tour of the interface afterwards. Offer it once, simply (the examples here are English —
speak the user's language; the workbench takes its texts from the locale files):

> "We can do the setup right here in the chat — or I open the workbench in your browser and you
> click through it with short explanations. What would you like?"

Browser wanted, or no clear preference → start it:

```bash
node trinity.js ui        # opens http://localhost:3040/app/
```

Mention that the browser opens on its own and can be closed whenever they like — the workbench
remembers how far they got (Settings › Introduction & setup shows what is finished). **Stay around**
in the chat for questions.

Chat wanted → go on with step 0.

---

## Where the wording comes from

Titles, the "what happens now" and "what you get" sentences, the setup questions, the doctor checks
and the error explanations all live in `trinity-app/locales/<lang>.json` — one file per language
(German, English), read both by `engine/lib/i18n.js` and by the workbench. The language is
`config.json` → `language`, German unless set. Keys for the questions below:

- name: `setup.name.title` / `setup.name.text`, the description field `setup.desc.label`;
- assistant: `setup.asst.title` / `setup.asst.text`, one label per assistant as `asst.<id>`;
- platform: `setup.connect.title` / `setup.connect.text`, outcome `setup.connect.ok` or `setup.connect.fail`;
- areas: `setup.areas.title` / `setup.areas.text2`, recommendation `setup.areas.reco` with reason `setup.areas.recoWhy`;
- test account: `setup.login.title` / `setup.login.text`;
- summary: `setup.sum.title` / `setup.sum.text` and the item lines `sum.*`;
- building: the four items `setup.run.1` to `setup.run.4`.

`node trinity.js status` and `node trinity.js doctor` already answer in the project's language.

---

## Step 0 — Look around quietly

```bash
node trinity.js status --json     # what is done, open or failed
```

- `started: false` → nothing has happened yet; greet the user and go to step 1.
- anything else → setup is **running again**. In one line, say what is finished and what is left
  (`done` / `open` / `failed`) and pick up at the first open step.

Without saying anything, also work out:
- **the folder name** — it becomes the suggested project name;
- **which assistant you are.** Claude Code means `claude-code`. A saved `config.json` →
  `aiAssistant` beats everything. The workbench decides the same way: saved answer first, then the
  program that launched it, then the assistant folders found in the project;
- **a sanity check:** being able to read this skill means bootstrap has run. (Should `setup` ever
  seem to do nothing, run `node trinity.js bootstrap` once from the project root and try `setup` again.)

Greet the user:

> "I'll set Trinity up in this project: a few short questions, then I connect to the platform,
> pull in the right skills and explain the rest."

---

## Step 0.2 — Make sure it can work before the user waits

```bash
node trinity.js doctor --preflight-only     # only the checks needed before building
```

| Result | Then |
|---|---|
| exit code 0 | go on |
| a **blocking** check fails | stop and read out that check's `fix` line; do not begin |
| only a **warning** | mention it in one line and go on |

---

## Step 0.3 — Is this project known to the company already?

This step applies only to a folder that has not been set up (`status --json` reports `started: false`).
Ask the company before asking the user anything: a project it already has gets **fetched rather
than set up anew**, because its repository carries the skills, agents, rules, docs and tasks.

    node trinity.js company --json

| `way` | What to do |
|---|---|
| `"pull"` | The folder is a clone of the company project `match`. Tell the user and offer to fetch it: "Your company already has this project, **<match.name>** — its skills, rules and docs live in its repository. Fetch it instead of setting everything up again?" |
| `"clone"` | The folder has no repository yet. Show the company's `projects` (name plus one sentence) and the extra choice "a new project": "Is this one of your company's projects? Then I'll fetch it — if not, we set up a new one." |
| `"none"` | Stay silent and continue with step 0.5. If it came with `error: "sign-in"`, add one line: signing in to the platform (workbench › Settings › Connectors) would make this check possible. |

Only after the user agrees, fetch it:

    node trinity.js company --fetch <id> --json

Tell the user the steps it took, in plain words. Anything that was in the way has been **moved
aside, not deleted** (`aside.dir`) — name that folder. If an `error` comes back, nothing was
changed; explain it and stop:
- `changes` — there are own changes that are not committed yet
- `diverged` — there are own commits the company does not have
- `other-branch` — offer `--switch` to move to `branch`
- `access` — git cannot get in; the user has to sign in to the git host

After `ok`, call `node trinity.js status --json` once more: either the project is fully set up
(`drin`) or only joining the team remains (`neu`). **Setup is finished at that point** — skip all
of the questions below and close with step 8.

---

## Step 0.5 — Running setup a second time

Setup must be safe to repeat and **must never destroy what the user has.** `status --json` lists
the finished steps; skip them and say so briefly.

| Found | Handling |
|---|---|
| `config.json` | keep it; merge the new answers in, never drop existing fields |
| `CLAUDE.md` | **keep it** — rendering it again would wipe edits; only regenerate on request |
| the `trinity-memory/` tree | keep it; `init-project` only adds what is missing |
| installed skills / `workbench.json` | the install steps are idempotent, running them again is safe |
| `.env` | **never overwrite** — only the user's own values belong there (step 4) |

Each step run via `node trinity.js <script>` writes itself into the setup ledger
(`trinity-memory/project/setup-state.json`). It only counts as done if its result is also on disk,
so an outdated entry cannot mislead anyone.

---

## Step 1 — The project

**Where it lives (asked once).** Run `node trinity.js where --json`:
- `set: true` → already decided; say nothing and continue.
- otherwise ask, suggestion first (keys `setup.where.*`):
  > "Where is your project? **<upName>** (Trinity stays in its own folder <here>/ inside it and only
  > puts small pointers up there) or **<here>** (Trinity spreads out directly in this folder)?"
  - The suggestion is `hostDir` (`why: git` means the git repository is the folder above). Save it
    with `node trinity.js where --set <up | .>`. It is written once; a later, different answer is refused.
  - If the folder above is chosen, the suggested name below is `upName`, and the test folder is asked
    for as a folder of the project (`e2e-tests`); config.json stores it relative to Trinity's folder (`../e2e-tests`).

**Name.** Offer the folder name:
> "What should the project be called? I'd take the folder name, **<folder>** — Enter keeps it."
- → `PROJECT_NAME`. *Reason:* this is the name colleagues see on the platform.

**A one-line description (may be skipped).**
> "Want to describe the project in one sentence? You can skip this."
- → `PROJECT_DESCRIPTION`; empty is fine.

## Step 2 — The assistant (only when unclear)

Found in step 0 → **don't ask**; name it in one line and offer a change:
> "You're working with **Claude Code**. (Tell me if that's not right.)"

Unclear → ask:
> "Which assistant do you use — Claude Code, GitHub Copilot, Cursor, Windsurf or something else?"
- → `AI_ASSISTANT`, one of `claude-code`, `copilot`, `cursor`, `windsurf`, `generic`.
- *Reason:* each assistant looks for skills in its own place, and Trinity puts them right there.

## Step 3 — Reach the platform

All the company's skills are kept on the **internal platform**, a private git repository. Connect
**first**, because the next step shows what the platform has.

### 3.1 Can git get in?

Check quietly, in this order:
1. **Sign-in through the browser.** If `git config --get-all credential.helper` prints anything
   (on Windows: the Git Credential Manager that comes with Git for Windows), **no token is needed**:
   the first fetch opens the company sign-in in the browser once and git keeps it.
   Tell the user: "You'll sign in through your browser — if a window pops up, just log in."
2. **A token in the environment:** `AZURE_DEVOPS_TOKEN` (on GitHub hosting: `GH_TOKEN`). Meant for
   pipelines and machines without a screen; it is passed to git per process and never stored on disk.

Neither available → first recommend installing Git for Windows (https://git-scm.com), which brings
the browser sign-in with it. Only when that is impossible, guide them through a token
(`trinity-app/docs/pat-setup.md`): they create it themselves (Azure DevOps → avatar → Personal access
tokens → scope **Code → Read**) and set it **in their own terminal**
(`$env:AZURE_DEVOPS_TOKEN = "…"` / `export AZURE_DEVOPS_TOKEN="…"`). Never ask for it, never print it.

### 3.2 See what the platform has

```bash
node trinity.js resolve-registry     # reads the platform catalogue
```

Success → say how much is available, e.g. "Connected · 17 skills in 2 areas" (`setup.connect.ok`).
Access missing → back to 3.1. (For local dogfooding, an existing `trinity-registry/` is reused.)
Another platform address: `node trinity.js resolve-registry --repo <url> --refresh`.

## Step 4 — Choose the areas

Get the list from the platform — **never type it in yourself**:

```bash
node trinity.js select-discipline --list     # areas the platform offers
```

Group the areas by topic (the id up to the slash: `testing/core` → Testing) and ask:
> "What should Trinity help you with? Choose what the project needs — this can change later.
>   Testing · Core — basic skills for any testing project (10 skills)
>   Testing · E2E — … (7 skills)"
- If there is a `playwright.config.*` in the project root or the test folder, **recommend** the base
  testing areas (those without `extends`) and give the one-line reason (`setup.areas.recoWhy`).
- Several areas may be picked. With only one on offer, confirm it in a line instead of showing a menu.
- → `AREAS`, the chosen ids (e.g. `testing/core`).

**Test account — only when a testing area was picked:**
> "Does your app need a login before it can be tested?"
- **No** → continue.
- **Yes** → do **not** collect the values in the chat. Tell them where they belong:
  > "Put the address, user name and password of your test environment into the `.env` file in the
  > project — or enter them in the workbench under Settings. They stay on your computer and never go into git."
  The area's setup (step 7) reads them from there.

## Step 4.5 — Puzzles that suit the chosen areas

Company and community may already offer puzzles made for exactly these areas. Before the summary, ask:

    node trinity.js company --puzzles <AREAS joined by commas> --json

- `internal.items` are the company's puzzles. `fit: "area"` means it suits a chosen area, `"group"`
  only that area's topic. List the area matches first, one line apiece: name, kind and the single
  sentence from `description`.
  > "Your company has puzzles for these areas already: … Want me to take any of them in?"
- `community.items` appear only when asked with `--community` (the community is optional). Show them
  separately with whoever shared them (`by`), for looking only: nothing enters straight from the
  community — the company has to approve it first — so never offer to take one in.
- If nothing turns up, or `connected: false`, say nothing and move on.
- → `PUZZLES`, the chosen ids (an empty choice is fine). They are taken in during step 6, once the
  skills are fetched, with `node trinity.js company --take <ids>` (company puzzles only).

## Step 5 — Summary, then a yes

List what is about to happen, one line per item (keys `sum.*`), and ask:
> "This is what Trinity will set up:
>   Project: <name> · Assistant: <assistant> · Areas: <areas> · Skills: <n>
>   Nothing gets deleted. Shall I go ahead?"

## Step 6 — Building (four items)

Talk the user through exactly these four items (`setup.run.1` … `setup.run.4`) while the commands
run — the workbench shows the same four.

**1 · Folders for tasks and knowledge**
- Write `trinity-memory/project/config.json`, merging, never wiping (step 0.5):
  ```json
  {
    "projectName": "…", "projectDescription": "…", "aiAssistant": "…",
    "testDir": "e2e-tests", "dashboardUrl": "", "language": "de"
  }
  ```
- create the memory tree: `node trinity.js init-project`
- Only when there is no `CLAUDE.md` yet, render the base rulebook:
  `node trinity.js render-template trinity-app/setup/CLAUDE.md.template.core CLAUDE.md vars.json`
  (`vars.json` holds `{ PROJECT_NAME, PROJECT_DESCRIPTION, PRODUCT_REPO_NAME, TEST_DIR }`; write it with
  your file tools and delete it afterwards). Other assistants get their own file instead
  (`.cursorrules`, `.github/copilot-instructions.md`, `.windsurfrules`, `ai-assistant/instructions.md`).

**2 · The skills from the platform**

```bash
node trinity.js select-discipline --area <id> --assistant <AI_ASSISTANT>   # once for every area
node trinity.js resolve-workspaces     # fetch the chosen areas
node trinity.js apply-workspaces       # place them for the assistant
node trinity.js company --take <PUZZLES>   # skip when step 4.5 chose none
node trinity.js sync-skills            # refresh the skill copies
```

**3 · Register the project with the company** — only if `config.json` has a `dashboardUrl`;
otherwise leave this item out without comment (the workbench hides it as well).

**4 · Save the settings** — finished once the items above went through; then verify:

```bash
node trinity.js doctor
```

A script that exits with 0 has only *claimed* success. If something is missing, say it plainly and
run the failing check's `fix` line — never announce success over a broken installation.

## Step 7 — Pass on to the area's setup

For every installed area, see whether a setup skill `trinity-setup-<area>` came with it
— `trinity-setup-testing`, for instance:
- **It did** → announce it and run it straight away, as one continuous flow:
  > "✅ The **Testing** skills are in place. Now on to the **Testing setup** —
  > where your app runs, how to log in, and what to test…"
- **It did not** → end with the report below.

## Step 8 — Closing report (only when no area setup follows)

```
Trinity is ready in your project. 🎉
  • Skills from the platform: <areas>
  • A rulebook for your assistant (CLAUDE.md)
  • Folders for tasks and knowledge (trinity-memory/)
👉 Next: simply type "start".
   The workbench (node trinity.js ui) always shows where things stand,
   with a short explanation and a tour of the interface.
```

If an area setup runs after step 7, that setup gives the closing report instead.

---

## Rules
- Same questions, same order, same wording as the workbench: (a company project? → fetch it) → name →
  assistant (if unclear) → platform → areas → test account (testing only) → fitting puzzles → summary → four items.
- Every question has a default; Enter must work.
- Only cross-platform means: files and folders via file tools or Node scripts, no shell tricks.
- `doctor --preflight-only` before building and `doctor` afterwards — neither is optional.
- Connect to the platform **before** asking about areas.
- Take the wording from `trinity-app/locales/`; chat and workbench must say the same.
- No secret passes through the chat — nothing pasted to you, nothing printed by you.
- Only the project is changed. `trinity-brain/` is the read-only source and stays untouched.
- After an area is installed, pass on to its setup if it has one.
- A real error → stop and explain it simply: first the cause, then what to do.
