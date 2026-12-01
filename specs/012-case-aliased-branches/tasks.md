# Tasks: Refuse case-aliased branches

**Input**: Design documents from `specs/012-case-aliased-branches/`

**Tests**: Required. The repository is tests-first (constitution, AGENTS.md): each witness is written and observed failing before production code.

## Phase 1: Setup

- [X] T001 Land the amendment paragraph from `contracts/case-aliased-branches.md` after the creation matrix in `specs/003-git-native-grove/contracts/cli-surface-v3.md`
- [X] T002 Add the `V3CAB-01` and `V3CAB-02` rows after `V3DWN-07` in `specs/003-git-native-grove/contracts/acceptance-scenarios-v3.md`
- [X] T003 [P] Add the `012-case-aliased-branches` row to the landing table in `specs/README.md`

## Phase 2: Foundational

- [X] T004 Create `src/git/branch-alias.ts` exporting a pure `findCaseAlias(branch, existingNames)` (research R3) and an async `assertNoCaseAliasedBranch(git, commonGitDir, branch, { remote, worktreeBranches, repositoryId })` that probes the ref store (R2), lists names (R4), and throws `refused-conflict` per `data-model.md`

## Phase 3: User Story 1 - Case-variant branch refused before mutation (P1)

**Independent test**: `tests/cli/case-aliased-branches-v3.test.ts` on a case-insensitive volume.

- [X] T005 [US1] Write `V3CAB-01:` tests in `tests/cli/case-aliased-branches-v3.test.ts` covering `new --branch` (full name, checked out), `new --branch` (leading directory), `new` derived `Main`, `tree add --branch`, `trunk add`, and a preferred-remote variant; assert exit 4, both spellings named, and unchanged worktrees, refs, and operation records. Observe them failing.
- [X] T006 [US1] Call the preflight after `check-ref-format` and again under the lock in `src/commands/grove.ts` (`new`)
- [X] T007 [US1] Same in `src/commands/tree.ts` (`tree add`)
- [X] T008 [US1] Same in `src/commands/trunk.ts` (`trunk add`)

## Phase 4: User Story 2 - Exact names and non-folding stores unchanged (P1)

- [X] T009 [P] [US2] Write `V3CAB-02:` module tests in `tests/module/branch-alias.test.ts` for `findCaseAlias` (identical, unrelated, full-name, leading-directory, NFC/NFD) and a CLI `V3CAB-02:` test adopting the exact spelling in `tests/cli/case-aliased-branches-v3.test.ts`

## Phase 5: Polish

- [X] T010 Add a CHANGELOG `Unreleased` entry in `CHANGELOG.md`
- [X] T011 Run `npm run typecheck && npm test && npm run scan && npm run traceability`; run `V3CAB-02` behaviour once on a mounted case-sensitive APFS image

## Dependencies

T001–T003 → T004 → T005 → T006–T008; T009 after T004; T010–T011 last.

## Parallel examples

T003 alongside T001–T002; T009 alongside T005.

## Implementation strategy

US1 is the MVP and the defect fix; US2 guards against over-refusal and ships with it.
