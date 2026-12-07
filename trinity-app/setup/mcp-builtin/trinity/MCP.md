---
name: "Trinity"
description: "Read, explain, check and save Trinity's own puzzles (hooks, rule sets, modules, skills, agents, tasks, conventions, workflows, task types, overview pages and widgets, documentation, assets, looks and designs, MCP servers, settings, Trinity's face and voice, tools, focus profiles) with the same rules as the UI; plus Trinity's stage, the drawing board, pointing in the app, the focus timer, tools and keys; trinity-internal (find, share, take over, review, access, board, chat, events) as on its pages."
kind: "program"
command: "node trinity.js mcp serve"
env: {}
tools: {"allow":["trinity_list","trinity_read","trinity_explain","trinity_check","trinity_save","trinity_remove","trinity_run","trinity_show","trinity_stage","trinity_board","trinity_point","trinity_focus","trinity_tool","trinity_roam","trinity_keys","trinity_graph","trinity_baseline","trinity_stats","trinity_core","trinity_puzzle_rules","trinity_import","trinity_internal","trinity_share","trinity_team"]}
for: "team"
---

## Goal

Use this server whenever you want to look up or create something in Trinity: hooks, rule sets, modules, skills, agents, tasks, conventions, workflows, task types, overview pages and widgets, documentation, assets, looks and designs, MCP servers, settings, Trinity's face and voice. Ask trinity_explain for the fields and check with trinity_check before you propose something, instead of writing the files by hand.

## Steps

To explain something with a drawing, use trinity_board: read shows what is on the drawing board (with the connections in words), draw puts a sketch on it, add extends it; the person can keep drawing on it.

To find out what is linked to what (which agent uses which skill, which task names which module, where a link points nowhere), use trinity_graph: without id all points and lines, with id only the neighbours of one point (depth 1 to 4). It is the same graph the person sees in the overview.

To find out whether the project has everything you need to work properly (README with commands, architecture, glossary, llms.txt, instruction file …), use trinity_baseline: per standard present, thin, elsewhere, missing or not needed, with the path and whether it is linked in your instruction file. With gaps only the gaps, with id one standard plus the start of its file or template. With do you act like the page: make (create a template, never over an existing file), map with path (assign a file that lives elsewhere), no, later, undo and sync (Trinity's parts in the instruction files). Suggest filling a gap and ask before you create or assign anything. A created template is "thin" afterwards: fill it with real content from the project. For a gap, trinity_baseline lists under suites the suites in trinity-internal that fill it: suggest one; the person takes it over in trinity-internal.

For trinity-internal there are three tools that do the same as its pages: trinity_internal only reads (projects, discover with search and topic tree, one entry with versions and pictures, people, start with review and news, what this project can share, what is taken over, the plan for taking over, access, board, chat, direct chats, unread, events). trinity_share shares (single or as a suite, with pictures and videos), takes over (on request with Trinity's proposal per card), decides submissions (reject only with a reason), and changes the own profile, access and release as far as the person may. trinity_team moves or creates cards, writes in the chat, sets the read state and the own status, creates, changes, accepts or declines events and sums up after a call. Beyond that the three tools do everything else the pages do: settings, profile picture, reactions and votes, topic channels, notifications, in a call ring, decline, leave, react and lead, and for admins the platform setup, privacy, people, protocol and backups. Secrets (invite codes, joining with a code, signing in, pool keys, calendar addresses) and pushing stay with the person: such an answer has error "human" and names the place to open with trinity_show. Ask the person before you share, take over, decide, write or change anything about access or settings.

To find out what the project really uses (which skills, hooks, agents, MCP servers how often and which never, which commands you keep typing by hand, which docs are never read), use trinity_stats: without arguments everything for 30 days, with part only arts, commands, files or sessions, with id one entry with its runs. A command with candidate: true is a candidate for a skill or hook.

What Trinity brings into this project (trinity-core: skills, hooks, templates, the MCP, pointers in the instruction files, Copilot) is shown by trinity_core: without arguments the list by group, with do: "on" or "off" and row you switch a row as under Settings › trinity-core. Switch only when the person wants it; afterwards Trinity puts the project's files in order and commits the setting.

How puzzles look in this project (language of the puzzle files, for which AIs, names, review, structure of a skill …) is shown by trinity_puzzle_rules: without arguments every rule with its value and the puzzles that deviate. Follow them when you write a puzzle. With do: "set", id and value you change a rule as under Settings › Puzzle rules, only when the person wants it. Do not change deviations on your own: they are findings of the inventory (trinity_baseline).

To bring the project's own skills (in .claude/skills or .github/skills) into the brain for every AI, use trinity_import: do: "check" is the skill check (origin, licence, scripts, Claude-only parts, outward actions, puzzle rules; reads only, scripts are never run), do: "take" with name takes one skill the person agreed to (committed, the original stays in git). Then rewrite the brain copy after the puzzle rules, as the skill trinity-import says.
