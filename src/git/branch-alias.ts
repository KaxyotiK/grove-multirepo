/**
 * Case-aliased branch refusal (cli-surface-v3.md, the paragraph after the creation matrix;
 * `V3CAB-01`–`V3CAB-11`).
 *
 * Git's files ref backend stores `refs/heads/<branch>` as a file in the common Git directory. On a
 * case-insensitive volume `ABC` and `abc` are one file, and `XY/one` and `xy/two` share one
 * directory. Git compares branch names byte for byte when it refuses a second worktree on a branch,
 * so neither Git nor a byte-exact Grove lookup notices the alias. Grove refuses rather than guessing
 * which spelling the user meant (constitution II).
 *
 * Which spellings a volume treats as one is the volume's rule, not a string function's: APFS folds
 * `ẞ` with `ß` but keeps `ı` apart from `i`, which no JavaScript case mapping reproduces. So Grove asks
 * the ref store's own volume: it creates the requested name in a throwaway probe directory there and
 * checks whether each existing name resolves to it, and refuses when unsure if it cannot.
 */
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
 * A deliberately crude name key for when the ref store's own volume cannot be asked. Volumes disagree
 * about non-ASCII letters (HFS+ equates Georgian letters APFS keeps apart, and folds by an older
 * Unicode table), so after compatibility decomposition, stripping marks and default-ignorable code
 * points (such as U+200C, which HFS+ ignores), and mapping `ß` to `ss`, every remaining non-ASCII
 * character becomes one wildcard. ASCII letters compare case-insensitively. Any two names a volume
 * could fold together one character for one character therefore share a key; some distinct names do
 * too, which can only refuse more (constitution V: refuse when unsure).
 */
const broadKey = (name: string): string => name.normalize("NFKD").replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/[ßẞ]/g, "ss").replace(/[^\x00-\x7f]/gu, "\u0000").toLowerCase();

const PROBE_PREFIX = "grove-case-probe-";
/** Probes older than this were left by an interrupted command; live ones last milliseconds to seconds. */
const STALE_PROBE_MS = 10 * 60 * 1000;

const PROBE_MARKER = ".grove-case-probe";
const PROBE_MAGIC = "grove-case-probe v1";

/** True when a process with this PID is running (or exists but cannot be signalled). */
function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

/**
 * True when a marked directory holds exactly what a probe creates: the marker file, an empty `Q`
 * directory, and depth directories holding only empty component directories.
 */
function onlyProbeEntries(path: string): boolean {
  const isEmptyDirectory = (candidate: string): boolean => {
    const stat = lstatSync(candidate);
    return stat.isDirectory() && !stat.isSymbolicLink() && readdirSync(candidate).length === 0;
  };
  for (const name of readdirSync(path)) {
    const entry = join(path, name);
    if (name === PROBE_MARKER) { const stat = lstatSync(entry); if (!stat.isFile() || stat.isSymbolicLink()) return false; continue; }
    if (name === "Q") { if (!isEmptyDirectory(entry)) return false; continue; }
    if (!/^[0-9]+$/.test(name)) return false;
    const stat = lstatSync(entry);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    if (!readdirSync(entry).every((component) => isEmptyDirectory(join(entry, component)))) return false;
  }
  return true;
}

/**
 * Remove probe directories that an interrupted Grove command left in `root`. A directory qualifies
 * only when it carries Grove's probe marker, holds nothing but probe entries, is older than the stale
 * window, and the process that made it is no longer running; anything else under the prefix is left.
 */
function sweepStaleProbes(root: string): void {
  let entries: string[];
  try { entries = readdirSync(root); } catch { return; }
  for (const entry of entries) {
    if (!entry.startsWith(PROBE_PREFIX)) continue;
    const path = join(root, entry);
    try {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink() || Date.now() - stat.mtimeMs <= STALE_PROBE_MS) continue;
      const marker = JSON.parse(readFileSync(join(path, PROBE_MARKER), "utf8")) as { magic?: unknown; pid?: unknown };
      if (marker.magic !== PROBE_MAGIC || typeof marker.pid !== "number" || processAlive(marker.pid)) continue;
      if (!onlyProbeEntries(path)) continue;
      removeContainedDirectory(containedPath(root, path, "Cannot remove a stale case probe"));
    } catch { /* not a recognizable Grove probe, or another command removed it */ }
  }
}

/**
 * Run `fn` with a comparison answered by the ref store's own volume: a probe directory under the
 * first of `probeRoots` on the ref store's device (the workspace's `.grove/` normally is) that folds
 * names. Each component is compared on its own (`<probe>/<depth>/<component>`), so probe paths stay
 * one component long whatever the branch length, and each answer is computed once. Another volume
 * may fold differently (HFS+ and APFS disagree on `ẞ`), so when no probe can be made on the ref
 * store's device Grove refuses when unsure: names with equal broad keys count as aliases. The probe
 * is removed afterwards, and probes left by interrupted commands are swept.
 */
export function withVolumeComparison<T>(commonGitDir: string, probeRoots: readonly string[], branch: string, fn: (same: SameName) => T): T {
  const device = lstatSync(commonGitDir).dev;
  const requested = branch.split("/");
  // Shorter roots leave more of the volume's path limit for the compared component.
  const eligible = [...probeRoots].sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b)).filter((root) => { try { return lstatSync(root).dev === device; } catch { return false; } });
  for (const root of eligible) sweepStaleProbes(root);
  for (const root of eligible) {
    let probe: string;
    try { probe = mkdtempSync(join(root, PROBE_PREFIX)); } catch { continue; }
    try {
      try {
        writeFileSync(join(probe, PROBE_MARKER), JSON.stringify({ magic: PROBE_MAGIC, pid: process.pid }));
        mkdirSync(join(probe, "Q"));
      } catch { continue; }
      if (!folds(probe, "Q", "q")) continue;
      const answers = new Map<string, boolean>();
      const componentSame = (depth: number, existing: string): boolean => {
        const wanted = requested[depth]!;
        if (existing === wanted) return true;
        const key = `${depth}/${existing}`;
        let answer = answers.get(key);
        if (answer === undefined) {
          // Only a clean "no such entry" proves the names distinct; any other failure (a path too
          // long for the probe, an I/O error) is uncertainty, answered with the broad key.
          const level = join(probe, String(depth));
          let made = true;
          try { mkdirSync(join(level, wanted), { recursive: true }); } catch { made = false; }
          if (!made) answer = broadKey(wanted) === broadKey(existing);
          else {
            try { lstatSync(join(level, existing)); answer = true; }
            catch (error) { answer = (error as NodeJS.ErrnoException).code === "ENOENT" ? false : broadKey(wanted) === broadKey(existing); }
          }
          answers.set(key, answer);
        }
        return answer;
      };
      return fn((_requestedPrefix, existingPrefix) => existingPrefix.split("/").every((component, depth) => componentSame(depth, component)));
    } finally {
      removeContainedDirectory(containedPath(root, probe, "Cannot remove the temporary case probe"));
    }
  }
  return fn((requestedPrefix, existingPrefix) => {
    const want = requestedPrefix.split("/");
    const have = existingPrefix.split("/");
    return want.length === have.length && want.every((component, depth) => broadKey(component) === broadKey(have[depth]!));
  });
}

/**
 * Run-time lock shared by every branch creation in one repository. Any two branches a folding ref
 * store could alias then serialize, whatever the volume's folding table, and the in-lock recheck sees
 * the other's ref. Creations in one repository are short, so serializing them costs little. It is
 * never recorded in an operation's target locks: a pending operation on `feature/one` must not block
 * `feature/two`.
 */
export const branchFoldLockKey = (repositoryId: string, _branch: string): string => `repository:${repositoryId}:branch-create`;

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
  return withVolumeComparison(commonGitDir, [probeRoot, tmpdir()], branch, (same) => {
    const localAlias = findCaseAlias(branch, local, same);
    if (localAlias) return { ...localAlias, shown: localAlias.existing };
    if (exactLocal || !remoteNamespace) return null;
    const remoteAlias = findCaseAlias(branch, remote, same);
    return remoteAlias ? { ...remoteAlias, shown: `${remoteName}/${remoteAlias.existing}` } : null;
  });
}
