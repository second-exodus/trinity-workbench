---
name: trinity-refresh
description: Saves the work to the remote in one go — stages the changed files (or the ones named), commits them and pushes. Triggered by "sync", "push", "commit and push", "push to repo", "commit everything", "trinity-refresh".
test-types: ["*"]
category: ops
---

# trinity-refresh (skill)

## Goal
Get the current changes into a commit on the remote — all of them, or only the files the user names.
Plain commit, no trailers, nothing interactive.

---

## Steps

### 1. Look before you stage
Find out what is pending:

```bash
git status          # what changed, what is staged
git diff --stat      # how much per file
```

Tell the user in a few lines which files changed.

### 2. Settle the message
The user gave a message → take it as it is.
No message given → write a short one that fits the changed files and let the user approve it.

### 3. Commit and push

```bash
git add <the named files, or . for everything>
git commit -m "<agreed message>"
git push
```

Leave out `--no-verify`, `--force` and any `Co-Authored-By` line.

### 4. Tell the user how it went

```
Sync complete
Branch: <branch>   Commit: <short hash> "<message>"
Pushed:  origin/<branch>
```

---

## Guard rails
- Files with secrets never get staged: `.env`, `auth-token.json`, credential files of any kind.
- The push is rejected (for example because the branches diverged) → ask the user how to go on; a force-push is not an option.
- There is no remote → say so and end here.
