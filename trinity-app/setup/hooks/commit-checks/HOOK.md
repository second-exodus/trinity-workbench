---
name: "Commit checks"
description: "Scan secrets and check staged JavaScript and JSON syntax."
sources: ["git"]
when: "pre-commit"
if: []
do: [{"type":"builtin","value":"commit-checks"}]
onError: "block"
scope: "always"
for: "team"
---

Scan secrets and check staged JavaScript and JSON syntax.

Only changed index files are parsed. JavaScript syntax is checked in one isolated Node/V8 process (CommonJS and ESM) without executing or linking staged code; JSON uses JSON.parse. No test suite is run. Secret scanning uses only added diff lines and is shared with secret-scan.
