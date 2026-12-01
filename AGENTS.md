# AGENTS.md

Grove is spec-driven: the specification is the authority, and code follows it. The principles that govern every change are in the constitution (`specs/constitution.md`).

## To find out how Grove should behave

Read the current contracts in `specs/003-git-native-grove/contracts/`. Where they are silent, the original contracts in `specs/001-grove-cli/contracts/` still apply; where the two disagree, the current contracts win. `specs/README.md` explains the directory numbering and history if you need it.

## To change behaviour

1. Write the new rule into the current contracts and add an acceptance scenario with a new ID. If it changes a requirement, update that FR in `specs/003-git-native-grove/spec.md`. Never add behaviour to the original contracts, never add to the frozen `plan.md` or `tasks.md`, and never open a new `specs/NNN-*` directory.
2. Write a test whose title cites the scenario ID, and see it fail before you change the code.
3. Cite contract sections (`§N`) and scenario IDs instead of restating rules. Never renumber a section or reuse an ID: tests, help text, and the traceability ledger refer to them, and `npm run traceability` and the citation test fail on a broken reference.
4. Count work as done only when a passing test witnesses it in the ledger. A checked box is not evidence.
5. If the change conflicts with the constitution, amend the constitution first.

## To verify a change

Run `npm run typecheck && npm test && npm run scan && npm run traceability`. Verification is local and on macOS only: there is no CI, no GitHub Actions, and no other platform until stated otherwise, so do not raise their absence as a gap.
