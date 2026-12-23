import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { loadConfig } from "../src/config.js";
import { tempDir } from "./helpers.js";

function repo(t: TestContext): string {
  const root = tempDir(t);
  fs.mkdirSync(path.join(root, "services"));
  fs.writeFileSync(
    path.join(root, "services", "manifest.json"),
    JSON.stringify({ services: [{ name: "a" }, { name: "b" }] }),
  );
  return root;
}

test("loadConfig uses the shift defaults", (t) => {
  const root = repo(t);
  const config = loadConfig([], {}, root);
  assert.equal(config.cycles, 10);
  assert.equal(config.intervalMin, 40);
  assert.equal(config.mode, "shift");
  assert.equal(config.runsDir, path.join(root, "agent", "runs"));
  assert.equal(config.sonar.token, undefined);
  assert.equal(config.services.length, 2);
});

test("loadConfig applies flags and environment", (t) => {
  const root = repo(t);
  const config = loadConfig(
    ["--once", "--service", "b", "--log-file", "x.log", "--report-only"],
    { SONAR_PROJECT_KEY: "demo" },
    root,
  );
  assert.equal(config.cycles, 1);
  assert.deepEqual(
    config.services.map((service) => service.name),
    ["b"],
  );
  assert.equal(config.logFile, path.join(root, "x.log"));
  assert.equal(config.mode, "report-only");
  assert.equal(config.sonar.projectKey, "demo");
  assert.equal(loadConfig(["--status"], {}, root).mode, "status");
});

test("loadConfig rejects bad input", (t) => {
  const root = repo(t);
  assert.throws(() => loadConfig(["--service", "zzz"], {}, root), /Unknown/);
  assert.throws(() => loadConfig(["--cycles", "many"], {}, root), /number/);
});
