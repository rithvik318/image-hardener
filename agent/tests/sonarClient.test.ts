import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fetchSonarStatus,
  parseIssues,
  parseQualityGate,
} from "../src/sonarClient.js";
import { fakeFetch, json } from "./helpers.js";

const project = { host: "https://sonar.example", projectKey: "demo" };
const gate = {
  projectStatus: {
    status: "ERROR",
    conditions: [
      { status: "ERROR", metricKey: "new_security_rating" },
      { status: "OK", metricKey: "new_coverage" },
    ],
  },
};
const issues = {
  total: 1,
  issues: [
    {
      key: "k1",
      rule: "typescript:S4036",
      severity: "MINOR",
      message: "Fix PATH",
      component: "demo:agent/src/cli.ts",
      line: 32,
    },
  ],
};

test("fetchSonarStatus combines the gate and the open issues", async () => {
  const { request, calls } = fakeFetch((url) =>
    json(url.pathname.includes("qualitygates") ? gate : issues),
  );
  const status = await fetchSonarStatus({ ...project, token: "t" }, request);
  assert.deepEqual(status, {
    projectKey: "demo",
    qualityGate: "ERROR",
    failedConditions: ["new_security_rating"],
    openIssues: 1,
    issues: [
      {
        key: "k1",
        rule: "typescript:S4036",
        severity: "MINOR",
        message: "Fix PATH",
        location: "agent/src/cli.ts:32",
      },
    ],
  });
  assert.deepEqual(calls.map((call) => call.url.href).sort(), [
    "https://sonar.example/api/issues/search?componentKeys=demo&resolved=false&ps=100",
    "https://sonar.example/api/qualitygates/project_status?projectKey=demo",
  ]);
  assert.deepEqual(calls[0].init?.headers, { Authorization: "Bearer t" });
});

test("fetchSonarStatus sends no credentials without a token", async () => {
  const { request, calls } = fakeFetch((url) =>
    json(url.pathname.includes("qualitygates") ? gate : { total: 0 }),
  );
  const status = await fetchSonarStatus(project, request);
  assert.equal(status.openIssues, 0);
  assert.deepEqual(calls[0].init?.headers, {});
});

test("fetchSonarStatus reports HTTP errors", async () => {
  const { request } = fakeFetch(() => json({}, 503));
  await assert.rejects(fetchSonarStatus(project, request), /returned 503/);
});

test("unexpected responses are errors, never a passing gate", () => {
  assert.throws(() => parseQualityGate({}), /projectStatus/);
  assert.throws(() => parseIssues({}), /total/);
});

test("an issue without a line points at its file", () => {
  const [issue] = parseIssues({
    total: 1,
    issues: [{ ...issues.issues[0], line: undefined }],
  }).issues;
  assert.equal(issue.location, "agent/src/cli.ts");
});
