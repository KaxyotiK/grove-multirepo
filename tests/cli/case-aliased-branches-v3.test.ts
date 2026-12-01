/**
 * Case-aliased branches on a case-insensitive ref store. Contract: cli-surface-v3.md, the paragraph
 * after the creation matrix; feature specs/012-case-aliased-branches.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

test("V3CAB-03: a pending creation on feature/one does not block an unrelated feature/two", (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  const oid = git(anchor, ["rev-parse", "main"]);
  const path = join(fx.root, "groves", "P", "trees", "P@alpha");
  const gate = createGitGate(["worktree", "add", "-b", "feature/one", "--", path, oid], { failExitCode: 42 });
  try {
    const failed = fx.grove(["--json", "new", "P", "--repo", "alpha", "--branch", "alpha=feature/one", "--from", "alpha=main"], { env: gate.env });
    assert.notEqual(failed.status, 0, failed.stdout);
  } finally {
    gate.dispose();
  }
  assert.equal(state(fx).operations.length > 0, true);
  const sibling = fx.grove(["--json", "new", "S", "--repo", "alpha", "--branch", "alpha=feature/two", "--from", "alpha=main"]);
  assert.equal(sibling.status, 0, sibling.stdout + sibling.stderr);
});

test("V3CAB-04: multi-repository new rechecks each target immediately before its mutation", async (t) => {
  const fx = makeFixture({ repos: { alpha: [], beta: [] } });
  assert.equal(fx.grove(["init"]).status, 0);
  for (const name of ["alpha", "beta"]) assert.equal(fx.grove(["repo", "add", fx.repos.find((repo) => repo.name === name)!.origin, "--name", name]).status, 0);
  const alpha = managedAnchorPath(fx, "alpha");
  const beta = managedAnchorPath(fx, "beta");
  if (!foldsNames(beta)) { t.skip("temporary volume is case-sensitive"); return; }
  const path = join(fx.root, "groves", "M", "trees", "M@alpha");
  const gate = createGitGate(["worktree", "add", "-b", "ab/two", "--", path, git(alpha, ["rev-parse", "main"])]);
  const command = spawnFaultProcess(process.execPath, [CLI, "--json", "new", "M", "--repo", "alpha", "--repo", "beta", "--branch", "alpha=ab/two", "--branch", "beta=ab/two", "--from", "alpha=main", "--from", "beta=main"], {
    cwd: fx.root, env: { ...process.env, HOME: fx.home, ...gate.env },
  });
  try {
    await waitForGitGate(gate, command);
    git(beta, ["branch", "AB/one", "main"]);
    gate.release();
    await command.closed;
    const result = JSON.parse(command.stdout());
    assert.equal(result.outcome, "partial", command.stdout());
    const betaTarget = result.targets.find((target: { selector: { repositoryAlias: string } }) => target.selector.repositoryAlias === "beta");
    assert.equal(betaTarget.reason, "stale-plan");
    assert.equal(git(beta, ["worktree", "list", "--porcelain"]).includes("ab/two"), false);
    assert.equal(git(beta, ["for-each-ref", "--format=%(refname)", "refs/heads/AB"]), "refs/heads/AB/one");
  } finally {
    if (command.child.exitCode === null && command.child.signalCode === null) await killAndReapFaultProcess(command);
    gate.dispose();
  }
});

test("V3CAB-05: reconcile never resumes an interrupted creation onto a case variant of its branch", async (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  const path = join(fx.root, "groves", "U", "trees", "U@alpha");
  const gate = createGitGate(["worktree", "add", "-b", "Upgrade", "--", path, git(anchor, ["rev-parse", "main"])]);
  const command = spawnFaultProcess(process.execPath, [CLI, "new", "U", "--repo", "alpha", "--branch", "alpha=Upgrade", "--from", "alpha=main"], {
    cwd: fx.root, env: { ...process.env, HOME: fx.home, ...gate.env },
  });
  try {
    await waitForGitGate(gate, command);
    await killAndReapFaultProcess(command);
  } finally {
    gate.dispose();
  }
  // While the creation is interrupted, native Git checks out the lowercase spelling elsewhere.
  const elsewhere = join(fx.root, "native-upgrade");
  git(anchor, ["worktree", "add", "-q", "-b", "upgrade", "--", elsewhere, "main"]);
  const resumed = fx.grove(["--json", "reconcile"]);
  assert.notEqual(resumed.status, 0, resumed.stdout);
  const worktrees = git(anchor, ["worktree", "list", "--porcelain"]);
  assert.equal(worktrees.includes(path), false, worktrees);
  assert.equal(worktrees.includes("branch refs/heads/Upgrade"), false, worktrees);
});

test("V3CAB-06: letters APFS folds beyond simple lowercase and branches under a nested remote name are compared", (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  git(anchor, ["branch", "Σ", "main"]);
  assertRefused(fx, ["new", "Sigma", "--repo", "alpha", "--branch", "alpha=ς", "--from", "alpha=main"], "ς", "Σ", "--branch alpha=Σ");
  // origin owns refs/remotes/origin/team/FromOrigin even though a remote named origin/team exists.
  git(anchor, ["update-ref", "refs/remotes/origin/team/FromOrigin", "main"]);
  git(anchor, ["config", "remote.origin/team.url", fx.repos[0]!.origin]);
  git(anchor, ["config", "remote.origin/team.fetch", "+refs/heads/*:refs/remotes/other-namespace/*"]);
  assertRefused(fx, ["new", "Nested", "--repo", "alpha", "--branch", "alpha=team/fromorigin", "--from", "alpha=main"], "team/fromorigin", "origin/team/FromOrigin", "--branch alpha=team/FromOrigin");
});

test("V3CAB-07: the volume decides which spellings alias, including unborn and packed branches", (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  // An unborn worktree on capital sharp S: its branch has no ref, only a symbolic HEAD.
  const unborn = join(fx.root, "native-unborn");
  git(anchor, ["worktree", "add", "-q", "--orphan", "-b", "ẞ", unborn]);
  assertRefused(fx, ["new", "Sharp", "--repo", "alpha", "--branch", "alpha=ß", "--from", "alpha=main"], "ß", "ẞ", "--branch alpha=ẞ");
  // A packed ref has no loose file to collide with, but packing and later writes would still alias.
  git(anchor, ["branch", "ẞ2", "main"]);
  git(anchor, ["pack-refs", "--all", "--prune"]);
  assertRefused(fx, ["new", "Packed", "--repo", "alpha", "--branch", "alpha=ß2", "--from", "alpha=main"], "ß2", "ẞ2", "--branch alpha=ẞ2");
  // APFS keeps dotless i apart from i; origin/HEAD and an empty directory are not branches.
  git(anchor, ["branch", "i", "main"]);
  git(anchor, ["remote", "set-head", "origin", "main"]);
  mkdirSync(join(anchor, "refs", "heads", "EMPTY"));
  for (const [grove, branch] of [["Dotless", "ı"], ["Symbolic", "head/child"], ["Empty", "empty"]] as const) {
    const run = fx.grove(["--json", "new", grove, "--repo", "alpha", "--branch", `alpha=${branch}`, "--from", "alpha=main"]);
    assert.equal(run.status, 0, `${branch}: ${run.stdout}${run.stderr}`);
  }
});

test("V3CAB-08: a Git failure in a later target's recheck still reports the partial result and operation", async (t) => {
  const fx = makeFixture({ repos: { alpha: [], beta: [] } });
  assert.equal(fx.grove(["init"]).status, 0);
  for (const name of ["alpha", "beta"]) assert.equal(fx.grove(["repo", "add", fx.repos.find((repo) => repo.name === name)!.origin, "--name", name]).status, 0);
  const alpha = managedAnchorPath(fx, "alpha");
  if (!foldsNames(managedAnchorPath(fx, "beta"))) { t.skip("temporary volume is case-sensitive"); return; }
  const path = join(fx.root, "groves", "M", "trees", "M@alpha");
  const addAlpha = ["worktree", "add", "-b", "M", "--", path, git(alpha, ["rev-parse", "main"])];
  const listRefs = ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"];
  const gate = createGitGate([addAlpha, listRefs]);
  const configPath = gate.env.GROVE_TEST_GIT_GATE_CONFIG!;
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  writeFileSync(configPath, JSON.stringify({ ...config, exactGitArgs: [addAlpha] }));
  const command = spawnFaultProcess(process.execPath, [CLI, "--json", "new", "M", "--repo", "alpha", "--repo", "beta"], {
    cwd: fx.root, env: { ...process.env, HOME: fx.home, ...gate.env },
  });
  try {
    await waitForGitGate(gate, command);
    // From now on the alias listing fails; the paused alpha worktree add then continues.
    writeFileSync(configPath, JSON.stringify({ ...config, exactGitArgs: [listRefs], failExitCode: 128 }));
    gate.release();
    await command.closed;
    const result = JSON.parse(command.stdout());
    assert.equal(result.outcome, "partial", command.stdout());
    assert.equal(typeof result.operationId, "string");
    const byRepo = (alias: string) => result.targets.find((target: { selector: { repositoryAlias: string } }) => target.selector.repositoryAlias === alias);
    assert.equal(byRepo("alpha").reason, null);
    assert.equal(byRepo("beta").reason, "git-failed");
  } finally {
    if (command.child.exitCode === null && command.child.signalCode === null) await killAndReapFaultProcess(command);
    gate.dispose();
  }
});

test("V3CAB-09: reconcile does not configure an upstream after the worktree's branch was renamed by case only", async (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  const path = join(fx.root, "groves", "R", "trees", "R@alpha");
  const gate = createGitGate(["branch", "--set-upstream-to", "origin/topic/X", "topic/X"]);
  const command = spawnFaultProcess(process.execPath, [CLI, "new", "R", "--repo", "alpha", "--branch", "alpha=topic/X"], {
    cwd: fx.root, env: { ...process.env, HOME: fx.home, ...gate.env },
  });
  try {
    await waitForGitGate(gate, command);
    await killAndReapFaultProcess(command);
  } finally {
    gate.dispose();
  }
  git(path, ["branch", "-m", "topic/X", "renaming"]);
  git(path, ["branch", "-m", "renaming", "topic/x"]);
  const resumed = fx.grove(["--json", "reconcile"]);
  assert.notEqual(resumed.status, 0, resumed.stdout);
  assert.equal(spawnSync("git", ["config", "--get", "branch.topic/X.remote"], { cwd: anchor }).status, 1);
  assert.equal(git(path, ["symbolic-ref", "HEAD"]), "refs/heads/topic/x");
});

test("V3CAB-11: a branch whose loose ref path fits the volume is not rejected by probe path length", (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  // Git also writes logs/refs/heads/<branch>, the longest path it needs; leave it a few bytes of room.
  const budget = 1020 - Buffer.byteLength(join(anchor, "logs", "refs", "heads")) - 1;
  const parts = Array.from({ length: 5 }, (_, index) => `${"p".repeat(Math.floor(budget / 5) - 2)}${index}`);
  const branch = parts.join("/").slice(0, budget);
  const run = fx.grove(["--json", "new", "Long", "--repo", "alpha", "--branch", `alpha=${branch}`, "--from", "alpha=main"]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(readdirSync(join(fx.root, ".grove")).filter((entry) => entry.startsWith("grove-case-probe-")), []);
});

test("V3CAB-12: reconcile does not record an upstream whose remote branch was renamed by case only", async (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  const gate = createGitGate(["branch", "--set-upstream-to", "origin/topic/X", "topic/X"]);
  const command = spawnFaultProcess(process.execPath, [CLI, "new", "R", "--repo", "alpha", "--branch", "alpha=topic/X"], {
    cwd: fx.root, env: { ...process.env, HOME: fx.home, ...gate.env },
  });
  try {
    await waitForGitGate(gate, command);
    await killAndReapFaultProcess(command);
  } finally {
    gate.dispose();
  }
  git(fx.repos[0]!.origin, ["branch", "-m", "topic/X", "renaming"]);
  git(fx.repos[0]!.origin, ["branch", "-m", "renaming", "topic/x"]);
  git(anchor, ["fetch", "-q", "--prune", "origin"]);
  const resumed = fx.grove(["--json", "reconcile"]);
  assert.notEqual(resumed.status, 0, resumed.stdout);
  assert.equal(spawnSync("git", ["config", "--get", "branch.topic/X.merge"], { cwd: anchor }).status, 1);
});

test("V3CAB-16: a failed upstream listing during reconcile stays recoverable and a later reconcile completes", async (t) => {
  const fx = seeded(t);
  if (!fx) return;
  const anchor = managedAnchorPath(fx, "alpha");
  const gate = createGitGate(["branch", "--set-upstream-to", "origin/topic/X", "topic/X"]);
  const command = spawnFaultProcess(process.execPath, [CLI, "new", "R", "--repo", "alpha", "--branch", "alpha=topic/X"], {
    cwd: fx.root, env: { ...process.env, HOME: fx.home, ...gate.env },
  });
  try {
    await waitForGitGate(gate, command);
    await killAndReapFaultProcess(command);
  } finally {
    gate.dispose();
  }
  const failing = createGitGate(["for-each-ref", "--format=%(refname)", "refs/remotes/origin/topic/X"], { failExitCode: 71 });
  try {
    const failed = fx.grove(["--json", "reconcile"], { env: failing.env });
    assert.notEqual(failed.status, 0, failed.stdout);
  } finally {
    failing.dispose();
  }
  const records = readdirSync(join(fx.root, ".grove", "operations")).map((name) => JSON.parse(readFileSync(join(fx.root, ".grove", "operations", name), "utf8")));
  assert.equal(records.some((record) => record.state === "conflicted"), false, JSON.stringify(records.map((record) => record.state)));
  const resumed = fx.grove(["--json", "reconcile"]);
  assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
  assert.equal(git(anchor, ["config", "--get", "branch.topic/X.merge"]), "refs/heads/topic/X");
});
