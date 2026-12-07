---
name: server-check
description: Checks the trinity-internal server from the address to the backup and returns a list with ✓ and –. Triggered by "check the server", "is everything running", "server-check".
category: check
---

# Skill: server-check

Read server_status, server_errors (24 hours), server_backup list and server_workbenches list, and return ✓ or – with one sentence for each item:

| Item | ✓ when |
|---|---|
| Running | server_status answers |
| Database | `db` is set, no database errors in server_errors |
| Mail | `mail.ready` and `mail.password`; a test mail only on request |
| Backup | not `off`, the latest one is younger than 26 hours and `ok` |
| Space | data folder not `partial`; name its size |
| Errors | no `error` in the last 24 hours |
| Workbenches | nobody below the minimum version, otherwise name them |

Only read, change nothing. For every –, a proposal for what to do next.
