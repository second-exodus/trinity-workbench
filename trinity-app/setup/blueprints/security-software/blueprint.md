---
name: security-software
title: Security · Software
version: 2
discipline: security
description: What a software project's security area should cover when AI agents write code in it.
---

## Secrets
> Keys and passwords never land in the repo and stay out of the AI's reach.
- A secret scan runs before every commit
  id: secret-scan
  needs: git-hook
- The AI never reads or edits .env files
  id: no-env
  needs: hook
- Access keys live in a secret store, never in the repo
  id: secret-store
  needs: rule
  check: config secrets.store

## Dangerous commands
> Commands that destroy work or skip checks are stopped before they run.
- Destructive commands (rm -rf, force push and the like) are stopped
  id: stop-destructive
  needs: hook
- Checks are never skipped (--no-verify)
  id: no-skip
  needs: hook

## Dependencies
> Packages are checked for known vulnerabilities when added and every week.
- New packages are checked for known vulnerabilities before they are added
  id: check-new
  needs: skill
- Known vulnerabilities come from the repo host
  id: host-alerts
  needs: mcp
- All packages are checked once a week
  id: weekly
  needs: agent, schedule

## Review
> Code is read for security gaps before a task is done and before a release.
- Every diff is read for security gaps before a task is done
  id: diff-review
  needs: agent, hook
- A penetration test runs before every release
  id: pentest
  needs: agent
