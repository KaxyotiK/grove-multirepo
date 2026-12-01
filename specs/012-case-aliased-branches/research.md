# Research: Refuse case-aliased branches

## R1. Refuse, do not adopt the existing spelling

- **Decision**: Refuse with exit 4 and name the existing spelling.
- **Rationale**: Constitution II forbids inferring ambiguous intent; `V3ALY-03` already refuses case-only aliases on case-insensitive volumes for `fix --move`. The creation matrix (`cli-surface-v3.md`) assumes branch occupancy is preflighted and that Git refuses a second worktree on one branch, which does not hold for case variants.
- **Alternatives considered**: Silently adopting the existing spelling (infers intent, changes the requested branch name); warning but continuing (leaves the shared-ref hazard).

## R2. When does a ref store fold names?

- **Decision**: `git rev-parse --show-ref-format` reports `reftable` → never folds. Otherwise (files, or an older Git without the option) probe the common Git directory: if `HEAD` and `head` resolve to the same device and inode, the volume folds names.
- **Rationale**: Loose refs live in the common directory; its volume decides. The same `HEAD`/`head` identity probe is already used by the test suite and mirrors `fix --move`'s filesystem-identity probe.
- **Alternatives considered**: Probing the workspace root (a linked repository's common directory can live elsewhere); assuming macOS is always case-insensitive (wrong for case-sensitive APFS volumes).

## R3. Comparison rule

- **Decision**: Split names on `/`. For each depth k up to the shorter length, compare the first k components joined with `/`. A conflict exists when the folded prefixes are equal and the raw prefixes differ. Fold = NFD normalization then Unicode lowercase.
- **Rationale**: Equal folded full names share one loose file. Equal folded leading directories share one directory, so the new file lands under the existing spelling and the worktree's HEAD stops resolving once refs are packed (reproduced with `git pack-refs --all`).
- **Alternatives considered**: Full-name comparison only (misses the `XY/one` vs `xy/two` breakage).

## R4. Which existing names

- **Decision**: `refs/heads/*`, the branches attached to the repository's worktrees (an unborn checked-out branch has no ref), and `refs/remotes/<preferred-remote>/*`.
- **Rationale**: Grove's remote-only lookup reads the same folded store, so a case variant of a remote branch would be misclassified as remote-only and its upstream would name a different remote branch.
