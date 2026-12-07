---
name: "Open the dashboard"
description: "At session start the AI Dashboard opens when a dashboardUrl is set."
sources: ["claude"]
when: "session-start"
if: []
do: [{"type":"script","value":"open-dashboard.js"}]
onError: "ignore"
scope: "always"
for: "team"
---

At session start open-dashboard.js opens the AI Dashboard in the browser when trinity-memory/project/config.json has a dashboardUrl.
