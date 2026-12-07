---
name: "Do not read .env"
description: "The AI may not read .env and .env.*, except the templates .env.example, .env.template, .env.sample and .env.dist."
sources: ["claude","copilot","cursor"]
when: "before-read"
if: [{"var":"file","op":"matches","value":"(^|[/\\\\])\\.env(?:\\.(?!(?:example|template|sample|dist)$)[^/\\\\]+)?$"}]
do: [{"type":"block","value":"{file} must not be read automatically."}]
onError: "block"
scope: "always"
for: "team"
---

Before the AI reads a file, the hook checks the file name. It blocks .env and .env.*. The templates .env.example, .env.template, .env.sample and .env.dist stay readable. This covers the file-reading tools of the sources, not file access through shell commands.
