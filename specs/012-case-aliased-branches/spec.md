# Feature Specification: Refuse case-aliased branches

**Feature Branch**: `fix-case-aliased-branches`

**Feature Directory**: `012-case-aliased-branches`

**Created**: 2026-12-01

**Status**: Implemented

**Input**: User description: "On macOS, initializing a workspace with Grove runs into problems when branch names differ only by case, e.g. ABC vs abc. Refuse case-only collisions up front with a clear error on case-insensitive filesystems, or another fix the specs support."

**Authority**: `specs/003-git-native-grove/contracts/` `cli-surface-v3.md` (creation matrix and preflight rules) and `acceptance-scenarios-v3.md`; constitution principles II ("MUST NOT ... infer ambiguous intent") and IV (revalidate before mutation).

## Why this feature exists

On macOS's default case-insensitive APFS volume, Git's files ref backend stores each local branch as a file under `refs/heads/`. Names that differ only in letter case, such as `ABC` and `abc`, resolve to one file, and `XY/one` and `xy/two` share the directory `XY`. Git compares branch names byte for byte when it refuses to check out one branch in two worktrees, so it does not notice the alias, and Grove's existence and occupancy checks inherited the same blind spot.

Reproduced on this Mac with Grove 0.1.1 from this checkout, in a scratch workspace with one registered repository `app`:

| Command | Prior state | Result |
|---|---|---|
| `grove new F5 --repo app --branch app=abc` | `ABC` checked out in `ABC@app` | Exit 0. A second worktree on `abc` reads and writes the same ref file as `ABC`; a commit in `F5@app` makes `ABC@app` show the new file as a staged deletion. |
| `grove tree add F3 app --name f3@app2 --branch Xy/one` | `XY/one` checked out in `F3@app` | Exit 0, same shared-ref hazard. |
| `grove new Feat2 --repo app --branch app=topic/x` | `topic/X` checked out in `Feat@app` | Exit 0, same shared-ref hazard. |
| `grove new F4 --repo app --branch app=xy/two --from app=main` | `XY/one` exists | Exit 0. The new ref file lands at `XY/two` while the worktree's HEAD names `xy/two`; after `git pack-refs --all` (which `git gc` runs automatically) the worktree's HEAD no longer resolves. |
| `grove new Feat2 --repo app --branch app=topic/x --from app=main` | `topic/X` exists | Refused with the misleading "--from is invalid for existing branch topic/x". |
| `grove new Main --repo app` | `main` exists | Refused with the misleading "Derived branch Main already exists". |

Grove, Tree, and repository names and trunk and Tree paths are already case-fold unique (`TREE-03`, `TREE-11`, `V3ALY-03`) and are not affected.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A case-variant branch is refused before anything changes (Priority: P1)

A user on a case-insensitive Mac who asks for a branch whose name differs only in case from a branch the repository already has is told so, before Grove creates a worktree, a ref, or an operation record.

**Why this priority**: The current behaviour silently puts two worktrees on one ref, so work done in one appears as reverse changes in the other, or leaves a worktree whose branch disappears after Git packs its refs.

**Independent Test**: In a workspace on a case-insensitive volume, create a Grove on `ABC`, then request `abc` through `new --branch`, `tree add --branch`, and `trunk add`; each exits 4 naming both spellings, and the worktree list, refs, and operation records are unchanged.

**Acceptance Scenarios**:

1. **Given** `ABC` is a local branch (checked out or not), **When** `new`, `tree add`, or `trunk add` requests `abc` explicitly, **Then** the command exits 4 `refused-conflict`, names `abc` and `ABC`, and creates no worktree, ref, or operation record.
2. **Given** `XY/one` exists, **When** a command requests `xy/two`, **Then** it refuses the same way because the leading directory `xy` is spelled `XY` in the repository.
3. **Given** `main` exists, **When** `new Main --repo app` derives the branch `Main`, **Then** it refuses with the case-alias error instead of "Derived branch Main already exists".
4. **Given** the preferred remote has `topic/X` and no local branch exists, **When** a command requests `topic/x`, **Then** it refuses the same way.

---

### User Story 2 - Exact names and case-sensitive stores keep working (Priority: P1)

A user who adopts the existing spelling, or who works on a case-sensitive volume, sees no change.

**Why this priority**: The refusal must cover only names the ref store actually folds together; refusing valid distinct names would reject a setup that works.

**Independent Test**: Adopt `ABC` with `--branch ABC` on a case-insensitive volume, and create `abc` beside `ABC` on a case-sensitive volume; both succeed as before.

**Acceptance Scenarios**:

1. **Given** `ABC` exists and is not checked out, **When** a command requests `ABC`, **Then** it adopts it as before.
2. **Given** a repository whose ref store distinguishes case (a case-sensitive volume or the reftable backend), **When** a command requests `abc` beside `ABC`, **Then** it behaves exactly as before this feature.

### Edge Cases

- A branch checked out in a worktree but unborn has no ref; its name still counts as existing.
- Folding covers letter case and Unicode normalization, the two ways APFS treats different spellings as one name.
- Existing case-variant refs created outside Grove are not diagnosed, rejected, or rewritten; only Grove's own creation or adoption refuses (constitution I).
- The check repeats under the operation lock immediately before mutation, so a variant created natively between planning and mutation also refuses.
- Linked repositories are covered too: their common directory may live on any volume, so the ref store is probed per repository.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: Before the first mutation, `new`, `tree add`, and `trunk add` MUST refuse with exit 4 `refused-conflict` when the requested branch (explicit or derived) and an existing name are different strings but fold to the same name at the full branch name or at any leading directory component, and the repository's ref store folds names.
- **FR-002**: Existing names are the repository's local branches, the branches attached to its worktrees, and the branches of its preferred remote.
- **FR-003**: A ref store folds names when it uses the files backend and its common Git directory is on a case-insensitive volume. The reftable backend and case-sensitive volumes never refuse under this rule.
- **FR-004**: The error MUST name the requested branch and the existing spelling, and the remedy MUST name the existing spelling in the command's own syntax (respelling only the directory for a leading-directory alias) or tell the user to choose a name that differs by more than letter case.
- **FR-005**: The check MUST repeat under the operation lock before mutation, and creations of branches that could alias one another MUST share a lock while they run so concurrent requests serialize; that lock MUST NOT be recorded in an operation's durable target locks, so a pending operation does not block an unrelated sibling branch (`V3CAB-03`, found by post-merge validation).
- **FR-009**: Which spellings alias MUST be decided by a volume with the ref store's folding, covering unborn worktree branches and packed refs, and MUST NOT treat `origin/HEAD` or ref-less directories as branches (`V3CAB-06`, `V3CAB-07`).
- **FR-011**: A Git failure while rechecking a later target MUST still yield the partial result (`V3CAB-08`), and `reconcile` MUST NOT configure an upstream after a case-only branch rename (`V3CAB-09`).
- **FR-010**: Multi-repository `new` MUST repeat the check for each target immediately before its mutation (`V3CAB-04`), and `reconcile` MUST NOT resume a creation onto a case variant (`V3CAB-05`).
- **FR-008**: Adopting a local branch spelled exactly as requested MUST NOT be refused because the preferred remote spells it differently.
- **FR-006**: Add a new acceptance scenario ID to the v3 acceptance scenarios with an executable witness that fails before the production change.
- **FR-007**: Amend only the v3 CLI contract; do not change the stable v2 citation authority.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **012-case-aliased-branches-SC-001**: Each reproduced case-variant request in the table above exits 4 with zero new worktrees, refs, or operation records on a case-insensitive volume.
- **012-case-aliased-branches-SC-002**: Exact-spelling adoption and case-sensitive stores produce the same results as before.
- **012-case-aliased-branches-SC-003**: The new witness, typecheck, all test layers, scan, and traceability pass.

## Assumptions

- A request that differs only in case is a typo or an ambiguous intent; adopting the existing spelling silently would infer intent (constitution II), so Grove refuses and names the existing spelling.
- JavaScript Unicode lowercasing after NFD normalization approximates APFS's case- and normalization-insensitive comparison closely enough for branch names; any name it folds together, APFS also folds together for ASCII and common Unicode letters.
