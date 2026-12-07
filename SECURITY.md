# Security

## What Trinity does on your computer

- It starts a local web server for the workbench. The server only listens on `127.0.0.1`.
- It writes into your project: `trinity-brain/`, `trinity-memory/`, instruction files for your AI
  tools (such as `CLAUDE.md`), hooks in `.claude/settings.json` and a `.mcp.json` entry.
- Hooks run when your AI tool triggers them. The Trinity MCP server lets the AI read and change what
  the workbench can read and change.
- AI tools you start through Trinity can change files and run commands. Check what they do and keep
  your project in version control.
- Keys you enter are stored in `.env` in your project.

## What leaves your computer

Trinity sends no usage statistics to Second-Exodus. Data only goes to services you connect or open
yourself: your AI providers, your git remote, a Trinity Internal server, and third-party content you
add to a page or chat, such as a video or a 3D card.

## Reporting a vulnerability

Please do not open a public issue. Use the contact in the legal notice on trinity-universe.com and
describe what you found and how to reproduce it.
