---
name: trinity-import
description: Brings the project's own skills, agents and rule files (.claude/skills, .claude/agents, .claude/rules, .github/skills, .github/agents, .github/instructions, .cursor/rules) into the Trinity brain so every AI can use them — after a check (origin, licence, scripts, tools, Claude-only parts, outward actions, overlapping triggers, puzzle rules). Reads scripts, never runs them; the person decides per puzzle. Triggered by "import skills", "import agents", "import rules", "take over our skills", "bring the skills into the brain", "skill check", "/trinity-import".
category: ops
---

# Import

## Goal

Every own skill, agent and rule file of the project lies in the brain, neutral for every AI and in the shape the puzzle rules ask for, with its origin and licence noted — and nothing was taken that deletes without asking or runs code from the net. A rule set goes to the AIs only after a person said yes to it.

## Steps

1. **Check.** Run the check — it reads only:
   - MCP: `trinity_import` with `do: "check"` (optional `names: [...]`, each `"skills:<name>"`, `"agents:<name>"`, `"rules:<name>"` or a bare name)
   - or `node trinity.js import check --json`
   Per puzzle you get `kind` (`skills`, `agents`, `rules`), `key`, `mode` (`take`, or `switch` when the brain has it already), `ready`, `result` (`ok`, `chg` = with changes, `stop`) and `checks`:
   - `origin` / `license` — own puzzle of the project, or a source that needs a licence
   - `scripts` — what the scripts do; `stop` when one deletes without asking or pipes code from the net into a shell
   - `tools` (agents) — the tools by their neutral names; a tool without one (or narrowed, like `Bash(git diff:*)`) is a finding
   - `applies` (rules) — the paths the rule set applies to, from `paths:`, `applyTo:` or `globs:`
   - `claude` — Claude-only parts, with what was found: front matter only Claude reads (`allowed-tools`, `$ARGUMENTS`, `model: opus`), MCP server names, Claude's own files (`.claude/settings.local.json`), tools only Claude has, other puzzles called with `/name`
   - `outward` — acts outside the project (`gh pr create`, `git push`, `npm publish`, HTTP writes, also `curl --data` without `-X` and commands over several lines)
   - `overlap` — the same triggers or name as another puzzle (for example `start` next to `trinity-begin`)
   - `rules` — which puzzle rules it does not follow yet (language, names, triggers, Goal/Steps …)
2. **Show the person** the result per puzzle in one line each and ask which ones to take. Never take a `stop`; say why and that it can only be taken by hand. Name every `overlap`: two puzzles with the same trigger confuse every AI, so ask which one keeps it.
3. **Take** each puzzle the person agreed to:
   - MCP: `trinity_import` with `do: "take"`, `name: "<kind>:<name>"`
   - or `node trinity.js import take <kind>:<name>`
   What Trinity does:
   - **Skill**: commits the original, copies the folder into the brain under the name the puzzle rules give, notes `origin:` and `license:`, removes the original (git keeps it) and writes the pointer files.
   - **Agent**: the same, as one file in the brain in Trinity's agent format — the tools by their neutral names, every other field and the prompt as they were.
   - **Rule file**: a **draft** rule set in the brain (`status: draft`, sent to no AI), with `applies`, `origin`, `license` and the whole text. The original stays and keeps applying until a person says yes.
   - **Switch** (`mode: "switch"`, the brain has it already): nothing is copied; the original goes, Trinity's pointer takes its place, the brain version gets `origin:` and `license:`. A skill or agent marked `status: draft` goes live with the switch — the switch is the person's yes, so ask for it. A rule set switches only when it has no `status: draft` and goes to that AI (`ready: true`); else Trinity refuses, so no AI loses a rule.
4. **Rewrite the brain copy** so it follows the puzzle rules (`trinity_puzzle_rules`):
   - the language the rules set (English by default) — translate, keep the meaning;
   - a skill: a description with its triggers, sections `## Goal` and `## Steps`;
   - an agent: a description on one line; a model only Claude knows and tools without a neutral name described in the prompt instead;
   - a rule set: sort the text into its sections (must, must not, how to write, how to comment, examples) and keep every part that fits none as its own section — drop nothing;
   - Claude-only parts described neutrally (say which tool or server is needed, not Claude's syntax; name another puzzle instead of calling it with `/`);
   - a puzzle that acts outward asks the person before it does (one sentence in the steps);
   - make overlapping triggers distinct, as the person decided.
   Keep the paths as the project wrote them: an imported puzzle's paths start from the project folder, and its pointer tells the AI so. Change only the copy in the brain, not the scripts.
5. **A rule set**: show the person the draft (Brain › Rule sets) and ask for a yes. Once it is approved and goes to the AI, run take again for it — that switches the original to Trinity's pointer.
6. **Check again**: `trinity_import` `do: "check"` no longer lists the puzzle, and the Baseline line "puzzles follow the rules" (`trinity_baseline`, id `puzzle-rules`) has no deviation for it.
7. Tell the person in one line per puzzle: new name, what you changed, whether it is still a draft, the commit.

## Rules

- Scripts are read, never run — not even to "try" them.
- Decisions stay with the person: which puzzles, whether a `chg` is fine, and the yes to every rule set.
- Never push; Trinity only commits.
