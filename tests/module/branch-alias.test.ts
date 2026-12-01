import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync } from "node:fs";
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

test("V3CAB-11: probes left by interrupted commands are swept and a fresh one is kept", (t) => {
  const root = tempDir("branch-alias-sweep");
  mkdirSync(join(root, "HEAD"));
  try { mkdirSync(join(root, "head")); t.skip("temporary volume is case-sensitive"); return; } catch { /* folds */ }
  const stale = join(root, "grove-case-probe-stale1");
  const fresh = join(root, "grove-case-probe-fresh1");
  mkdirSync(join(stale, "names", "x"), { recursive: true });
  mkdirSync(fresh);
  const old = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(stale, old, old);
  withVolumeComparison(root, [root], "abc", (same) => findCaseAlias("abc", ["ABC"], same));
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(fresh), true);
});
