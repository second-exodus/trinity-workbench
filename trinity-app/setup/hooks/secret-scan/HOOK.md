---
name: "Secret scan"
description: "Block secrets in the active Git index."
sources: ["git"]
when: "pre-commit"
if: []
do: [{"type":"builtin","value":"secret-scan"}]
onError: "block"
scope: "always"
for: "team"
---

Block secrets in the active Git index.

Checks only lines added by the staged diff, inheriting GIT_INDEX_FILE. Changed blobs are read in one git cat-file --batch call. It never stages or formats files.
Findings report only file, line and category. Add `secret-scan: allow` to the same line for an intentional test value.
The indexed `.secret-scan-ignore` accepts one glob per line (`*`, `**`, `?`); blank lines and # comments are ignored.
Binary blobs and blobs larger than 2 MiB are skipped. New or changed `.env` and `.env.*` files are blocked except the templates `.env.example`, `.env.template`, `.env.sample` and `.env.dist` (these files are not scanned). Secret assignments require a non-placeholder quoted literal of at least 12 characters without whitespace, paths, credential-free URLs or values consisting only of uppercase letters, digits and underscores (environment variable names). In env-like files, unquoted values of at least 8 characters are checked too.
