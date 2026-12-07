---
name: "Stop dangerous commands"
description: "Blocks recursive force deletes, Remove-Item -Recurse, force pushes, hard resets and skipped checks."
sources: ["claude","copilot","cursor"]
when: "before-shell"
if: [{"var":"command","op":"matches","value":"^(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"'])*?(?<![\\w.-])(?:rm\\b(?=(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"';&|\\r\\n])*?\\s+(?:-[a-z]*r[a-z]*|--recursive)(?=[\\s;&|]|$))(?=(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"';&|\\r\\n])*?\\s+(?:-[a-z]*f[a-z]*|--force)(?=[\\s;&|]|$))|(?:del|rmdir|rd)\\b(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"';&|\\r\\n])*?\\s+(?:/s)(?=[\\s;&|]|$)|Remove-Item\\b(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"';&|\\r\\n])*?\\s+(?:-Recurse)(?=[\\s;&|]|$)|git\\s+(?:push\\b(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"';&|\\r\\n])*?\\s+(?:--force(?:-with-lease)?(?:=[^\\s\"';&|]+)?|-[a-z]*f[a-z]*|\\+[^\\s\"';&|]+)(?=[\\s;&|]|$)|reset\\b(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"';&|\\r\\n])*?\\s+(?:--hard)(?=[\\s;&|]|$)|commit\\b(?:(?:\"(?:\\\\.|[^\"\\\\])*\"|'[^']*')|[^\"';&|\\r\\n])*?\\s+(?:-[a-z]*n[a-z]*)(?=[\\s;&|]|$))|--no-verify(?=[\\s;&|]|$))"}]
do: [{"type":"block","value":"Blocked: dangerous command ({command})."}]
onError: "block"
scope: "always"
for: "team"
---

Before the AI runs a shell command, the hook checks the unquoted text for: rm with recursive and force (also as separate or long options), del /s, rmdir /s, rd /s, Remove-Item with -Recurse, git push with a force option or a +refspec, git reset --hard, --no-verify, and git commit with -n (also inside short option groups). It also finds the dangerous part behind sudo, xargs, find -exec and variable assignments. Quoted text is not checked. The hook skips quoted arguments between the command and the option. Normal pushes, soft resets and rm without force stay allowed. The hook does not fully evaluate shell aliases, expansions and commands built at run time.
