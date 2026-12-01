import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { branchFoldLockKey, findCaseAlias, withVolumeComparison } from "../../src/git/branch-alias.ts";
import { buildCreationOperationPlan } from "../../src/model/plan.ts";
import { tempDir } from "../testkit/tmp.ts";

/** Answer alias questions with this Mac's temporary volume, or skip when it does not fold names. */
function onVolume(t: TestContext, branch: string, names: string[]): ReturnType<typeof findCaseAlias> | undefined {
  const root = tempDir("branch-alias");
  mkdirSync(join(root, "HEAD"));
  let folding = true;
  try { mkdirSync(join(root, "head")); folding = false; } catch { /* the volume folds */ }
  if (!folding) { t.skip("temporary volume is case-sensitive"); return undefined; }
  return withVolumeComparison(root, [root], branch, (same) => findCaseAlias(branch, names, same));
}

test("V3CAB-02: byte-identical and unrelated names are not case aliases", (t) => {
  for (const [branch, names] of [["ABC", ["ABC", "main", "abcd", "AB/C"]], ["topic/x", ["topic/y", "other/x"]], ["XY/one", ["XY/two", "XY"]]] as const) {
    const found = onVolume(t, branch, [...names]);
    if (found === undefined) return;
    assert.equal(found, null, `${branch} vs ${names.join(", ")}`);
  }
});

test("V3CAB-02: full-name, leading-directory, and normalization variants are case aliases", (t) => {
  const full = onVolume(t, "abc", ["main", "ABC"]);
  if (full === undefined) return;
  assert.deepEqual(full, { existing: "ABC", requestedPrefix: "abc", existingPrefix: "ABC" });
  assert.deepEqual(onVolume(t, "xy/two", ["XY/one"]), { existing: "XY/one", requestedPrefix: "xy", existingPrefix: "XY" });
  assert.deepEqual(onVolume(t, "abc/two", ["ABC"]), { existing: "ABC", requestedPrefix: "abc", existingPrefix: "ABC" });
  assert.equal(onVolume(t, "café", ["café"])?.existing, "café");
});

test("V3CAB-03: the fold lock is never recorded in an operation's durable target locks", () => {
  const plan = buildCreationOperationPlan("tree-add", { grove: "g" }, [{ repositoryId: "r1", repositoryAlias: "alpha", commonGitDir: "/repo", grove: "g", tree: "t", path: "/w/t", branch: "feature/one", oid: "a".repeat(40), mode: "new", upstream: null, sourceRevision: "main", upstreamOid: null }]);
  assert.equal(plan.targetLocks.includes(branchFoldLockKey("r1", "feature/one")), false);
  assert.equal(branchFoldLockKey("r1", "XY/one"), branchFoldLockKey("r1", "xy/two"));
});

test("V3CAB-06: Greek sigma variants fold together", (t) => {
  const found = onVolume(t, "ς", ["Σ"]);
  if (found === undefined) return;
  assert.equal(found?.existing, "Σ");
  assert.equal(branchFoldLockKey("r", "Σ"), branchFoldLockKey("r", "ς"));
});

test("V3CAB-07: the volume decides: sharp S variants are aliases, dotless i is not an alias of i", (t) => {
  const sharp = onVolume(t, "ß", ["ẞ"]);
  if (sharp === undefined) return;
  assert.equal(sharp?.existing, "ẞ");
  assert.equal(onVolume(t, "ı", ["i", "I"]), null);
  assert.equal(branchFoldLockKey("r", "ß"), branchFoldLockKey("r", "ẞ"));
});

test("V3CAB-10: with no probe on the ref store's volume Grove refuses when unsure", () => {
  const root = tempDir("branch-alias-unsure");
  const broad = (branch: string, names: string[]) => withVolumeComparison(root, [], branch, (same) => findCaseAlias(branch, names, same));
  assert.equal(broad("\u00df", ["\u1e9e"])?.existing, "\u1e9e");
  assert.equal(broad("stra\u00dfe", ["strasse"])?.existing, "strasse");
  assert.equal(broad("caf\u00e9", ["cafe"])?.existing, "cafe");
  assert.equal(broad("abc", ["ABC"])?.existing, "ABC");
  assert.equal(broad("abc", ["abd", "ab/c"]), null);
});

test("V3CAB-11: only Grove's own abandoned probes are swept", (t) => {
  const root = tempDir("branch-alias-sweep");
  mkdirSync(join(root, "HEAD"));
  try { mkdirSync(join(root, "head")); t.skip("temporary volume is case-sensitive"); return; } catch { /* folds */ }
  const dead = spawnSync("true").pid!;
  const probe = (name: string, marker: object | null, extra?: string) => {
    const path = join(root, name);
    mkdirSync(join(path, "0", "x"), { recursive: true });
    if (marker) writeFileSync(join(path, ".grove-case-probe"), JSON.stringify(marker));
    if (extra) writeFileSync(join(path, extra), "user notes");
    const old = new Date(Date.now() - 60 * 60 * 1000);
    utimesSync(path, old, old);
    return path;
  };
  const abandoned = probe("grove-case-probe-abandoned", { magic: "grove-case-probe v1", pid: dead });
  const live = probe("grove-case-probe-live", { magic: "grove-case-probe v1", pid: process.pid });
  const unmarked = probe("grove-case-probe-notes", null, "notes.txt");
  const foreign = probe("grove-case-probe-mixed", { magic: "grove-case-probe v1", pid: dead }, "notes.txt");
  const fresh = join(root, "grove-case-probe-fresh");
  mkdirSync(fresh);
  writeFileSync(join(fresh, ".grove-case-probe"), JSON.stringify({ magic: "grove-case-probe v1", pid: dead }));
  withVolumeComparison(root, [root], "abc", (same) => findCaseAlias("abc", ["ABC"], same));
  assert.equal(existsSync(abandoned), false);
  for (const kept of [live, unmarked, foreign, fresh]) assert.equal(existsSync(kept), true, kept);
});

test("V3CAB-13: an unanswerable probe and HFS+-ignorable characters are treated as uncertain, so refused", (t) => {
  const long = onVolume(t, "A".repeat(300), ["a".repeat(300)]);
  if (long === undefined) return;
  assert.equal(long?.existing, "a".repeat(300));
  const root = tempDir("branch-alias-ignorable");
  const broad = withVolumeComparison(root, [], "\u0645\u06cc\u200c\u0631\u0648\u0645", (same) => findCaseAlias("\u0645\u06cc\u200c\u0631\u0648\u0645", ["\u0645\u06cc\u0631\u0648\u0645"], same));
  assert.equal(broad?.existing, "\u0645\u06cc\u0631\u0648\u0645");
});

test("V3CAB-14: without a probe on the ref store's volume any non-ASCII letter may fold onto another, and every creation in a repository shares one run-time lock", () => {
  const root = tempDir("branch-alias-crude");
  const crude = (branch: string, names: string[]) => withVolumeComparison(root, [], branch, (same) => findCaseAlias(branch, names, same));
  assert.equal(crude("t\u10d0t", ["t\u10a0t"])?.existing, "t\u10a0t");
  assert.equal(crude("abc", ["abd"]), null);
  assert.equal(branchFoldLockKey("r", "t\u10d0t"), branchFoldLockKey("r", "t\u10a0t"));
  assert.equal(branchFoldLockKey("r", "anything"), branchFoldLockKey("r", "else/entirely"));
  assert.notEqual(branchFoldLockKey("r", "a"), branchFoldLockKey("s", "a"));
});

test("V3CAB-15: a probe that cannot be initialized falls back to the next root or the uncertainty rule, and a marked probe with nested content is kept", (t) => {
  const root = tempDir("branch-alias-init");
  mkdirSync(join(root, "HEAD"));
  try { mkdirSync(join(root, "head")); t.skip("temporary volume is case-sensitive"); return; } catch { /* folds */ }
  const locked = join(root, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o500);
  try {
    assert.equal(withVolumeComparison(root, [locked, root], "topic", (same) => findCaseAlias("topic", ["TOPIC"], same))?.existing, "TOPIC");
    assert.equal(withVolumeComparison(root, [locked], "topic", (same) => findCaseAlias("topic", ["TOPIC"], same))?.existing, "TOPIC");
  } finally {
    chmodSync(locked, 0o700);
  }
  const dead = spawnSync("true").pid!;
  const nested = join(root, "grove-case-probe-nested");
  mkdirSync(join(nested, "0", "x"), { recursive: true });
  writeFileSync(join(nested, ".grove-case-probe"), JSON.stringify({ magic: "grove-case-probe v1", pid: dead }));
  writeFileSync(join(nested, "0", "x", "notes.txt"), "user notes");
  const old = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(nested, old, old);
  withVolumeComparison(root, [root], "abc", (same) => findCaseAlias("abc", ["ABC"], same));
  assert.equal(existsSync(join(nested, "0", "x", "notes.txt")), true);
});
