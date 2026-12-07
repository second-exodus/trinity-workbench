# Conventions Templates

The convention files are sorted by test type. During setup, `trinity-install` copies only the
folders that fit the test types switched on for the project
(`trinity-memory/project/config.json → testTypes`).

## Folders

| Folder | Copied when | Files |
|--------|-------------|-------|
| `core/` | always — independent of the test type | `test-quality-rules.md` |
| `ui/` | `testTypes` contains `"ui"` | `auth-patterns.md` — browser login: storageState, TOTP, several roles<br>`selector-patterns.md` — order of Playwright selectors<br>`_spec-template.md` — spec template for a UI module |
| `api/` | `testTypes` contains `"api"` | `auth-patterns.md` — token from global-setup plus fixture<br>`api-test-patterns.md` — file names, imports, mode tags, IDs, validation<br>`_spec-template-api.md` — spec template for an API module, with endpoint table |

## What trinity-install does with them

- `core/*` always goes to `trinity-brain/conventions/`.
- Then, for every test type that is active, `<type>/*` goes to the same place.
- `ui/` and `api/` never contain the same file, so nothing overwrites anything.

## Old flat files

The `*.md` files lying directly in `conventions/` are the **deprecated** flat layout and stay only
as a reference. New conventions belong in the folders above, which are the ones that count.
