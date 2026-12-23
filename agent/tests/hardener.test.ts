import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPrompt,
  parseChangedFiles,
  parseTirionOutput,
} from "../src/agents/hardener.js";
import { resolveBinary } from "../src/exec.js";

test("parseTirionOutput reads the last JSON line", () => {
  const stdout = [
    "working...",
    '{"exit_code":3}',
    '{"exit_code":0,"usage":{"session":{"input_tokens":10,"output_tokens":2}}}',
    "",
  ].join("\n");
  assert.deepEqual(parseTirionOutput(stdout), {
    exitCode: 0,
    tokens: { input: 10, output: 2 },
  });
  assert.deepEqual(parseTirionOutput("no result"), {
    exitCode: 1,
    tokens: { input: 0, output: 0 },
  });
});

test("parseChangedFiles handles edits, new files and renames", () => {
  assert.deepEqual(
    parseChangedFiles(" M a/Dockerfile\n?? b.txt\nR  old.ts -> new.ts\n"),
    ["a/Dockerfile", "b.txt", "new.ts"],
  );
  assert.deepEqual(parseChangedFiles(""), []);
});

test("buildPrompt limits the worker to one Dockerfile", () => {
  const prompt = buildPrompt(
    {
      name: "svc",
      path: "services/svc",
      port: 1,
      runtime: "node",
      healthPath: "/health",
    },
    "alpine_nonroot",
  );
  assert.match(prompt, /Only edit services\/svc\/Dockerfile/);
  assert.match(prompt, /alpine_nonroot/);
});

test("resolveBinary prefers system directories", () => {
  assert.equal(
    resolveBinary("git", (file) => file === "/usr/bin/git"),
    "/usr/bin/git",
  );
  assert.equal(
    resolveBinary("missing", () => false),
    "/usr/local/bin/missing",
  );
});
