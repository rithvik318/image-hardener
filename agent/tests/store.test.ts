import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { hasReached, isTerminal, Store } from "../src/store.js";
import { tempDir, testLogger } from "./helpers.js";

test("a new process resumes the unfinished run at its last checkpoint", (t) => {
  const dir = tempDir(t);
  const before = new Store(dir, testLogger(dir));
  assert.deepEqual(before.openRun("abc"), {
    cycle: 1,
    resumed: false,
    sweepsDone: 0,
  });
  before.setStep("svc", "abc", 1, "scanned");
  before.setStep("svc", "abc", 1, "patched");
  before.recordSweep("abc", 1, 2);
  before.close();

  const after = new Store(dir, testLogger(dir));
  t.after(() => after.close());
  assert.deepEqual(after.openRun("abc"), {
    cycle: 1,
    resumed: true,
    sweepsDone: 2,
  });
  assert.equal(after.getStep("svc", "abc", 1), "patched");
  assert.equal(after.getStep("other", "abc", 1), "pending");
});

test("a finished run is followed by a new cycle", (t) => {
  const dir = tempDir(t);
  const store = new Store(dir, testLogger(dir));
  t.after(() => store.close());
  assert.equal(store.latestCycle("abc"), undefined);
  store.openRun("abc");
  store.finishRun("abc", 1);
  assert.equal(store.openRun("abc").cycle, 2);
  assert.equal(store.openRun("other").cycle, 1);
  assert.equal(store.latestCycle("abc"), 2);
});

test("state.json mirrors the database", (t) => {
  const dir = tempDir(t);
  const store = new Store(dir, testLogger(dir));
  t.after(() => store.close());
  store.setStep("svc", "abc", 1, "finalized");
  const mirrored = JSON.parse(
    fs.readFileSync(path.join(dir, "state.json"), "utf8"),
  );
  assert.deepEqual(mirrored, store.all());
  assert.equal(mirrored[0].step, "finalized");
});

test("step order", () => {
  assert.ok(hasReached("patched", "scanned"));
  assert.ok(!hasReached("scanned", "patched"));
  assert.ok(hasReached("quarantined", "patched"));
  assert.ok(isTerminal("quarantined"));
  assert.ok(!isTerminal("rescanned"));
});
