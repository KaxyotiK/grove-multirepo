/**
 * Case-aliased branches on a case-insensitive ref store. Contract: cli-surface-v3.md, the paragraph
 * after the creation matrix; feature specs/012-case-aliased-branches.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { cleanupTempDirs } from "../testkit/tmp.ts";
import { CLI, makeFixture, managedAnchorPath, type Fixture } from "../testkit/fixture.ts";
import { createGitGate, waitForGitGate } from "../testkit/git-gate.ts";
import { killAndReapFaultProcess, spawnFaultProcess } from "../testkit/git-fault.ts";

after(cleanupTempDirs);

const git = (cwd: string, args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function foldsNames(path: string): boolean {
  const upper = join(path, "HEAD");
  const lower = join(path, "head");
  return existsSync(lower) && statSync(upper).ino === statSync(lower).ino;
}

/** A workspace with repository `alpha`, a Grove `ABC` on branch `ABC`, and remote branches `topic/X` and `QRS`. */
function seeded(t: TestContext): Fixture | null {
  const fx = makeFixture({ repos: { alpha: ["topic/X", "QRS"] } });
  assert.equal(fx.grove(["init"]).status, 0);
  const added = fx.grove(["repo", "add", fx.repos[0]!.origin, "--name", "alpha"]);
  assert.equal(added.status, 0, added.stderr);
  if (!foldsNames(managedAnchorPath(fx, "alpha"))) { t.skip("temporary volume is case-sensitive"); return null; }
  const created = fx.grove(["new", "ABC", "--repo", "alpha"]);
  assert.equal(created.status, 0, created.stderr);
  return fx;
}

interface State { worktrees: string; refs: string; operations: string[] }
function state(fx: Fixture): State {
  const anchor = managedAnchorPath(fx, "alpha");
  const operations = join(fx.root, ".grove", "operations");
  return {
    worktrees: git(anchor, ["worktree", "list", "--porcelain"]),
    refs: git(anchor, ["for-each-ref", "--format=%(refname) %(objectname)"]),
    operations: existsSync(operations) ? readdirSync(operations).sort() : [],
  };
}

function assertRefused(fx: Fixture, args: string[], requested: string, existing: string, remedy: string): void {
  const before = state(fx);
  const run = fx.grove(["--json", ...args]);
  assert.equal(run.status, 4, `${args.join(" ")}: ${run.stdout}${run.stderr}`);
  const error = JSON.parse(run.stdout).error;
  assert.equal(error.kind, "refused-conflict");
  assert.ok(error.what.includes(requested) && error.what.includes(existing), `${args.join(" ")}: ${error.what}`);
  assert.ok(error.remedy.includes(remedy), error.remedy);
  assert.deepEqual(state(fx), before, `${args.join(" ")} changed Git or operation state`);
}

test("V3CAB-01: new, tree add, and trunk add refuse case variants of existing, checked-out, and remote branches before any mutation", (t) => {
  const fx = seeded(t);
  if (!fx) return;
  // Full-name variant of a branch checked out in ABC@alpha.
  assertRefused(fx, ["new", "F5", "--repo", "alpha", "--branch", "alpha=abc"], "abc", "ABC", "--branch alpha=ABC");
  // Leading-directory variant: abc/two would be stored under the directory ABC.
  git(managedAnchorPath(fx, "alpha"), ["branch", "XY/one", "main"]);
  assertRefused(fx, ["new", "F4", "--repo", "alpha", "--branch", "alpha=xy/two", "--from", "alpha=main"], "xy/two", "XY/one", "--branch alpha=XY/two");
  // Derived branch Main against the trunk main.
  assertRefused(fx, ["new", "Main", "--repo", "alpha"], "Main", "main", "--branch alpha=main");
  // tree add with an explicit variant.
  assert.equal(fx.grove(["new", "G", "--repo", "alpha"]).status, 0);
  assertRefused(fx, ["tree", "add", "G", "alpha", "--name", "second", "--branch", "Xy/one"], "Xy/one", "XY/one", "--branch XY/one");
  // trunk add with a variant of an existing local branch.
  assertRefused(fx, ["trunk", "add", "alpha", "abc"], "abc", "ABC", "grove trunk add alpha ABC");
  // Preferred-remote variant with no local branch.
  assertRefused(fx, ["new", "T", "--repo", "alpha", "--branch", "alpha=topic/x", "--from", "alpha=main"], "topic/x", "origin/topic/X", "--branch alpha=topic/X");
});

test("V3CAB-02: the exact existing spelling is still adopted on a case-insensitive volume", (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const adopted = fx.grove(["--json", "new", "E", "--repo", "alpha", "--branch", "alpha=topic/X"]);
  assert.equal(adopted.status, 0, adopted.stdout + adopted.stderr);
  assert.equal(git(join(fx.root, "groves", "E", "trees", "E@alpha"), ["symbolic-ref", "HEAD"]), "refs/heads/topic/X");
  // A local branch spelled exactly as requested is adopted even when the remote spells it differently.
  git(managedAnchorPath(fx, "alpha"), ["branch", "qrs", "main"]);
  const local = fx.grove(["--json", "new", "L", "--repo", "alpha", "--branch", "alpha=qrs"]);
  assert.equal(local.status, 0, local.stdout + local.stderr);
  assert.equal(git(join(fx.root, "groves", "L", "trees", "L@alpha"), ["symbolic-ref", "HEAD"]), "refs/heads/qrs");
});

test("V3CAB-01: a case variant created natively after planning is refused by the recheck under the operation lock", async (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  // Pause `new` at its planning-time resolution of --from, after the preflight has passed.
  const gate = createGitGate(["rev-parse", "--verify", "--end-of-options", "main^{commit}"]);
  const command = spawnFaultProcess(process.execPath, [CLI, "--json", "new", "R", "--repo", "alpha", "--branch", "alpha=xy/two", "--from", "alpha=main"], {
    cwd: fx.root, env: { ...process.env, HOME: fx.home, ...gate.env },
  });
  try {
    await waitForGitGate(gate, command);
    git(anchor, ["branch", "XY/one", "main"]);
    const before = state(fx);
    gate.release();
    const { code } = await command.closed;
    assert.equal(code, 4, command.stdout() + command.stderr());
    const error = JSON.parse(command.stdout()).error;
    assert.equal(error.kind, "refused-conflict");
    assert.ok(error.what.includes("xy/two") && error.what.includes("XY/one"), error.what);
    assert.deepEqual(state(fx), before);
  } finally {
    if (command.child.exitCode === null && command.child.signalCode === null) await killAndReapFaultProcess(command);
    gate.dispose();
  }
});
