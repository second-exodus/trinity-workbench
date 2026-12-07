---
name: trinity-overview
description: >
  Shows the project's AI Dashboard in the browser. Reach for it when someone
  types /dashboard, says "open the dashboard", or wants numbers about the
  project: KPIs, stats, test metrics, refactoring metrics. Use it whenever a
  person working inside a project folder wants to look at that project's AI activity.
test-types: ["*"]
category: ops
---

# Skill: trinity-overview

## Goal

Bring up the dashboard page of this project — or, when no dashboard is set up, say that in one line.

## Steps

1. **Look up the settings** in `trinity-memory/project/config.json`:
   - `dashboardUrl` is where the dashboard lives,
   - `projectName` names the project in the address.
   No `config.json`, or an empty `dashboardUrl`, means the dashboard is switched off.

2. **Put the address together.** It is `[dashboardUrl]/projects/[projectName]`.
   Switched off → open nothing; go straight to the short notice in step 4.

3. **Hand the address to the system browser**, depending on where you run:

   | Environment | Command |
   |---|---|
   | WSL | `cmd.exe /c start <URL> 2>/dev/null \|\| true` |
   | Linux / macOS | `xdg-open <URL> 2>/dev/null \|\| open <URL> 2>/dev/null` |
   | Windows | `Start-Process "<URL>"` |

4. **Say what happened:**
   - opened → "Dashboard opened: <URL>"
   - switched off → "Dashboard not configured (`dashboardUrl` missing)."
