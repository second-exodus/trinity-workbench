---
name: "Azure DevOps"
description: "Read work items, pull requests and pipelines."
kind: "program"
command: "npx -y @azure-devops/mcp ${AZURE_DEVOPS_ORG}"
env: {"AZURE_DEVOPS_ORG":"Name of the organization in Azure DevOps (e.g. my-org)"}
for: "team"
---

Use this server for work items, pull requests or pipelines. Do not change anything in Azure DevOps without asking first.

Sign-in: through the browser (Microsoft account) or a token, depending on the server version. The server's docs say which.
