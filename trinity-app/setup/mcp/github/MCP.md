---
name: "GitHub"
description: "Read issues, pull requests and code on GitHub."
kind: "http"
url: "https://api.githubcopilot.com/mcp/"
headers: {"Authorization":"Bearer ${GITHUB_TOKEN}"}
env: {"GITHUB_TOKEN":"GitHub personal access token, ideally read-only"}
for: "team"
---

Use this server for issues and pull requests on GitHub.
