# Quickstart: Refuse case-aliased branches

Run in a scratch directory on the default case-insensitive APFS volume, never in a real workspace.

```sh
git init -q -b main src/app && git -C src/app commit -q --allow-empty -m init
mkdir ws && cd ws && grove init
grove repo add ../src/app --name app
grove new ABC --repo app
grove new F5 --repo app --branch app=abc           # exit 4, names abc and ABC
grove new F4 --repo app --branch app=abc/two --from app=main   # exit 4, leading directory abc vs ABC
grove new Main --repo app                          # exit 4, names Main and main
grove trunk add app ABC                            # unchanged: refused because ABC is checked out
git -C ../src/app branch topic/X && grove repo fetch app
grove new T --repo app --branch app=topic/x --from app=main   # exit 4, names origin/topic/X
grove new E --repo app --branch app=topic/X        # adopts the exact remote spelling as before
```

Automated: `node --test tests/cli/case-aliased-branches-v3.test.ts tests/module/branch-alias.test.ts`, then the full gate `npm run typecheck && npm test && npm run scan && npm run traceability`.
