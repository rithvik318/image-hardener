import assert from "node:assert/strict";
import { test } from "node:test";
import { buildOsvBatches, OSV_BATCH_LIMIT, queryOsv } from "../src/osv.js";
import { fakeFetch, json } from "./helpers.js";

const express = { ecosystem: "npm", name: "express", version: "4.17.1" };

test("an empty inventory sends no request", async () => {
  const { request, calls } = fakeFetch(() => json({}));
  for (const packages of [[], [{ ...express, version: "" }]]) {
    assert.deepEqual(buildOsvBatches(packages), []);
    const result = await queryOsv(packages, request);
    assert.equal(result.status, "skipped_no_packages");
  }
  assert.equal(calls.length, 0);
});

test("buildOsvBatches writes valid queries without duplicates", () => {
  assert.deepEqual(buildOsvBatches([express, { ...express }]), [
    {
      queries: [
        {
          package: { ecosystem: "npm", name: "express" },
          version: "4.17.1",
        },
      ],
    },
  ]);
});

test("buildOsvBatches respects the batch limit", () => {
  const packages = Array.from({ length: OSV_BATCH_LIMIT + 1 }, (_, index) => ({
    ...express,
    version: `1.0.${index}`,
  }));
  const sizes = buildOsvBatches(packages).map((batch) => batch.queries.length);
  assert.deepEqual(sizes, [OSV_BATCH_LIMIT, 1]);
});

test("queryOsv posts the batch and collects distinct advisories", async () => {
  const { request, calls } = fakeFetch(() =>
    json({
      results: [{ vulns: [{ id: "GHSA-1" }, { id: "GHSA-1" }] }, {}],
    }),
  );
  const result = await queryOsv([express], request);
  assert.deepEqual(result, {
    status: "ok",
    packages: 1,
    advisories: ["GHSA-1"],
  });
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(
    JSON.parse(String(calls[0].init?.body)).queries[0].package.name,
    "express",
  );
});

test("queryOsv follows result pages", async () => {
  const { request, calls } = fakeFetch((_, init) => {
    const [query] = JSON.parse(String(init?.body)).queries;
    return json({
      results: [
        query.page_token
          ? { vulns: [{ id: "GHSA-2" }] }
          : { vulns: [{ id: "GHSA-1" }], next_page_token: "p2" },
      ],
    });
  });
  const result = await queryOsv([express], request);
  assert.deepEqual(result.advisories, ["GHSA-1", "GHSA-2"]);
  assert.equal(calls.length, 2);
});

test("queryOsv reports a failed request", async () => {
  const { request } = fakeFetch(() => json({}, 400));
  const result = await queryOsv([express], request);
  assert.equal(result.status, "error");
  assert.match(result.error ?? "", /400/);
});
