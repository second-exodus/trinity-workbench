---
name: trinity-upgrade
description: Brings a project that already uses trinity up to newer bundle versions. Before anything is written it shows what would change in skills, conventions and CLAUDE.md, and it leaves local edits alone — files marked <!-- user-edit --> and protected sections. Triggered by "update framework", "bump bundle version", "upgrade skills", "trinity-upgrade".
test-types: ["*"]
category: workflow
---

# trinity-upgrade (skill)

## Goal
Move a project that consumes trinity onto newer bundle versions while keeping everything the
project changed for itself. Nothing is applied before the user has seen a structured preview.

---

## Before you begin
- The project was set up with `trinity-install`, so `trinity-memory/project/config.json` exists.
- The engine is a **separate clone** in `.trinity/` with its own repository. Getting newer versions
  means pulling that clone first: `cd .trinity && git pull && cd ..`
- Alternatively the WA bundle versions are pinned in `trinity-memory/project/sources.json`.

> **Where the engine is:** `.trinity/trinity-brain/`, as given by `trinity.config.json → brainDir`.
> Call its scripts through the launcher in the project root, `node trinity.js <script>`, and never
> through a fixed `trinity-brain/…` path.

---

## What gets updated, and what is protected

| What | Comes from | Protection of local changes |
|---|---|---|
| Skills in `.workbench/` or `.claude/skills/` | `trinity-brain/skills/`, via `sync-skills.js` | skills managed by a WA are never overwritten |
| Conventions in `trinity-brain/conventions/` | re-rendered from `trinity-app/setup/conventions/` | a `<!-- user-edit -->` marker makes the file skip |
| Sections of CLAUDE.md | `trinity-app/setup/fragments/` | only what sits between `<!-- BEGIN:* -->` and `<!-- END:* -->` may be replaced; the rest is local |
| `trinity-memory/project/config.json` | — | belongs to the user, never updated |

---

## Steps

### 0. Note the current state
1. In `trinity-memory/project/config.json`, look at `appliedVersions` if it is there.
2. In `trinity-memory/project/sources.json` (if it exists), note the versions pinned now.
3. Take the active test types from `config.json → testTypes`.

### 1. Find the differences without changing anything
Skills, as a dry run:

```bash
node trinity.js sync-skills --dry-run    # preview only, writes nothing
```

It lists which skills would be added, updated or removed compared with `.workbench/skills/`.

Conventions — compare `trinity-app/setup/conventions/` with `trinity-brain/conventions/`:
- a file with `<!-- user-edit -->` in its first five lines is left out;
- for every other changed file show a unified diff.

CLAUDE.md:
- read the current `CLAUDE.md`;
- render the fragments from `trinity-app/setup/fragments/` anew;
- compare section by section along the `<!-- BEGIN:<type> -->` / `<!-- END:<type> -->` markers;
- inside the markers → show the diff; outside → local text, leave it completely alone.

### 2. Show a preview
Summarise in plain words, for example:

```
Update preview (trinity-upgrade), 2026-11-30
Skills       + trinity-fetch-specs          new
             ~ trinity-install                changed: question Q1.14 added
Conventions  ~ test-quality-rules.md        changed: now points to scan-tests.js
             skipped: auth-patterns.md      carries <!-- user-edit -->
CLAUDE.md    ~ section <!-- BEGIN:api -->   changed: trinity-fetch-specs in the table
             kept: all text outside the markers
Bundles      firma/testing 0.4.1 → 0.4.2
Go ahead and apply all of this? (y/n)
```

Nothing changed → say "Already up to date." and end.

### 3. Sort out local edits before writing
For every file about to change:
1. `<!-- user-edit -->` in the first five lines → skip the file and say so.
2. In CLAUDE.md, any lines outside the `<!-- BEGIN/END -->` markers → keep them.
3. A convention without a marker → check `git blame`; if the user, not trinity-install, made the last
   change, treat it as a local edit and warn before overwriting it.

### 4. Apply, once the user agreed
1. Skills: `node trinity.js sync-skills` — skills managed by a WA protect themselves.
2. Conventions: write only the changed files that were not skipped into `trinity-brain/conventions/`.
3. CLAUDE.md: replace nothing but the text between `<!-- BEGIN:<type> -->` and `<!-- END:<type> -->`; everything else stays as it is.

### 5. Record what was applied
Write the stamp into `trinity-memory/project/config.json`:

```json
{
  "appliedVersions": {
    "trinity-brain": "<HEAD commit of the .trinity clone>",
    "firma/testing": "0.4.2",
    "updatedAt": "2026-11-30"
  }
}
```

The stamp is the one reliable record of the last update; the next `trinity-upgrade` compares against it.

### 6. Keep a run log
Write `trinity-memory/skill-output/trinity-upgrade/YYYY-MM-DD_update.md`, e.g.:

```markdown
# trinity-upgrade, 2026-11-30

| | before | after |
|---|---|---|
| trinity-brain | <old hash> | <new hash> |
| firma/testing | 0.4.1 | 0.4.2 |

Applied: skills +1 / ~1 / -0 · conventions ~1, one skipped (user-edit) · CLAUDE.md: api section
Protected and left alone: trinity-brain/conventions/auth-patterns.md (<!-- user-edit -->)
```

### 7. Commit

```bash
git add CLAUDE.md trinity-memory/ .workbench/
git commit -m "chore: trinity-upgrade <version> (N skills, M conventions)"
```

Leave out `--no-verify`, `--force` and any `Co-Authored-By` line.

---

## The markers in CLAUDE.md

Updating CLAUDE.md works only through these HTML comments:

| Marker pair | Replaced on update … |
|---|---|
| `<!-- BEGIN:core -->` … `<!-- END:core -->` | every time |
| `<!-- BEGIN:ui -->` … `<!-- END:ui -->` | when the `ui` test type is active |
| `<!-- BEGIN:api -->` … `<!-- END:api -->` | when the `api` test type is active |
| no marker | never — that text is the project's own |

The fragments in `trinity-app/setup/fragments/` already carry these markers.

---

## Ways to protect your own changes

1. **A whole file:** make `<!-- user-edit -->` the first line of a conventions file; the update passes it by.
2. **Part of CLAUDE.md:** keep it outside the `<!-- BEGIN/END -->` markers; such text is never touched.
3. **An override:** create `trinity-brain/conventions/<name>.override.md`. After the template
   version has been written, trinity-upgrade copies the override over `<name>.md`, so the override wins.

---

## What this skill writes

| What | Kind | Where |
|---|---|---|
| Skills | Kind 2 (state) | `.workbench/skills/` or `.claude/skills/` |
| Conventions | Kind 2 (state) | `trinity-brain/conventions/` |
| CLAUDE.md sections | Kind 2 (state) | `CLAUDE.md` |
| Version stamp | Kind 2 (state) | `appliedVersions` in `trinity-memory/project/config.json` |
| Run log | Kind 3 (append-only), one file per run | `trinity-memory/skill-output/trinity-upgrade/YYYY-MM-DD_update.md` |
