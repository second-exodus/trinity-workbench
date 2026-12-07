---
name: server-update
description: Updates trinity-internal to a new version, with a backup first and a way back. Triggered by "update the server", "install the update", "server-update".
category: workflow
---

# Skill: server-update

1. server_status: note the current version and contract.
2. What is new: name the changes of the new release (from step U2 on, from the feed; until then, from the package the person put in place).
3. server_backup now. No update without a successful backup.
4. The person runs the update: unpack the package and run “Install-Bench starten”, or `docker compose pull` and `docker compose up -d`.
5. server_status: new version and contract, then server_errors since the start.
6. Name the way back: start the old version and run `node server.js --restore <backup folder>`.

Raise the workbench's minimum version only afterwards and only on request (skill update-workbenches).
