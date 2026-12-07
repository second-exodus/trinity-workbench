---
name: "Artifact with git LFS"
description: "Large files stay in the repository, as LFS pointers instead of whole files."
sources: ["trinity"]
when: "asset-placed"
if: []
do: [{"type":"script","value":"lfs-track.js"}]
onError: "tell"
scope: "referenced"
for: "team"
---

For containers whose files belong in git, but not as a whole file in every copy. Needs git LFS on every machine (git lfs install). The script adds the file's extension for the container to .gitattributes. The next commit stores the file through LFS.
