import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseStrategy } from "../src/agents/strategy.js";
import {
  decide,
  type Evidence,
  summarizeError,
} from "../src/agents/verifier.js";

const passing: Evidence = { changed: true, inScope: true, healthy: true };

test("a candidate that passes every check is finalized", () => {
  assert.equal(decide(passing).status, "finalized");
});

test("svc-auth-py: a /health timeout sends the candidate to quarantine", () => {
  const decision = decide({
    changed: true,
    inScope: true,
    healthy: false,
    healthDetail: "timeout",
  });
  assert.deepEqual(decision, {
    status: "quarantined",
    verdict: "health_failed",
    reason: "Health check failed (timeout)",
  });
});

const failures: [Partial<Evidence>, string][] = [
  [{ inScope: false }, "out_of_scope"],
  [{ changed: false }, "no_change"],
  [{ buildError: "ERROR: no such stage" }, "build_failed"],
  [{ startError: "docker: port in use" }, "start_failed"],
  [{ healthy: undefined }, "health_failed"],
  [{ scanError: "trivy timed out" }, "scan_failed"],
];
for (const [evidence, verdict] of failures) {
  test(`${verdict} is quarantined`, () => {
    const decision = decide({ ...passing, ...evidence });
    assert.equal(decision.status, "quarantined");
    assert.equal(decision.verdict, verdict);
  });
}

test("the first failed check gives the verdict", () => {
  const decision = decide({
    changed: true,
    inScope: false,
    buildError: "ERROR: failed",
  });
  assert.equal(decision.verdict, "out_of_scope");
});

test("summarizeError finds the Docker error in a long log", () => {
  const error = new Error("Command failed\n#1 load\nERROR: bad stage\nmore");
  assert.equal(summarizeError(error), "ERROR: bad stage");
  assert.equal(summarizeError("plain"), "plain");
  assert.equal(summarizeError(new Error("")), "Unknown error");
});

test("chooseStrategy skips strategies that already failed", () => {
  const node = { name: "svc-orders-node", runtime: "node" };
  assert.equal(chooseStrategy(node, []), "distroless_nonroot");
  assert.equal(
    chooseStrategy(node, ["distroless_nonroot"]),
    "multi_stage_slim_nonroot",
  );
  const python = { name: "svc-auth-py", runtime: "python" };
  assert.equal(chooseStrategy(python, []), "multi_stage_slim_nonroot");
  assert.equal(
    chooseStrategy(python, [
      "multi_stage_slim_nonroot",
      "alpine_nonroot",
      "distroless_nonroot",
    ]),
    undefined,
  );
});
