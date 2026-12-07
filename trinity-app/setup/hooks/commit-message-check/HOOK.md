---
name: "Commit message check"
description: "Check the commit subject and blank line before the body."
sources: ["git"]
when: "commit-msg"
if: []
do: [{"type":"builtin","value":"commit-message-check"}]
onError: "block"
scope: "always"
for: "team"
---

Check the commit subject and blank line before the body.
