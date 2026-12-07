---
name: server-backup
description: Shows the backups, backs up now and explains how to restore. Triggered by "back up", "backup", "restore", "server-backup".
category: workflow
---

# Skill: server-backup

- **View:** server_backup list: when, where to, how many are kept, the latest one with its size and whether it is ok.
- **Back up now:** server_backup now (ask first), then list again.
- **Check the place:** if `dir` is on the same disk as `daten/`, point it out: a backup right next to the data does not protect against losing the disk.
- **Restore:** stop the server, `node server.js --restore <backup folder>`, start the server, server_status. The person runs it; Trinity names the exact command.
