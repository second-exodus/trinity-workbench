---
name: git-team
title: Git work in a team
version: 1
discipline: git
description: How commits, branches and pushes work when people and AI agents share a repo.
---

## Commits
> Every commit says what changed, in one format, and passes the checks first.
- Commit messages follow one format (one line, then text)
  id: message-format
  needs: rule
- The commit message is checked when committing
  id: message-check
  needs: git-hook
- Checks run before every commit
  id: pre-commit
  needs: git-hook, hook

## Branches
> Changes reach main through a branch and a pull request that explains them.
- Work happens on a branch, never directly on main
  id: branch-first
  needs: rule
- A pull request has a title and a text that say what changed
  id: pr-text
  needs: skill

## Pushing
> A person decides what leaves the computer; work goes up in small, working steps.
- Only a person pushes; the AI never pushes on its own
  id: person-pushes
  needs: hook, rule
- Changes are committed in small steps that each work
  id: small-steps
  needs: rule
