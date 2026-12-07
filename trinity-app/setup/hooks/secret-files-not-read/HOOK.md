---
name: "Do not read files with secrets"
description: "The AI may not read runner.env, runner.json, personal.json and anmeldungen.json."
sources: ["claude","copilot","cursor"]
when: "before-read"
if: [{"var":"file","op":"matches","value":"(^|[/\\\\])(?:runner\\.env|runner\\.json|personal\\.json|anmeldungen\\.json)$"}]
do: [{"type":"block","value":"{file} holds secrets and must not be read automatically."}]
onError: "block"
scope: "always"
for: "team"
---

Before the AI reads a file, the hook checks the file name. It blocks the files that hold values or keys
outside .env: runner.env (the values a runner of the internal got from Memory › Secrets),
runner.json (the runner's key), personal.json (formerly the person's key for the internal) and anmeldungen.json in ~/.trinity (since 2026-11-24 the person's keys, once per machine). Everything else
stays readable. The hook “secret-files-not-in-the-shell” blocks the same names in shell commands.
