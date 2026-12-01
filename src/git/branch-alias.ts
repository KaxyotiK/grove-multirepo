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
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { GroveError } from "../errors.ts";
import type { Git } from "./adapter.ts";

/** Approximates APFS's case- and normalization-insensitive name comparison. */
const fold = (name: string): string => name.normalize("NFD").toLowerCase();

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
 * Lock key shared by every branch a folding ref store could alias with `branch`. Every alias, at the
 * full name or at a leading directory, has the same folded first component, so concurrent creations
 * of `XY/one` and `xy/two` serialize and the in-lock recheck sees the other's ref.
 */
export const branchFoldLockKey = (repositoryId: string, branch: string): string => `repository:${repositoryId}:branch-fold:${fold(branch.split("/")[0]!)}`;

/**
 * Refuse `branch` when the repository's ref store folds it onto a differently spelled local branch,
 * a branch attached to one of its worktrees, or a branch of the preferred remote. Adopting a local
 * branch spelled exactly as requested is never refused because of a remote-tracking spelling: the
 * creation matrix sets no upstream for an existing local branch. `hint` renders the command-specific
 * way to request a branch, for the remedy.
 */
export async function assertNoCaseAliasedBranch(git: Git, input: {
  commonGitDir: string;
  branch: string;
  remote: string | null | undefined;
  worktreeBranches: Iterable<string | null | undefined>;
  repositoryId: string;
  hint: (branch: string) => string;
}): Promise<void> {
  if (!(await refStoreFoldsNames(git, input.commonGitDir))) return;
  const remotePrefix = input.remote ? `refs/remotes/${input.remote}/` : null;
  const listed = await git.tryRun(input.commonGitDir, ["for-each-ref", "--format=%(refname)", "refs/heads", ...(remotePrefix ? [remotePrefix.slice(0, -1)] : [])]);
  if (listed.exitCode !== 0) throw new GroveError({ kind: "git", what: `Cannot list branches to check ${input.branch}`, why: listed.stderr.trim().split("\n")[0] || "git for-each-ref failed", remedy: "Run `grove doctor` and repair the repository." });
  // A remote named `<remote>/<more>` shares the listed namespace; its refs are not this remote's branches.
  const nested = remotePrefix
    ? (await git.tryRun(input.commonGitDir, ["remote"])).stdout.split("\n").filter((name) => name.startsWith(`${input.remote}/`)).map((name) => `refs/remotes/${name}/`)
    : [];
  const local = new Set<string>();
  const remote = new Set<string>();
  for (const ref of listed.stdout.split("\n")) {
    if (ref.startsWith("refs/heads/")) local.add(ref.slice("refs/heads/".length));
    else if (remotePrefix && ref.startsWith(remotePrefix) && !nested.some((prefix) => ref.startsWith(prefix))) {
      const name = ref.slice(remotePrefix.length);
      if (name !== "HEAD") remote.add(name);
    }
  }
  const exactLocal = local.has(input.branch);
  for (const attached of input.worktreeBranches) if (attached?.startsWith("refs/heads/")) local.add(attached.slice("refs/heads/".length));
  const localAlias = findCaseAlias(input.branch, local);
  const remoteAlias = localAlias || exactLocal ? null : findCaseAlias(input.branch, remote);
  const alias = localAlias ?? remoteAlias;
  if (!alias) return;
  const existing = remoteAlias ? `${input.remote}/${alias.existing}` : alias.existing;
  const how = alias.requestedPrefix.toLowerCase() === alias.existingPrefix.toLowerCase() ? "letter case" : "letter case or Unicode normalization";
  const fullName = alias.requestedPrefix === input.branch && alias.existingPrefix === alias.existing;
  const where = fullName
    ? `differs from existing branch ${existing} only in ${how}`
    : `has leading directory ${alias.requestedPrefix}, which existing branch ${existing} spells ${alias.existingPrefix}`;
  const respelled = alias.existingPrefix + input.branch.slice(alias.requestedPrefix.length);
  throw new GroveError({
    kind: "refused-conflict",
    what: `Branch ${input.branch} ${where}`,
    why: "this repository's ref store is on a case-insensitive volume, where Git stores names that differ only in case as one ref",
    remedy: `Use the existing spelling ${respelled} (${input.hint(respelled)}), or choose a name that differs by more than ${how}.`,
    detail: { repositoryId: input.repositoryId, branch: input.branch, existing },
  });
}
