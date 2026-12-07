---
name: "Feedback loop"
description: "After every playwright test: if a test is red twice in a row, the feedback loop creates a task."
sources: ["claude","copilot","cursor"]
when: "after-shell"
if: [{"var":"command","op":"matches","value":"playwright\\s+test"}]
do: [{"type":"run","value":"node trinity.js feedback-loop"}]
onError: "ignore"
scope: "always"
for: "team"
---

After every playwright test the feedback loop runs. If a test is red twice in a row, it creates a task.
