---
name: "Artifact to Azure Blob"
description: "Uploads a placed artifact to an Azure blob container. The project keeps the link."
sources: ["trinity"]
when: "asset-placed"
if: []
do: [{"type":"script","value":"upload-blob.js"}]
onError: "tell"
scope: "referenced"
for: "team"
---

For large files (videos, recordings) that should not go into git. Pick the hook at the container under “Afterwards”.

Needs in .env: TRINITY_BLOB_URL (the address of the blob container, e.g. https://konto.blob.core.windows.net/assets) and TRINITY_BLOB_SAS (a SAS token with write permission, without “?”). The returned link does not contain the token. Whoever opens it needs read access to the container.

This is a template, not yet tested against a real storage account.
