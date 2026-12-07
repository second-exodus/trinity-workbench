---
name: "Artifact to the Azure DevOps ticket"
description: "Attaches a placed artifact to the work item it belongs to. The project then holds the link to the ticket."
sources: ["trinity"]
when: "asset-placed"
if: []
do: [{"type":"script","value":"ticket-azure.js"}]
onError: "tell"
scope: "referenced"
for: "team"
---

For containers or types whose artifacts belong to a ticket (error screenshots, recordings). Pick the hook at the container under “Afterwards” or at the type under “Upload with”.

Which ticket: the `ticket:` field of the task the artifact belongs to (a number, `AB#4411` or the link). Otherwise a number or a ticket link in the title or the description. Without a ticket the hook does nothing.

Needs in .env: TRINITY_AZDO_ORG (the organization), TRINITY_AZDO_PROJECT (the project) and TRINITY_AZDO_TOKEN (a personal access token with Work Items: Read & write). Optional: TRINITY_AZDO_URL for your own server (default: https://dev.azure.com).

The script uploads the file as an attachment, adds it to the work item and returns the ticket's link. Trinity enters the link in the artifact's row in ASSETS.md. The file stays where it is. Tested against a mock server, not yet against a real organization.
