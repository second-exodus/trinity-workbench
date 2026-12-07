---
name: update-workbenches
description: Shows who uses which workbench version and sets a minimum version on request. Triggered by "workbench versions", "minimum version", "who is out of date", "update-workbenches".
category: workflow
---

# Skill: update-workbenches

1. server_workbenches list: how many per version, the newest one, who is below the minimum version.
2. Name who is one or more versions behind.
3. Set the minimum version only on explicit request (server_workbenches min). Say first who can then only read.
4. Setting it empty removes the minimum version.
