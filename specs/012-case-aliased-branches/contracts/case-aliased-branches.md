# Contract traceability: Refuse case-aliased branches

This is a non-normative index. The owning contracts govern if it disagrees.

| Topic | Authority |
|---|---|
| Creation matrix and preflight | `specs/003-git-native-grove/contracts/cli-surface-v3.md` |
| New witnesses | `V3CAB-01`, `V3CAB-02` in `specs/003-git-native-grove/contracts/acceptance-scenarios-v3.md` |

## Amendment text (to land in `cli-surface-v3.md` after the creation matrix)

> When a repository's ref store folds names together (the files backend on a case-insensitive volume), Git stores branch names that differ only in letter case or Unicode normalization in one file, and names whose leading directories differ that way in one directory. Before the creation matrix applies, and again under the operation lock, `new`, `tree add`, and `trunk add` refuse with exit 4 `refused-conflict` a requested branch, explicit or derived, that equals an existing local branch, a branch attached to a worktree of that repository, or a branch of the preferred remote under that folding, at the full name or at any leading directory, but is spelled differently. Creations of branches that could alias one another take one shared lock while they run, so concurrent requests serialize and the recheck sees the other's ref; that lock is not recorded in the operation's target locks, so a pending operation does not block an unrelated branch that only shares its first directory (`V3CAB-03`). Adopting a local branch spelled exactly as requested is not refused because the preferred remote spells it differently. The error names both spellings; the remedy names the existing spelling (for a leading-directory alias, the requested name respelled with the existing directory) in the command's own syntax, or a name that differs by more than case. The reftable backend and case-sensitive volumes are unaffected. Existing case-variant refs created natively are not diagnosed or rewritten Which spellings fold together is decided by a volume with the ref store's folding, not by a string mapping: Grove creates the requested name in a temporary probe directory, on the ref store's device when the workspace is, and treats an existing name as an alias when it resolves to that entry. So `ß` and `ẞ` alias while `ı` and `i` do not, and unborn worktree branches and packed refs are compared like loose ones; `origin/HEAD` and directories without refs are not branches. A multi-repository `new` repeats the check for each target immediately before that target's worktree is created; a target refused there ends the run as `partial` with `stale-plan`. `reconcile` never resumes an interrupted creation onto a case variant of its planned branch, including records written before this rule; it records `stale-plan` instead, and it does not configure an upstream for a worktree whose branch was since renamed, even by case only. A Git failure while rechecking a later target of `new` ends the run as `partial` with `git-failed` for that target and still reports every target and the operation (`V3CAB-01`–`V3CAB-09`).

## Scenario rows

| ID | Required observation | Executable witness |
|---|---|---|
| V3CAB-01 | On a case-insensitive volume, `new --branch`, `tree add --branch`, and `trunk add` requesting a case variant of an existing or checked-out local branch, of a leading directory of one, or of a preferred-remote branch, and `new` deriving a case variant of `main`, exit 4 `refused-conflict` naming both spellings, with no new worktree, ref, or operation record. | Case-alias CLI integration |
| V3CAB-02 | Requesting the exact existing spelling still adopts it; the comparison reports no alias for byte-identical names, unrelated names, or when the ref store does not fold names. | Branch-alias module test and case-alias CLI integration |
