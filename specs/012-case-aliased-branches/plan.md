# Implementation Plan: Refuse case-aliased branches

**Branch**: `fix-case-aliased-branches` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/012-case-aliased-branches/spec.md`

## Summary

Add one shared preflight that `new`, `tree add`, and `trunk add` run after native branch-name validation and again under the operation lock. It asks whether the repository's ref store folds names (files backend on a case-insensitive volume), lists the repository's local branches, attached worktree branches, and preferred-remote branches, and refuses when the requested branch matches one of them under folding at the full name or a leading directory component while differing in bytes. Exact matches and non-folding stores fall through to the unchanged creation matrix.

## Technical Context

**Language/Version**: TypeScript 5.7, Node.js 24+

**Primary Dependencies**: Node.js standard library; native Git (`for-each-ref`, `rev-parse --show-ref-format`)

**Storage**: None; no schema or record change

**Testing**: Node test runner; module tests for the pure comparison and built-CLI integration tests for the three commands

**Target Platform**: macOS

**Project Type**: Single-package command-line application

**Performance Goals**: Two extra Git calls per selected repository at preflight and two at revalidation

**Constraints**: Never reject or rewrite existing Git state; no change on case-sensitive volumes or reftable; no v2 contract edits

**Scale/Scope**: One helper module, three call sites, one contract paragraph, two scenario IDs

## Constitution Check

_GATE: Passed before research and re-checked after design._

| Principle / gate | Design evidence | Result |
|---|---|---|
| I. Git owns live state | Reads refs and worktrees from Git; refuses only Grove's own creation or adoption, never existing state. | PASS |
| II. Grove owns convention | Refuses rather than inferring which spelling the user meant. | PASS |
| III. One command, workspace-local state | No new state. | PASS |
| IV. Forward, ref-safe operations | Runs before the operation record and again under the lock immediately before mutation. | PASS |
| V. Observe, diagnose, never guess | The ref store is probed per repository; the error names both spellings and the next action. | PASS |
| VI. No legacy creep | No dependency or legacy path. | PASS |
| Tests first | `V3CAB-01` is observed failing before production code changes. | PASS |
| Local verification | `npm run typecheck && npm test && npm run scan && npm run traceability`. | PASS |

## Phase 0: Research

[research.md](./research.md) settles fold detection, the comparison rule, the set of existing names, and why refusal rather than adoption.

## Phase 1: Design

- [data-model.md](./data-model.md) defines the in-memory alias finding.
- [contracts/case-aliased-branches.md](./contracts/case-aliased-branches.md) holds the amendment and scenario text.
- [quickstart.md](./quickstart.md) gives the manual reproduction and validation.

## Project Structure

```text
specs/012-case-aliased-branches/
src/git/branch-alias.ts          (new)
src/commands/grove.ts            (new)
src/commands/tree.ts             (tree add)
src/commands/trunk.ts            (trunk add)
specs/README.md
specs/003-git-native-grove/contracts/cli-surface-v3.md
specs/003-git-native-grove/contracts/acceptance-scenarios-v3.md
tests/module/branch-alias.test.ts
tests/cli/case-aliased-branches-v3.test.ts
CHANGELOG.md
```

**Structure Decision**: Keep the pure comparison and the ref-store probe together in `src/git/branch-alias.ts` so the three commands share one rule.

## Complexity Tracking

No violations or exceptions.
