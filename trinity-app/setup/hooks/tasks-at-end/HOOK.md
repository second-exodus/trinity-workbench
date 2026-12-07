---
name: "Tasks at the end"
description: "When the AI is done: where the tasks stand now."
sources: ["claude","copilot","cursor"]
when: "stop"
if: []
do: [{"type":"run","value":"node trinity.js task summary end"}]
onError: "ignore"
scope: "always"
for: "team"
---

When the AI is done, trinity.js shows where the tasks stand now.
