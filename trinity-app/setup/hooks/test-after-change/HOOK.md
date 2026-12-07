---
name: "Test after a change"
description: "When the AI wrote a .spec.ts, the test runs in the matching project. If it is red, the AI learns about it."
sources: ["claude","copilot","cursor"]
when: "after-write"
if: [{"var":"file","op":"contains","value":"*.spec.ts"}]
do: [{"type":"script","value":"run-spec.js"}]
onError: "tell"
scope: "always"
for: "team"
---

When the AI wrote a .spec.ts, run-spec.js starts the test in the matching Playwright project (apitests or ui-chromium). If it is red, the AI gets the last lines of the output.
