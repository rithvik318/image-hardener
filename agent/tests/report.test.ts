import assert from "node:assert/strict";
import { test } from "node:test";
import {
  renderHtml,
  renderMarkdown,
  type ReportInput,
} from "../src/agents/reporter.js";
import type { ServiceResult } from "../src/results.js";
import { buildSummary } from "../src/summary.js";

const finalized: ServiceResult = {
  service: "svc-orders-node",
  status: "finalized",
  verdict: "passed",
  reason: "Built",
  strategy: "distroless_nonroot",
  sizeMbBefore: 400,
  candidateSizeMb: 50,
  cveBefore: 3000,
  cveAfter: 70,
  consensus: { "3/3": 40, "2/3": 20, "1/3": 10 },
  tokens: 100,
  packages: [],
};
const quarantined: ServiceResult = {
  service: "svc-auth-py",
  status: "quarantined",
  verdict: "health_failed",
  reason: "Health check failed (timeout)",
  strategy: "multi_stage_slim_nonroot",
  sizeMbBefore: 300,
  candidateSizeMb: 40,
  cveBefore: 900,
  tokens: 50,
  packages: [],
};
const input: ReportInput = {
  commitSha: "abc",
  cycle: 1,
  results: [finalized, quarantined],
  sonar: {
    projectKey: "demo",
    qualityGate: "ERROR",
    failedConditions: ["new_coverage"],
    openIssues: 1,
    issues: [
      {
        key: "k",
        rule: "typescript:S1",
        severity: "MAJOR",
        message: "Use <T> | null",
        location: "a.ts:1",
      },
    ],
  },
  sweeps: [
    {
      cycle: 1,
      headSha: "abc",
      osvStatus: "ok",
      osvPackages: 5,
      osvAdvisories: 3,
      newAdvisories: ["GHSA-9"],
    },
  ],
};

test("buildSummary fills the verification and consensus buckets", () => {
  const second = { ...finalized, consensus: { "3/3": 2, "2/3": 0, "1/3": 1 } };
  const summary = buildSummary([finalized, second, quarantined], undefined);
  assert.equal(summary.finalized, 2);
  assert.equal(summary.quarantined, 1);
  assert.equal(summary.verdicts.passed, 2);
  assert.equal(summary.verdicts.health_failed, 1);
  assert.deepEqual(summary.consensus, { "3/3": 42, "2/3": 20, "1/3": 11 });
  assert.equal(summary.consensusServices, 2);
  assert.equal(summary.tokens, 250);
});

test("buildSummary counts savings for finalized services only", () => {
  const { size, cves } = buildSummary([finalized, quarantined], undefined);
  assert.deepEqual(size, { before: 400, after: 50 });
  assert.deepEqual(cves, { before: 3000, after: 70 });
});

test("open work becomes follow-up tasks", () => {
  const { followUps } = buildSummary(input.results, input.sonar, input.sweeps);
  assert.deepEqual(followUps, [
    "Investigate svc-auth-py: Health check failed (timeout)",
    "Fix the SonarQube Cloud quality gate (ERROR): new_coverage",
    "Resolve SonarQube MAJOR typescript:S1 at a.ts:1: Use <T> | null",
    "Review new OSV advisory GHSA-9",
  ]);
  assert.match(buildSummary([], undefined).followUps[0], /could not be read/);
});

test("the Markdown report shows results, quarantine and follow-ups", () => {
  const report = renderMarkdown(input);
  assert.match(report, /\| svc-orders-node \| finalized \|/);
  assert.match(report, /300 MB → 40 MB \| 900 → not measured/);
  assert.match(report, /## Quarantine log\n\n- svc-auth-py \(health_failed\)/);
  assert.match(report, /3\/3 40, 2\/3 20, 1\/3 10/);
  assert.match(report, /quality gate ERROR, 1 open issue/);
});

test("a report without results says so", () => {
  const report = renderMarkdown({
    ...input,
    results: [{ ...quarantined, sizeMbBefore: undefined }],
    sonar: undefined,
  });
  assert.match(report, /status could not be read/);
  assert.match(report, /no candidate was compared/);
  assert.match(report, /\| not measured \|/);
});

test("the HTML report escapes text from other tools", () => {
  const report = renderHtml(input);
  assert.match(report, /Use &lt;T&gt; \| null/);
  assert.doesNotMatch(report, /<T>/);
});
