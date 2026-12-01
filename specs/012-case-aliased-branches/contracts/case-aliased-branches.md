# Contract traceability: Refuse case-aliased branches

This is a non-normative index. The owning contracts govern if it disagrees.

| Topic | Authority |
|---|---|
| Creation matrix and preflight | `specs/003-git-native-grove/contracts/cli-surface-v3.md` |
| New witnesses | `V3CAB-01`, `V3CAB-02` in `specs/003-git-native-grove/contracts/acceptance-scenarios-v3.md` |

## Amendment text (to land in `cli-surface-v3.md` after the creation matrix)

> When a repository's ref store folds names together (the files backend on a case-insensitive volume), Git stores branch names that differ only in letter case or Unicode normalization in one file, and names whose leading directories differ that way in one directory. Before the creation matrix applies, and again under the operation lock, `new`, `tree add`, and `trunk add` refuse with exit 4 `refused-conflict` a requested branch, explicit or derived, that equals an existing local branch, a branch attached to a worktree of that repository, or a branch of the preferred remote under that folding, at the full name or at any leading directory, but is spelled differently. Creations of branches that could alias one another take one shared target lock, so concurrent requests serialize and the recheck sees the other's ref. Adopting a local branch spelled exactly as requested is not refused because the preferred remote spells it differently. The error names both spellings; the remedy names the existing spelling (for a leading-directory alias, the requested name respelled with the existing directory) in the command's own syntax, or a name that differs by more than case. The reftable backend and case-sensitive volumes are unaffected. Existing case-variant refs created natively are not diagnosed or rewritten (`V3CAB-01`, `V3CAB-02`).

## Scenario rows

| ID | Required observation | Executable witness |
|---|---|---|
| V3CAB-01 | On a case-insensitive volume, `new --branch`, `tree add --branch`, and `trunk add` requesting a case variant of an existing or checked-out local branch, of a leading directory of one, or of a preferred-remote branch, and `new` deriving a case variant of `main`, exit 4 `refused-conflict` naming both spellings, with no new worktree, ref, or operation record. | Case-alias CLI integration |
| V3CAB-02 | Requesting the exact existing spelling still adopts it; the comparison reports no alias for byte-identical names, unrelated names, or when the ref store does not fold names. | Branch-alias module test and case-alias CLI integration |
