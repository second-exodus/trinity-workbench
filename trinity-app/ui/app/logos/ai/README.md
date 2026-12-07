# AI provider logos (agent model display)

One SVG per provider, shown wherever an agent appears (Brain › Agents, workflows, Live). The marks
use `fill="currentColor"`, so they take the text color of the theme. `index.json` lists each
provider: `id` (the `provider` of a connection in Einstellungen › KI), `title`, `file`, `models`
(a pattern for model names that belong to it when no connection names the model) and `sources`
(the sessions it runs: `claude` = Claude Code, `copilot` = Copilot).

Replace a file to change a logo; a connection can bring its own with `"logo": "<file>.svg"` (a file
in this folder). Anthropic, OpenAI, Copilot and Ollama are the marks from Simple Icons 13.21.0
(CC0); the marks belong to their owners. `company.svg` is Trinity's own.
