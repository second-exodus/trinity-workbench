---
name: server-setup
description: Sets up the trinity-internal server step by step (address and certificate, database, sign-in, mail, calls, backup, Repo lesen) and checks every step; in a project workbench through the trinity MCP tool trinity_server (admins). Triggered by "set up the server", "setup", "server-setup".
category: workflow
---

# Skill: server-setup

## Goal
A running trinity-internal server that the projects can reach, with sign-in, mail and backup.

## Steps
0. **Read first:** the state of every step (`trinity_server` do steps in a project workbench, `server_status` in the Install-Bench) and these rules (`trinity_server` do guide). In the workbench the person sees the same steps under trinity-internal › Einstellungen › Server einrichten.
1. **Server runs:** server_status. If it does not answer: start it with “Install-Bench starten” or `docker compose up -d`, then check again.
2. **Address and certificate:** address, port, subpath; certificate through a proxy, own files (`daten/tls/`), or http only for trying things out. Check: does the address resolve, does the certificate match, can another computer reach the port? If a firewall rule is missing: show the command, do not run it.
3. **Database:** the bundled PostgreSQL (default) or the company's address (`db.url`, password in `.env`).
4. **Sign-in:** the ways an admin ticks under Plattform einrichten › Anmeldung (company account, e-mail, invitation code); the company account's client secret in `.env`.
5. **Mail:** host, port, security, user, sender. In the workbench: `trinity_server` do prefill step mail — the fields of the open slide turn green, the person checks and saves; then do mail_test. In a terminal: show before/after, set with do settings after the person's yes. The password: the person types it into the slide's field (it goes into the server's vault) or into `.env` as `PLATTFORM_MAIL_PASSWORT` — never through you.
6. **Calls across networks:** a TURN server (`PLATTFORM_TURN_URLS`, secret in `.env`); without it, people behind different routers do not reach each other.
7. **Backup:** the time, how many to keep, and a second place on another disk. `trinity_server` do backup_check says where it goes and whether it is on the same disk as the data; prefill step backup puts a folder into the slide, the person saves. On a Docker server the disk has to be mounted first (show the line for the compose file).
8. **Repo lesen:** a read-only key of the Git host lets the Internal read the projects. The person types it into the slide's field.
9. **Errors:** `trinity_server` do errors; name the cause from the log, not from a guess.

After every step, ✓ or – with one sentence on what is missing. At the end, a summary with the open points.
