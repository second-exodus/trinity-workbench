---
name: Relative paths
description: Never write local absolute paths into the project; use paths relative to it.
applies: []
---

## Must

- Paths in code, tests, configs, docs and commits are relative to the project (or to the file that uses them).
- Never write a path of this machine: no drive letters, home folders or user names (C:\Users\…, /home/…, /Users/…).
- What differs per machine (a browser, a download folder, a tool) comes from configuration or an environment variable, not from the code.
- When a tool shows an absolute path, turn it into a relative one before it goes into a file.
