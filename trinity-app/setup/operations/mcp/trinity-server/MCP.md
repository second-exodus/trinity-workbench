---
name: "trinity-server"
description: "The trinity-internal server this Install-Bench runs: state, log, errors, setup, backups, workbench versions, test mail. Only with this bench's admin account; secrets never go out."
kind: "program"
command: "node trinity.js mcp server"
env: {}
tools: {"allow":["server_status","server_log","server_errors"]}
for: "team"
---

Reading needs no confirmation (server_status, server_log, server_errors). For everything that changes something or sends something out
(server_settings set, server_backup now, server_workbenches min, server_mail_test), the AI system asks first;
the rule set "Operations" also requires showing the change as before/after first.
