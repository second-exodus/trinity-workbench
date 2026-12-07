---
name: "Protect Trinity's program"
description: "The AI does not change files in .trinity/trinity-app/, Trinity's program. An update replaces them."
sources: ["claude","copilot","cursor"]
when: "before-write"
if: [{"var":"file","op":"matches","value":"(^|[/\\\\])\\.trinity[/\\\\]trinity-app[/\\\\]"}]
do: [{"type":"block","value":"{file} belongs to Trinity's program (.trinity/trinity-app/), which an update replaces. Change a skill, agent, hook or other puzzle that comes with Trinity through Trinity (trinity_save, or Brain in the workbench): it keeps your own copy in trinity-brain/, and that copy wins over the shipped one."}]
onError: "block"
scope: "always"
for: "team"
---

Before the AI writes a file, the hook checks its path. Files below .trinity/trinity-app/ belong to Trinity's program
(engine, ui, setup with the agents, hooks and templates Trinity brings). An update replaces this folder, so a change
there is lost, or it makes the update fail. The hook blocks the attempt and tells the AI the right way: change the
puzzle through Trinity (trinity_save or Brain), which writes an own copy into trinity-brain/. The own copy wins over
the shipped one and survives every update. Trinity's own development repo keeps its program in trinity-app/ without
the dot and is not affected.
