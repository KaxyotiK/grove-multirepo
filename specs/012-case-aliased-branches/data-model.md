# Data Model: Refuse case-aliased branches

No stored data changes.

## CaseAlias (in memory)

| Field | Meaning |
|---|---|
| `requested` | The branch the command was asked to create or adopt. |
| `existing` | The existing name whose spelling differs (local branch, attached worktree branch, or `<remote>/<branch>`). |
| `requestedPrefix` / `existingPrefix` | The first conflicting component path in each spelling (equal to the full names for a full-name alias). |

## Error mapping

`refused-conflict` (exit 4). `what` names both spellings; `why` says the repository's ref store treats names differing only in case as one; `remedy` names the existing spelling (a leading-directory alias respells the requested name with the existing directory) in the command's syntax (`--branch <repo>=<name>` for `new`, `--branch <name>` for `tree add`, `grove trunk add <repo> <name>`), or a name that differs by more than letter case. `detail` carries `repositoryId`, `branch`, and `existing`.
