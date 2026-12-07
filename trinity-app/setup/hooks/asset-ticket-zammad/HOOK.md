---
name: "Artifact to the Zammad ticket"
description: "Adds a placed artifact as an internal note with an attachment to the Zammad ticket it belongs to. The project then holds the link to the ticket."
sources: ["trinity"]
when: "asset-placed"
if: []
do: [{"type":"script","value":"ticket-zammad.js"}]
onError: "tell"
scope: "referenced"
for: "team"
---

For containers or types whose artifacts belong to a support ticket (screenshots from customers, error screenshots). Pick the hook at the container under “Afterwards” or at the type under “Upload with”.

Which ticket: the `ticket:` field of the task the artifact belongs to (the ticket number, `#4411` or the link …/#ticket/zoom/123). Otherwise a number or a ticket link in the title or the description. Without a ticket the hook does nothing.

Needs in .env: TRINITY_ZAMMAD_URL (the address of your Zammad, e.g. https://support.firma.de) and TRINITY_ZAMMAD_TOKEN (an access token with ticket.agent).

The script finds the ticket by its number, adds an internal note with the title, the description and the file as an attachment, and returns the ticket's link. Trinity enters the link in the artifact's row in ASSETS.md. The file stays where it is. Tested against a mock server, not yet against a real Zammad.
