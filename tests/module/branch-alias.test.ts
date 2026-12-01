import { test } from "node:test";
import assert from "node:assert/strict";
import { branchFoldLockKey, findCaseAlias } from "../../src/git/branch-alias.ts";
import { buildCreationOperationPlan } from "../../src/model/plan.ts";

test("V3CAB-02: byte-identical and unrelated names are not case aliases", () => {
  assert.equal(findCaseAlias("ABC", ["ABC", "main", "abcd", "AB/C"]), null);
  assert.equal(findCaseAlias("topic/x", ["topic/y", "other/x"]), null);
  assert.equal(findCaseAlias("XY/one", ["XY/two", "XY"]), null);
});

test("V3CAB-02: full-name, leading-directory, and normalization variants are case aliases", () => {
  assert.deepEqual(findCaseAlias("abc", ["main", "ABC"]), { existing: "ABC", requestedPrefix: "abc", existingPrefix: "ABC" });
  assert.deepEqual(findCaseAlias("xy/two", ["XY/one"]), { existing: "XY/one", requestedPrefix: "xy", existingPrefix: "XY" });
  assert.deepEqual(findCaseAlias("topic/x", ["topic/X"]), { existing: "topic/X", requestedPrefix: "topic/x", existingPrefix: "topic/X" });
  // A file ABC and a requested directory abc/ collide on the same name.
  assert.deepEqual(findCaseAlias("abc/two", ["ABC"]), { existing: "ABC", requestedPrefix: "abc", existingPrefix: "ABC" });
  assert.equal(findCaseAlias("café", ["café"])?.existing, "café");
});

test("V3CAB-03: the fold lock is never recorded in an operation's durable target locks", () => {
  const plan = buildCreationOperationPlan("tree-add", { grove: "g" }, [{ repositoryId: "r1", repositoryAlias: "alpha", commonGitDir: "/repo", grove: "g", tree: "t", path: "/w/t", branch: "feature/one", oid: "a".repeat(40), mode: "new", upstream: null, sourceRevision: "main", upstreamOid: null }]);
  assert.equal(plan.targetLocks.includes(branchFoldLockKey("r1", "feature/one")), false);
  assert.equal(branchFoldLockKey("r1", "XY/one"), branchFoldLockKey("r1", "xy/two"));
});

test("V3CAB-06: Greek sigma variants fold together", () => {
  assert.equal(findCaseAlias("\u03c2", ["\u03a3"])?.existing, "\u03a3");
  assert.equal(findCaseAlias("\u03c3", ["\u03c2"])?.existing, "\u03c2");
  assert.equal(branchFoldLockKey("r", "\u03a3"), branchFoldLockKey("r", "\u03c2"));
});
