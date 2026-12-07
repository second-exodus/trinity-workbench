---
name: find-errors
description: Finds the cause of an error on the trinity-internal server from its state, errors and log, and proposes a change. Triggered by "doesn't work", "error", "why is no mail arriving", "find-errors".
category: debug
---

# Skill: find-errors

1. server_errors (24 hours), then server_log with level warn for the time around the error.
2. server_status and, when it is about settings, server_settings read.
3. The cause in one sentence, with the line from the log as evidence.
4. The proposal as before/after; server_settings set only after the confirmation.
5. Check that it works (test mail, server_errors since the change).

Common cases: mail 535 (login, port, security), TURN not reachable (firewall, `calls.turn`), projects do not check in (`allowedRepos`), sign-in with OIDC (redirect address, the server's clock).
