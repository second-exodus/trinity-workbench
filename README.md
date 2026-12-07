<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/banner-dark.webp">
    <img alt="Trinity: a triangle of dots with Workbench, Community and Internal at its sides" src="assets/readme/banner-light.webp" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/second-exodus/trinity-workbench/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/second-exodus/trinity-workbench?label=release&color=1ed760"></a>
  <a href="https://github.com/second-exodus/trinity-workbench/releases/latest/download/Trinity.zip"><img alt="Download Trinity.zip" src="https://img.shields.io/badge/download-Trinity.zip-1ed760"></a>
  <a href="LICENSE"><img alt="License: free to use" src="https://img.shields.io/badge/license-free%20to%20use-737a6e"></a>
  <img alt="Works with Claude Code, GitHub Copilot, Cursor, Windsurf and any other AI" src="https://img.shields.io/badge/works%20with-Claude%20Code%20%C2%B7%20Copilot%20%C2%B7%20Cursor%20%C2%B7%20any%20AI-0c0d0c">
</p>

<p align="center">
  <b>The IDE for your agents.</b> Trinity keeps the skills, agents, rules and memory your AI works with<br>
  as plain files in your repo, checks them, and shows live what every AI reads and changes.
</p>

<p align="center">
  <a href="https://github.com/second-exodus/trinity-workbench/releases/latest/download/Trinity.zip"><b>Download</b></a> ·
  <a href="https://trinity-universe.com">Website</a> ·
  <a href="https://community.trinity-universe.com">Community</a> ·
  <a href="QUICKSTART.md">Quickstart</a>
</p>

<p align="center">
  <img alt="The Trinity Workbench: Brain and Memory on the left, Trinity's chat in the middle. She read the code and the rules and asks before she creates a test file: Allow once, Allow for this chat, Decline." src="assets/readme/workbench.webp" width="100%">
</p>

## What you get

- **One Brain for every AI.** Skills, agents, rules and conventions live as plain files in your repo. Claude Code, GitHub Copilot, Cursor, Windsurf or any other AI reads the same ones, so you write a rule once.
- **You see what your agent does.** Every file it reads, every rule and skill it uses, every change it makes, live. It asks before it changes anything.
- **Talk instead of typing.** In voice mode Trinity's face listens, answers out loud and moves her mouth with her words.
- **Work in phases.** A task goes through brainstorm, plan and tasks (or your own phases), and an agent checks each step.
- **Keys stay with people.** A person enters keys, the AI never sees them. Trinity commits, a person pushes.
- **Share what works.** With **Trinity Internal** your teams share their skills and agents on your company's own server. In the **[Trinity Community](https://community.trinity-universe.com)** people share theirs with everyone, straight from their Git repos.

## Download and install

You need **Node.js** (LTS) and **git** on your computer.

1. **Download [Trinity.zip](https://github.com/second-exodus/trinity-workbench/releases/latest/download/Trinity.zip)**, always the newest version. Every version: [Releases](https://github.com/second-exodus/trinity-workbench/releases).
2. **Unpack it into your project folder**, where your code lives.
3. **Run the setup:** on macOS or Linux `sh trinity-setup.sh`, on Windows double-click `Trinity-Setup.cmd`. It checks Node.js and git, puts Trinity into `trinity-workbench/` and opens the workbench in your browser.

Afterwards you start the workbench with `node trinity-workbench/trinity.js ui`, or open your AI in the project and type `setup` or `start`. Your own files stay as they are, and Trinity's program in `trinity-workbench/.trinity/` never goes into your project's git history.

**Update:** run `git pull` inside `trinity-workbench/.trinity` (from version 2026.11.25.3 on), then `node trinity-workbench/trinity.js sync-skills`. Or unpack a newer Trinity.zip the same way and run the setup again. Your project's memory stays.

## Working with it

You talk to your AI as always. A few words do a lot:

| Say this | and your AI will |
|---|---|
| `setup` | set Trinity up in this project (once) |
| `start` | look at the open tasks and work through them |
| `status` | show what is in progress, planned and done |
| `spec this out: <thing>` | turn a request into spec, plan and tasks, then do it |
| `sync` | save and upload your changes |

Without an AI, three commands always work:

| Run this | and you get |
|---|---|
| `node trinity-workbench/trinity.js ui` | the workbench in your browser |
| `node trinity-workbench/trinity.js status` | how far the setup got and the one thing to do next |
| `node trinity-workbench/trinity.js doctor` | whether everything can work, and the exact fix for what is broken |

## Talk with Trinity

<p align="center">
  <img alt="Voice mode: Trinity's face, made of points of light, in the middle of the workbench. Under it: listening, and what was said: Write a test for the discount, then fix the total." src="assets/readme/voice.webp" width="100%">
</p>

Press the voice button in the chat and just talk. Trinity listens until you pause, answers out loud, and her mouth moves with her words. Then she listens again. Your browser can hear and speak on its own. With a connection such as OpenAI her voice sounds more natural, and in a real-time conversation she answers in about half a second and you can interrupt her.

## Share what works

<p align="center">
  <img alt="Trinity Community: Discover shows shared skills, agents and rule sets with their covers, trending this week and what is happening now." src="assets/readme/community.webp" width="100%">
</p>

The **[Trinity Community](https://community.trinity-universe.com)** is free: find skills, agents, rule sets and hooks other people share from their own Git repos, and share yours. Your AI checks first where something belongs in your project. **Trinity Internal** does the same inside your company, on your own server, with your company login. Prices and a 30-day trial: [trinity-universe.com](https://trinity-universe.com).

## Frequently asked

**Do I need to know how to code?** No, to get going. Your AI does the code. Knowing what your app should do is what matters.

**Where do my passwords go?** Only into your local `.env` file. Never into the code, never uploaded, never into the chat.

**Which AI does it work with?** Claude Code, GitHub Copilot, Cursor, Windsurf, OpenClaw or any other. The setup asks which one you use and puts the instructions where that tool looks for them.

**Is it open source?** No. You may download and use it free of charge, also in a company. It stays the property of Second-Exodus. See [LICENSE](LICENSE). What it does on your computer is listed in [SECURITY.md](SECURITY.md).

## More details

<details>
<summary><b>What goes where in your project</b></summary>

```
your-project/
└── trinity-workbench/
    ├── .trinity/        Trinity's program. Its own git repo, updated with git pull, never in your history.
    ├── trinity-brain/   skills, agents, rule sets, conventions, hooks: what your AI works with
    ├── trinity-memory/  what your project knows: project docs, modules, tasks
    ├── trinity.js       the launcher
    └── CLAUDE.md …      short pointers so every AI finds the Brain
```

Brain and Memory are normal files you commit with your code. `.trinity/` is not.
</details>

<details>
<summary><b>Clone instead of the zip, or pin a version as a submodule</b></summary>

From your project folder:

```bash
git clone https://github.com/second-exodus/trinity-workbench trinity-workbench/.trinity
node trinity-workbench/.trinity/trinity-app/engine/install-into.js --target trinity-workbench --host ..
```

To pin a version in your repo instead, add it as a submodule:

```bash
git submodule add https://github.com/second-exodus/trinity-workbench trinity-workbench/.trinity
```

After cloning the project, run `git submodule update --init`. To move to a newer version, `git submodule update --remote`.
</details>

<details>
<summary><b>Never commit <code>.cache/</code></b></summary>

`trinity-workbench/.trinity/.cache/` holds caches, including cloned source repos whose `.git/config` can contain access tokens. It is git-ignored, and a submodule never carries it. If you ever copy Trinity's files straight into your own repo, leave out `.cache/` and every nested `.git/`, or tokens end up in your git history.
</details>
