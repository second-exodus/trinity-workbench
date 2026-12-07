# Quickstart: up and running in 3 steps

> The short version. Everything else is in the [README.md](README.md).
> You need an AI assistant for coding (for example **Claude Code**) opened in your project folder, plus **Node.js** (LTS) and **git**.

---

## ⓿ Add Trinity to your project (one time per project)

### The easiest way: unpack and double-click

1. Download [Trinity.zip](https://github.com/second-exodus/trinity-workbench/releases/latest/download/Trinity.zip) (always the newest version, every version under [Releases](https://github.com/second-exodus/trinity-workbench/releases)) and unpack it into your project folder. "Extract all" into a
   subfolder works too, Trinity then moves itself one level up.
2. On Windows double-click **`Trinity-Setup.cmd`**; on macOS or Linux run `sh trinity-setup.sh` instead.

The program checks Node.js and git and opens the download page if something is missing. Then it sets
Trinity up in `trinity-workbench/` and opens the workbench in your browser.

Your own files, skills and entries in `.claude/settings.json` stay as they are. To update, unpack a newer
zip the same way and double-click again. `trinity-memory/` stays.

**Anyone who clones the project needs the zip too.** The program itself (`trinity-workbench/.trinity/`)
is not committed. So that person also unpacks the zip into the project folder and double-clicks
`Trinity-Setup.cmd`.

### Alternative: clone it by hand

Run the commands in the **root folder of your project**. Trinity ends up in its own folder `trinity-workbench/`,
its program in `trinity-workbench/.trinity/` as a repo of its own that never mixes with yours. Next to it come an
empty memory and a small launcher. Your `README`, `CLAUDE.md` and other existing files stay untouched.

```bash
# bash / zsh (e.g. on Linux or macOS):
git clone https://github.com/second-exodus/trinity-workbench trinity-workbench/.trinity && \
  node trinity-workbench/.trinity/trinity-app/engine/install-into.js --target trinity-workbench --host ..
```

```powershell
# Windows PowerShell:
git clone https://github.com/second-exodus/trinity-workbench trinity-workbench/.trinity
if ($?) { node trinity-workbench/.trinity/trinity-app/engine/install-into.js --target trinity-workbench --host .. }
```

Bootstrap runs by itself at the end. Your project's repo ignores `.trinity/`, so the program never
ends up in your git history.

**Updating later:** pull the `.trinity/` folder. `trinity-memory/` (your project's state) stays untouched:

```bash
cd trinity-workbench/.trinity && git pull && cd ../..
node trinity-workbench/trinity.js sync-skills
```

## ⓪ Only the first time

If the program is **already** in your project, or `install-into` skipped bootstrap, start it like this:

```bash
node trinity-workbench/trinity.js bootstrap
```

It checks Node and git, installs what the tools need and makes the skills visible to your assistant.
If `setup` ever "does nothing", this helps.

## ① Type `setup` or click through it

**Rather click?** Run this command and the workbench opens in your browser: first a short
introduction by Trinity, then the setup. Same questions, same result, no assistant needed:

```bash
node trinity-workbench/trinity.js ui        # → http://localhost:3040/app/
```

The setup first checks whether it can run at all (Node, git, write access). Before each step it says what
the step does, and when something goes wrong, what to do. You can close it and continue later, it picks up where you left off.

**Rather type?** Tell your assistant `setup`. It asks the same questions in the same order
as the workbench:

- **What should your project be called?** The folder name is suggested, a one-sentence description is optional.
- **Which assistant do you use?** Only asked if it is not detected (Claude Code, Copilot, Cursor, Windsurf, others).
- **What should Trinity help with?** Pick one or more areas (for example **Testing**), a fitting one is recommended.
- **Does your app need a login for tests?** Only for Testing. The details go into `.env`, never into the chat.

After a short summary Trinity sets everything up. A Testing area then continues
with its own setup (what to test, where the app lives).

Whatever is not asked, Trinity sets to a sensible default **and tells you so**.

## ② Enter your credentials

The setup creates `.env.example`. Copy it and enter the real login details:

```bash
cp .env.example .env      # afterwards edit .env and put in the real values
```

This file stays on your computer. It is never uploaded and never shown in the chat.

## ③ Type `start`

Your assistant reads the task board and starts working.

---

## Share with Trinity Internal

This works when your company runs a Trinity Internal server. You get its address and an invitation from the
person who set it up.

**Connect (once per computer):**

- **With the invitation link:** start the workbench, open the link and click "Open in the workbench". Address and
  code are already filled in, you only confirm.
- **By hand:** gear icon at the top right › Connectors. Enter the address and click "Connect", then code and name, then "Join".

"trinity-internal" then appears at the top. Address and login stay on your computer and never go into the repo.

**Share:** trinity-internal › your project on the left under "My project" › "Share". There are three ways:

- **Share one by one:** every skill, agent or rule set on its own.
- **Share as a suite:** several parts together, for example a page with its widgets.
- **Share the setup as a template:** the whole setup, to build a project from it.

Pick a topic, tick the cards and click "Submit". Only what is committed is shared.

**Take over:** open a card under Discover or Suites and click "Take over". Trinity puts the files into
your project and makes exactly one commit for them.

**Updates:** when someone shares a new version, Trinity shows it. If you take it over, your own changes
stay. Where both sides changed the same place, Trinity marks it and you decide.

The first start of the workbench takes a few seconds, the screen stays dark until then.

---

## Remove Trinity from a project

In the folder `trinity-workbench/`:

```bash
node trinity.js unlink --dry-run   # shows which references would be taken out
node trinity.js unlink             # takes out references, hooks and MCP entries; your own files and entries stay
```

Then delete the folder `trinity-workbench/` and, if they are there, `Trinity-Setup.cmd` and `trinity-setup.sh`.
`unlink` commits nothing. You see the result with `git status`.

---

## When something does not work

**Nearly every question is answered by these two commands:**

```bash
node trinity-workbench/trinity.js status    # Where am I? What is missing? What is the next step?
node trinity-workbench/trinity.js doctor    # Can this run at all? What exactly is broken, and how do I fix it?
```

`doctor` names the problem in plain words and the fix with it.

| Symptom | Fix |
|--------------|------------|
| Nothing happens when you type `setup` | Run `node trinity-workbench/trinity.js bootstrap` once, then say `setup` again. |
| You don't know whether the setup is done | `node trinity-workbench/trinity.js status` shows what is done, what is open and what comes next. |
| Something else went wrong during setup | `node trinity-workbench/trinity.js doctor` says what is broken and how to fix it. |
| "Node.js 18+ required" / "git is not installed" | Install [Node.js](https://nodejs.org) (LTS) and/or [git](https://git-scm.com) and run bootstrap again. |
| You have your own skills or settings in `.claude/` | No problem. Trinity only removes skills it installed itself and adds its entries to `.claude/settings.json`. Yours stay. |
| The setup stopped halfway | Just start it again (`setup` or `node trinity-workbench/trinity.js ui`). What is done is skipped, nothing is overwritten. |
| The tests cannot reach the app | Check in `.env` whether the web address and login details are right. |
| "login failed" during setup | Username or password in `.env` are wrong, or the app uses a different kind of login. Tell your assistant. |
| A setup answer was wrong | Nothing is final. Tell your assistant what to change, or run `setup` again. |

**English or German.** The tools speak both. Set `language` in
`trinity-workbench/trinity-memory/project/config.json` (`"en"` or `"de"`), or switch in the workbench (brush icon or Settings › Appearance).

---

## What next?

- **`node trinity-workbench/trinity.js status`** shows at any time how far the setup is and what is missing.
- Tell your assistant **`status`** to see what is in progress, planned and done.
- Say **`spec this out: <plan>`** and a request becomes a spec with a plan and tasks, which are then worked through.
- If you picked **Testing**: **`write tests for <feature>`** adds tests, **`tests are breaking`** repairs them.

You don't have to memorize any commands. Describe in your own words what you want.
