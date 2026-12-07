---
name: "Keep .env out of the shell"
description: "Blocks shell commands with .env or .env.* as a path. The templates .env.example, .env.template, .env.sample and .env.dist stay allowed."
sources: ["claude","copilot","cursor"]
when: "before-shell"
if: [{"var":"command","op":"matches","value":"(?:^|[\\s\"'=<>|;&(])(?:[^\\s\"'<>|;&()]*[/\\\\])?\\.en(?:v(?:\\.(?!(?:example|template|sample|dist)(?=$|[\\s\"'<>|;&()]))[^\\s\"'<>|;&()/\\\\]+|[*?\\[][^\\s\"'<>|;&()/\\\\]*)?|\\?[^\\s\"'<>|;&()/\\\\]*)(?=$|[\\s\"'<>|;&()])"}]
do: [{"type":"block","value":"Blocked: .env path in the shell command ({command})."}]
onError: "block"
scope: "always"
for: "team"
---

Before the AI runs a shell command, the hook blocks .env and .env.* paths named in it, also in quotes and with a folder in front. It also blocks .env followed by a glob character (*, ? or [) and .en?, which can match .env. This holds for any command, such as cat, type, Get-Content, less, cp and source. .env.example, .env.template, .env.sample, .env.dist, .envrc and dotenv stay allowed. The hook does not evaluate paths built at run time or file access inside programs the command starts.
