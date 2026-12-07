---
name: "Hand over open tasks"
description: "At session start the AI reads where the tasks stand."
sources: ["claude","copilot","cursor"]
when: "session-start"
if: []
do: [{"type":"run","value":"node trinity.js task summary start","toAi":true}]
onError: "ignore"
scope: "always"
for: "team"
---

At session start trinity.js sums up the open tasks in one line. The AI reads it too.
