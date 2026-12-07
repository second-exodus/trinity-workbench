---
name: "Artifact to SharePoint"
description: "Uploads a placed artifact to a SharePoint library. The project keeps the link."
sources: ["trinity"]
when: "asset-placed"
if: []
do: [{"type":"script","value":"upload-sharepoint.js"}]
onError: "tell"
scope: "referenced"
for: "team"
---

For containers whose files should not go into git (customer data, large files). Pick the hook at the container under “Afterwards”.

Needs in .env: TRINITY_SHAREPOINT_DRIVE (the drive ID of the library) and TRINITY_SHAREPOINT_TOKEN (an access token for Microsoft Graph with Files.ReadWrite). Optional: TRINITY_SHAREPOINT_FOLDER, the folder in the library (default: Trinity-Assets). Inside that folder, each artifact goes into a folder named after its container.

The script returns the file's address. Trinity enters it in ASSETS.md, points references in docs and tasks to the link, and keeps the local copy as long as set in Settings › Artifacts (or at the container). This is a template, not yet tested against a real library.
