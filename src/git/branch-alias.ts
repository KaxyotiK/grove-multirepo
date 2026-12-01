/**
 * Case-aliased branch refusal (cli-surface-v3.md, the paragraph after the creation matrix;
 * `V3CAB-01`, `V3CAB-02`).
 *
 * Git's files ref backend stores `refs/heads/<branch>` as a file in the common Git directory. On a
 * case-insensitive volume `ABC` and `abc` are one file, and `XY/one` and `xy/two` share one
 * directory. Git compares branch names byte for byte when it refuses a second worktree on a branch,
 * so neither Git nor a byte-exact Grove lookup notices the alias. Grove refuses rather than guessing
 * which spelling the user meant (constitution II).
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { GroveError } from "../errors.ts";
import type { Git } from "./adapter.ts";

/**
 * Approximates APFS's case- and normalization-insensitive name comparison. Folding through upper case
 * first maps every Greek sigma (`Σ`, `σ`, `ς`) and similar letters to one key. The filesystem probe
 * below remains the authority for loose refs; this key covers packed refs, worktree HEADs, and locks.
 */
const fold = (name: string): string => name.normalize("NFD").toUpperCase().toLowerCase().normalize("NFD");

export interface CaseAlias { existing: string; requestedPrefix: string; existingPrefix: string }

/**
 * Find an existing name that a folding ref store would store in the same file or directory as
 * `branch` while being spelled differently: equal under folding at some leading component path,
 * different in bytes there. A byte-identical name is not an alias.
 */
export function findCaseAlias(branch: string, existingNames: Iterable<string>): CaseAlias | null {
  const requested = branch.split("/");
  for (const existing of existingNames) {
    if (existing === branch) continue;
    const parts = existing.split("/");
    const depth = Math.min(requested.length, parts.length);
    for (let k = 1; k <= depth; k++) {
      const requestedPrefix = requested.slice(0, k).join("/");
      const existingPrefix = parts.slice(0, k).join("/");
      if (requestedPrefix === existingPrefix) continue;
      if (fold(requestedPrefix) === fold(existingPrefix)) return { existing, requestedPrefix, existingPrefix };
      break;
    }
  }
  return null;
}

/** True when the repository's ref store keeps loose refs on a volume that folds names together. */
export async function refStoreFoldsNames(git: Git, commonGitDir: string): Promise<boolean> {
  const format = await git.tryRun(commonGitDir, ["rev-parse", "--show-ref-format"]);
  if (format.exitCode === 0 && format.stdout.trim() === "reftable") return false;
  try {
    const upper = lstatSync(join(commonGitDir, "HEAD"));
    const lower = lstatSync(join(commonGitDir, "head"));
    return upper.dev === lower.dev && upper.ino === lower.ino;
  } catch {
    return false;
  }
}

/**
 * Ask the volume itself: walk `branch`'s components under `namespace` in the common Git directory.
 * When a component resolves on disk but no directory entry is spelled exactly like it, the volume
 * folded it onto an existing entry, which is returned with the directory path that holds it.
 */
export function findDiskAlias(commonGitDir: string, namespace: string, branch: string): CaseAlias | null {
  const parts = branch.split("/");
  let parent = join(commonGitDir, namespace);
  for (let k = 0; k < parts.length; k++) {
    const name = parts[k]!;
    let target;
    try { target = lstatSync(join(parent, name)); } catch { return null; }
    let entries: string[];
    try { entries = readdirSync(parent); } catch { return null; }
    if (!entries.includes(name)) {
      const actual = entries.find((entry) => { try { const stat = lstatSync(join(parent, entry)); return stat.dev === target.dev && stat.ino === target.ino; } catch { return false; } });
      if (actual === undefined) return null;
      const existingPrefix = [...parts.slice(0, k), actual].join("/");
      return { existing: existingPrefix, requestedPrefix: parts.slice(0, k + 1).join("/"), existingPrefix };
    }
    if (!target.isDirectory()) return null;
    parent = join(parent, name);
  }
  return null;
}

/**
 * Lock key shared by every branch a folding ref store could alias with `branch`. Every alias, at the
 * full name or at a leading directory, has the same folded first component, so concurrent creations
 * of `XY/one` and `xy/two` serialize and the in-lock recheck sees the other's ref. It is held only
 * while a command runs and is never recorded in an operation's target locks: a pending operation on
 * `feature/one` must not block an unrelated `feature/two`.
 */
export const branchFoldLockKey = (repositoryId: string, branch: string): string => `repository:${repositoryId}:branch-fold:${fold(branch.split("/")[0]!)}`;

/**
 * Refuse `branch` when the repository's ref store folds it onto a differently spelled local branch,
 * a branch attached to one of its worktrees, or a branch of the preferred remote. Adopting a local
 * branch spelled exactly as requested is never refused because of a remote-tracking spelling: the
 * creation matrix sets no upstream for an existing local branch. Worktree branches are read from Git
 * at each call, so every recheck sees current state. `hint` renders the command-specific way to
 * request a branch, for the remedy.
 */
export async function assertNoCaseAliasedBranch(git: Git, input: {
  commonGitDir: string;
  branch: string;
  remote: string | null | undefined;
  repositoryId: string;
  hint: (branch: string) => string;
}): Promise<void> {
  const alias = await findBranchAlias(git, input.commonGitDir, input.branch, input.remote);
  if (!alias) return;
  const how = alias.requestedPrefix.toLowerCase() === alias.existingPrefix.toLowerCase() ? "letter case" : "letter case or Unicode normalization";
  const fullName = alias.requestedPrefix === input.branch && alias.existingPrefix === alias.existing;
  const where = fullName
    ? `differs from existing branch ${alias.shown} only in ${how}`
    : `has leading directory ${alias.requestedPrefix}, which existing branch ${alias.shown} spells ${alias.existingPrefix}`;
  const respelled = alias.existingPrefix + input.branch.slice(alias.requestedPrefix.length);
  throw new GroveError({
    kind: "refused-conflict",
    what: `Branch ${input.branch} ${where}`,
    why: "this repository's ref store is on a case-insensitive volume, where Git stores names that differ only in case as one ref",
    remedy: `Use the existing spelling ${respelled} (${input.hint(respelled)}), or choose a name that differs by more than ${how}.`,
    detail: { repositoryId: input.repositoryId, branch: input.branch, existing: alias.shown },
  });
}

/** The alias `assertNoCaseAliasedBranch` refuses, or null; `shown` prefixes a remote branch with its remote. */
export async function findBranchAlias(git: Git, commonGitDir: string, branch: string, remoteName: string | null | undefined): Promise<(CaseAlias & { shown: string }) | null> {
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
  const localAlias = findCaseAlias(branch, local) ?? findDiskAlias(commonGitDir, "refs/heads", branch);
  if (localAlias) return { ...localAlias, shown: localAlias.existing };
  if (exactLocal || !remoteNamespace) return null;
  const remoteAlias = findCaseAlias(branch, remote) ?? findDiskAlias(commonGitDir, remoteNamespace, branch);
  return remoteAlias ? { ...remoteAlias, shown: `${remoteName}/${remoteAlias.existing}` } : null;
}
