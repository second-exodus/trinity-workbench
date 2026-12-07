---
name: "Protect important files"
description: "The AI does not change playwright.config.ts, .env, .env.* (except the templates .env.example, .env.template, .env.sample and .env.dist) and auth-token.json."
sources: ["claude","copilot","cursor"]
when: "before-write"
if: [{"var":"file","op":"matches","value":"(^|[/\\\\])(playwright\\.config\\.ts|auth-token\\.json|\\.env(?:\\.(?!(?:example|template|sample|dist)$)[^/\\\\]+)?)$"}]
do: [{"type":"block","value":"{file} must not be changed automatically."}]
onError: "block"
scope: "always"
for: "team"
---

Before the AI writes a file, the hook checks its name. The AI never changes playwright.config.ts, .env, .env.* (except the templates .env.example, .env.template, .env.sample and .env.dist) and auth-token.json automatically. The hook blocks the attempt.
