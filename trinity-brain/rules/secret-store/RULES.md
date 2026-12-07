---
name: Secret store
description: Keep access keys out of the repository, in the project's secret store.
applies: []
---

## Must

- Access keys live in the project's secret store; only placeholders or references go into the repository.
- Never put secret values in prompts, logs or commits.
