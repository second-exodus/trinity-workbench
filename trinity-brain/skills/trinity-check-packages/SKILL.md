---
name: trinity-check-packages
description: Check an exact package version for known vulnerabilities before adding or upgrading a dependency with npm/pnpm/yarn, pip/uv/poetry, cargo, go, nuget, or maven/gradle. Triggered before npm install, pip install, dotnet add package, or edits adding/upgrading dependencies in package.json, requirements.txt, pyproject.toml, *.csproj, go.mod, Cargo.toml; also by "add package", "check this dependency", "check package", "add dependency", "upgrade package", "is this package safe", or "/trinity-check-packages".
category: analysis
---

# Skill: trinity-check-packages

## Goal
Check the proposed package and exact version before changing a manifest or installing it, and
record the evidence and decision in the task, or in the reply when there is no task.

## Steps

### 1. Identify the candidate
First consider whether an existing package meets the need: the safest new package is none.
Record the ecosystem, registry name, exact version, and purpose in one line per candidate.
Read the project manifest and lockfile; resolve tags or ranges using registry metadata, never
check a moving label such as `latest` as though it were an exact version. Clarify an unclear candidate.
From registry metadata and the source repository, note one line each on license, maintenance
(last release date), and possible look-alike names (typosquatting); state unknowns honestly.

### 2. Query known vulnerabilities
Use the first available safe route. Run temporary-file commands in a fresh system temporary
directory outside the project, with no parent workspace or project configuration.
Never install the candidate in the project, change its lockfile, or execute package installation,
build, or lifecycle scripts. Do not install extra audit tools for this check.

- **npm (including pnpm/yarn projects):** read `npm view <pkg>@<ver> --ignore-scripts --json`.
  Write a minimal private `package.json` with only this exact direct dependency in the temporary
  directory. Run `npm install --package-lock-only --ignore-scripts --no-audit`, then
  `npm audit --ignore-scripts --json`. This checks the isolated resolved tree, not compatibility
  with the project's tree. Never run `npm audit fix`.
- **Python (including uv/poetry):** if pip-audit is already available, write only `package==version`
  into a temporary requirements file, then run
  `pip-audit --no-deps --disable-pip -r <temporary-requirements> -f json`.
  This checks only the candidate, without pip resolution or builds. Never resolve source
  distributions or run build backends as a fallback.
- **Other ecosystems, including .NET:** use an already available audit tool only if it checks the
  exact candidate without executing package code or changing the project; otherwise use OSV.
  For .NET without such a safe route, query OSV with ecosystem `NuGet`.

If a route fails or cannot check the candidate, try the OSV fallback before declaring it unchecked.
**OSV fallback:** HTTPS POST to `https://api.osv.dev/v1/query` with JSON such as
`{"package":{"name":"<registry-name>","ecosystem":"<ecosystem>"},"version":"<exact-version>"}`.
Ecosystem identifiers: `npm`, `PyPI`, `crates.io`, `Go`, `NuGet`, `Maven`; use `groupId:artifactId`
for Maven/Gradle, the module path for Go. This checks only that package/version. Query exact
transitive versions too when safely available from metadata or an isolated lockfile; disclose gaps.
Read structured results even after nonzero exit: vulnerabilities and tool failures are different.

### 3. Read the findings
For each advisory retain its ID/link, affected package, severity/CVSS (or "unknown"), fixed versions,
whether direct or transitive, and whether the vulnerable part is plausibly used here (one sentence;
say when unsure). Deduplicate aliases. Plausible non-use does not erase a finding.
Verify an exact fixed alternative with the same check before recommending it: a listed fix alone
does not establish that the alternative has no other known vulnerabilities.

### 4. Decide
- **No findings after a successful check:** report "no known vulnerabilities found in the checked
  scope" and continue as planned. This is not a guarantee of safety.
- **Findings:** stop before adding/upgrading. Show findings and options: a verified fixed version,
  another package, no package, or acceptance with a reason. The person chooses; accepting requires
  their own reason. Record it without inventing a justification on their behalf.
- **No source succeeds** (offline, missing tools, unsupported candidate, invalid response): report
  **"not checked"** and why; never claim "safe". The person decides whether to proceed.
  For partial checks disclose the unchecked scope; do not silently treat a gap as a pass.

### 5. Record and clean up
Append this short block to the current task's task.md/spec.md under `trinity-memory/project/tasks/`,
or to the task the person named. If there is no task, include the same block in the reply.

```text
Package check <date>: <ecosystem> <name>@<version> — no known findings | <n> findings (<ids>) | not checked — <decision and reason>
Tool: <tool and version or API/source>, <temporary-folder or API check>, coverage: <direct/transitive and gaps>
```

Include the findings, verified alternative (or unknown), license, maintenance, and name check
alongside the block. Remove only temporary files created by this check.
This skill is instructions, not enforcement: reading it does not prove the check happened.
