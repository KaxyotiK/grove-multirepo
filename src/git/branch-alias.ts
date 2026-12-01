/**
 * Case-aliased branch refusal (cli-surface-v3.md, the paragraph after the creation matrix;
 * `V3CAB-01`–`V3CAB-07`).
 *
 * Git's files ref backend stores `refs/heads/<branch>` as a file in the common Git directory. On a
 * case-insensitive volume `ABC` and `abc` are one file, and `XY/one` and `xy/two` share one
 * directory. Git compares branch names byte for byte when it refuses a second worktree on a branch,
 * so neither Git nor a byte-exact Grove lookup notices the alias. Grove refuses rather than guessing
 * which spelling the user meant (constitution II).
 *
 * Which spellings a volume treats as one is the volume's rule, not a string function's: APFS folds
 * `ẞ` with `ß` but keeps `ı` apart from `i`, which no JavaScript case mapping reproduces. So Grove asks
 * a volume with the same folding: it creates the requested name in a throwaway probe directory and
 * checks whether each existing name resolves to it.
 */
import { lstatSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GroveError } from "../errors.ts";
import { containedPath, removeContainedDirectory } from "../paths/fs.ts";
import type { Git } from "./adapter.ts";

export interface CaseAlias { existing: string; requestedPrefix: string; existingPrefix: string }

/** Whether two differently spelled component paths name one entry on the volume being modelled. */
export type SameName = (requestedPrefix: string, existingPrefix: string) => boolean;

/**
 * Find an existing name that a folding ref store would store in the same file or directory as
 * `branch` while being spelled differently: the same entry at some leading component path, different
 * in bytes there. A byte-identical name is not an alias.
 */
export function findCaseAlias(branch: string, existingNames: Iterable<string>, same: SameName): CaseAlias | null {
  const requested = branch.split("/");
  for (const existing of existingNames) {
    if (existing === branch) continue;
    const parts = existing.split("/");
    const depth = Math.min(requested.length, parts.length);
    for (let k = 1; k <= depth; k++) {
      const requestedPrefix = requested.slice(0, k).join("/");
      const existingPrefix = parts.slice(0, k).join("/");
      if (requestedPrefix === existingPrefix) continue;
      if (same(requestedPrefix, existingPrefix)) return { existing, requestedPrefix, existingPrefix };
      break;
    }
  }
  return null;
}

/** True when a directory's volume treats the two spellings as one entry. */
function folds(directory: string, upper: string, lower: string): boolean {
  try {
    const a = lstatSync(join(directory, upper));
    const b = lstatSync(join(directory, lower));
    return a.dev === b.dev && a.ino === b.ino;
  } catch {
    return false;
  }
}

/** True when the repository's ref store keeps loose refs on a volume that folds names together. */
export async function refStoreFoldsNames(git: Git, commonGitDir: string): Promise<boolean> {
  const format = await git.tryRun(commonGitDir, ["rev-parse", "--show-ref-format"]);
  if (format.exitCode === 0 && format.stdout.trim() === "reftable") return false;
  return folds(commonGitDir, "HEAD", "head");
}

/**
 * Run `fn` with a comparison answered by a volume that folds like the ref store's: a probe directory
 * under `probeRoot` when it is on the ref store's device (the workspace's `.grove/` normally is), else
 * one under the system temporary directory. The probe holds only the requested branch's component
 * path and is removed afterwards. With no folding probe volume available, names equal under a crude
 * case mapping are treated as aliases.
 */
export function withVolumeComparison<T>(commonGitDir: string, probeRoot: string, branch: string, fn: (same: SameName) => T): T {
  const device = lstatSync(commonGitDir).dev;
  const sameDevice = [probeRoot, tmpdir()].filter((root) => { try { return lstatSync(root).dev === device; } catch { return false; } });
  for (const root of [...sameDevice, tmpdir()]) {
    let probe: string;
    try { probe = mkdtempSync(join(root, "grove-case-probe-")); } catch { continue; }
    try {
      mkdirSync(join(probe, "Q"));
      if (!folds(probe, "Q", "q")) continue;
      const tree = join(probe, "names");
      mkdirSync(join(tree, ...branch.split("/")), { recursive: true });
      return fn((_requested, existing) => { try { lstatSync(join(tree, ...existing.split("/"))); return true; } catch { return false; } });
    } finally {
      removeContainedDirectory(containedPath(root, probe, "Cannot remove the temporary case probe"));
    }
  }
  const crude = (name: string): string => name.normalize("NFD").toUpperCase().toLowerCase();
  return fn((requested, existing) => crude(requested) === crude(existing));
}

/**
 * Lock key shared by every branch a folding ref store could alias with `branch`. It over-merges on
 * purpose (marks stripped, `ß` as `ss`, `ı` as `i`): a shared key only serializes two commands while
 * they run, so merging distinct names is harmless, and every real alias, at the full name or at a
 * leading directory, has an equal first component under it. Concurrent creations of `XY/one` and
 * `xy/two` therefore serialize and the in-lock recheck sees the other's ref. It is never recorded in
 * an operation's target locks: a pending operation on `feature/one` must not block `feature/two`.
 */
export const branchFoldLockKey = (repositoryId: string, branch: string): string => {
  const key = branch.split("/")[0]!.normalize("NFKD").toUpperCase().toLowerCase().replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/ı/g, "i");
  return `repository:${repositoryId}:branch-fold:${key}`;
};

/**
 * Refuse `branch` when the repository's ref store folds it onto a differently spelled local branch,
 * a branch attached to one of its worktrees (including an unborn one), or a branch of the preferred
 * remote. Adopting a local branch spelled exactly as requested is never refused because of a
 * remote-tracking spelling: the creation matrix sets no upstream for an existing local branch. Refs
 * and worktree branches are read from Git at each call, so every recheck sees current state. `hint`
 * renders the command-specific way to request a branch, for the remedy.
 */
export async function assertNoCaseAliasedBranch(git: Git, input: {
  commonGitDir: string;
  branch: string;
  remote: string | null | undefined;
  repositoryId: string;
  probeRoot: string;
  hint: (branch: string) => string;
}): Promise<void> {
  const alias = await findBranchAlias(git, input.commonGitDir, input.branch, input.remote, input.probeRoot);
  if (!alias) return;
  const fullName = alias.requestedPrefix === input.branch && alias.existingPrefix === alias.existing;
  const where = fullName
    ? `differs from existing branch ${alias.shown} only in letter case or Unicode normalization`
    : `has leading directory ${alias.requestedPrefix}, which existing branch ${alias.shown} spells ${alias.existingPrefix}`;
  const respelled = alias.existingPrefix + input.branch.slice(alias.requestedPrefix.length);
  throw new GroveError({
    kind: "refused-conflict",
    what: `Branch ${input.branch} ${where}`,
    why: "this repository's ref store is on a case-insensitive volume, where Git stores names that differ only in case as one ref",
    remedy: `Use the existing spelling ${respelled} (${input.hint(respelled)}), or choose a name that differs by more than letter case.`,
    detail: { repositoryId: input.repositoryId, branch: input.branch, existing: alias.shown },
  });
}

/** The alias `assertNoCaseAliasedBranch` refuses, or null; `shown` prefixes a remote branch with its remote. */
export async function findBranchAlias(git: Git, commonGitDir: string, branch: string, remoteName: string | null | undefined, probeRoot: string): Promise<(CaseAlias & { shown: string }) | null> {
  if (!(await refStoreFoldsNames(git, commonGitDir))) return null;
  const remoteNamespace = remoteName ? `refs/remotes/${remoteName}` : null;
  const listed = await git.tryRun(commonGitDir, ["for-each-ref", "--format=%(refname)", "refs/heads", ...(remoteNamespace ? [remoteNamespace] : [])]);
  if (listed.exitCode !== 0) throw new GroveError({ kind: "git", what: `Cannot list branches to check ${branch}`, why: listed.stderr.trim().split("\n")[0] || "git for-each-ref failed", remedy: "Run `grove doctor` and repair the repository." });
  const worktrees = await git.tryRun(commonGitDir, ["worktree", "list", "--porcelain"]);
  if (worktrees.exitCode !== 0) throw new GroveError({ kind: "git", what: `Cannot list worktrees to check ${branch}`, why: worktrees.stderr.trim().split("\n")[0] || "git worktree list failed", remedy: "Run `grove doctor` and repair the repository." });
  const local = new Set<string>();
  const remote = new Set<string>();
  for (const ref of listed.stdout.split("\n")) {
    if (ref.startsWith("refs/heads/")) local.add(ref.slice("refs/heads/".length));
    else if (remoteNamespace && ref.startsWith(`${remoteNamespace}/`)) {
      const name = ref.slice(remoteNamespace.length + 1);
      if (name !== "HEAD") remote.add(name);
    }
  }
  const exactLocal = local.has(branch);
  for (const line of worktrees.stdout.split("\n")) if (line.startsWith("branch refs/heads/")) local.add(line.slice("branch refs/heads/".length));
  return withVolumeComparison(commonGitDir, probeRoot, branch, (same) => {
    const localAlias = findCaseAlias(branch, local, same);
    if (localAlias) return { ...localAlias, shown: localAlias.existing };
    if (exactLocal || !remoteNamespace) return null;
    const remoteAlias = findCaseAlias(branch, remote, same);
    return remoteAlias ? { ...remoteAlias, shown: `${remoteName}/${remoteAlias.existing}` } : null;
  });
}
