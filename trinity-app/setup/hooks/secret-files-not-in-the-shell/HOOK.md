---
name: "Keep files with secrets out of the shell"
description: "Blocks shell commands with runner.env, runner.json, personal.json or anmeldungen.json as a path."
sources: ["claude","copilot","cursor"]
when: "before-shell"
if: [{"var":"command","op":"matches","value":"(?:^|[\\s\"'=<>|;&(])(?:[^\\s\"'<>|;&()]*[/\\\\])?(?:runner\\.env|runner\\.json|personal\\.json|anmeldungen\\.json)(?=$|[\\s\"'<>|;&()])"}]
do: [{"type":"block","value":"Blocked: a file with secrets in the shell command ({command})."}]
onError: "block"
scope: "always"
for: "team"
---

Before the AI runs a shell command, the hook blocks commands that name runner.env, runner.json or personal.json as a
path, also in quotes and with a folder in front, whatever the command (cat, type, Get-Content, cp …). The hook does not
evaluate paths built at run time or file access inside programs the command starts. The hook “secret-files-not-read”
covers the file-reading tools.
