import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setUp } from "./fakeShift.js";
import { tempDir } from "./helpers.js";

test("the four agents hand a service over in order and finalize it", async (t) => {
  const { config, web, open, log } = setUp(tempDir(t), 3);
  const shift = await open();
  const summary = await shift.run();
  assert.equal(summary.finalized, 1);
  assert.deepEqual(summary.cves, { before: 5, after: 2 });
  assert.deepEqual(summary.consensus, { "3/3": 1, "2/3": 0, "1/3": 1 });
  assert.equal(summary.tokens, 1000);

  const handoffs = [...log().matchAll(/Handoff (\w+) -> (\w+)/g)].map(
    ([, from, to]) => [from, to],
  );
  assert.deepEqual(handoffs, [
    ["ScannerAgent", "HardenerAgent"],
    ["HardenerAgent", "VerifierAgent"],
    ["VerifierAgent", "ReporterAgent"],
  ]);
  const osvBodies = web.calls
    .filter((call) => call.url.host === "api.osv.dev")
    .map((call) => JSON.parse(String(call.init?.body)));
  assert.equal(osvBodies.length, 3);
  assert.ok(osvBodies.every((body) => body.queries.length === 1));

  const patch = path.join(
    config.runsDir,
    "patches",
    "svc-auth-py-run1.patch",
  );
  assert.equal(fs.readFileSync(patch, "utf8"), "diff from svc-auth-py\n");
  assert.equal(shift.status()[0].step, "finalized");
  const again = await shift.reportOnly();
  assert.deepEqual(again, summary);
  await shift.close();
});

test("svc-auth-py: a /health timeout keeps the baseline and is remembered", async (t) => {
  const { machine, open, log } = setUp(tempDir(t));
  machine.healthy = false;
  const first = await open();
  const summary = await first.run();
  assert.equal(summary.quarantined, 1);
  assert.equal(summary.verdicts.health_failed, 1);
  assert.deepEqual(summary.size, { before: 0, after: 0 });
  assert.equal(machine.count("docker rm --force"), 1);
  await first.close();

  // The next run must not repeat the strategy that failed.
  const second = await open();
  await second.run();
  await second.close();
  assert.match(log(), /"strategy":"alpine_nonroot"/);
});

test("a shift killed at the build resumes there with its patch", async (t) => {
  const root = tempDir(t);
  const child = spawnSync(
    process.execPath,
    ["--import", "tsx", path.join(import.meta.dirname, "killedShift.ts"), root],
    { encoding: "utf8" },
  );
  assert.equal(child.signal, "SIGKILL", child.stderr);

  const { machine, open, log } = setUp(root);
  const shift = await open();
  assert.equal(shift.status()[0].step, "patched");
  const summary = await shift.run();
  await shift.close();
  assert.equal(summary.finalized, 1);
  assert.equal(summary.tokens, 1000);
  assert.deepEqual(summary.cves, { before: 5, after: 2 });
  // The baseline scan and the Tirion run are not repeated.
  assert.equal(machine.count("tirion"), 0);
  assert.equal(machine.count(":baseline"), 0);
  assert.match(log(), /Shift resumed/);
  assert.match(log(), /Resumed: baseline read from Omega memory/);
  assert.match(log(), /Resumed: patch read from Omega memory/);
});

test("a failing agent quarantines the service instead of ending the shift", async (t) => {
  const { machine, open } = setUp(tempDir(t));
  machine.failAt = "trivy image";
  const shift = await open();
  const summary = await shift.run();
  await shift.close();
  assert.equal(summary.verdicts.agent_error, 1);
  assert.match(summary.followUps[0], /Investigate svc-auth-py: ERROR: out of disk/);
});
