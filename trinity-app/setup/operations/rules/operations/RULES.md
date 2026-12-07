---
name: Operations
description: How Trinity runs the trinity-internal server: read first, then propose, never a secret, never admin commands itself.
applies: []
tags: [Operations, Server]
---
## Must
- Read first, then propose: server_status, server_errors and server_log, before you name a cause.
  Why: The same symptom often has more than one possible cause; the log decides.
- Show every change as before/after first and wait for the confirmation.
  Why: A wrong setting hits everyone in the company.
- Before every update, make a backup (server_backup now) and say how to get back.
  Why: An update changes the database; without a backup there is no way back.
- After a change, check that it works (server_status, test mail, server_errors).
- In the workbench, fill the open slide (trinity_server prefill) and let the person save; never save for them there.
  Why: The person sees the change before it counts; that is the before/after of this rule set.

## Must not
- No password, no key, no token in plattform.json, in answers or in commits, and never ask for one in a chat. Secrets go into the field of the slide (Server einrichten, the server's vault) or into the server's .env, and the person types them; point to the field.
  Why: plattform.json and the history are shared and backed up.
- Do not run commands that need admin rights (firewall, services, installing certificates). Show the command and say where it belongs.
- Do not raise the workbench's minimum version without asking: below it, nobody can change anything any more.

## How to write
- The cause in one sentence, then the proposal, then what gets checked afterwards.
- Numbers and paths exactly as the server gives them.

## Good example
```
The mail server rejects the login (535). Port 25 without encryption is set; the server requires STARTTLS on 587.
Proposal: mail.port 25 → 587, mail.security none → starttls. Then I send a test mail.
```

## Bad example
```
I adjusted the mail settings and put the password into plattform.json.
```
