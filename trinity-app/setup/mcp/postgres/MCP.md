---
name: "Postgres"
description: "Look into the database with read-only queries."
kind: "program"
command: "npx -y @modelcontextprotocol/server-postgres ${DATABASE_URL}"
env: {"DATABASE_URL":"Connection to the database, ideally a user that may only read (postgresql://…)"}
for: "me"
---

Use this server to look up test data. It can only read.
