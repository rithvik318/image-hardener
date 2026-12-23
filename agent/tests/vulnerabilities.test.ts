import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeConsensus,
  type Finding,
  parseGrype,
  parseTrivy,
} from "../src/vulnerabilities.js";

const finding = (
  id: string,
  severity: Finding["severity"] = "HIGH",
  aliases: string[] = [],
): Finding => ({ id, severity, aliases });

test("parseTrivy adds up severities over all results", () => {
  const scan = parseTrivy({
    Results: [
      {
        Vulnerabilities: [
          { VulnerabilityID: "CVE-1", Severity: "CRITICAL" },
          { VulnerabilityID: "CVE-2", Severity: "HIGH" },
          { VulnerabilityID: "CVE-3", Severity: "low" },
        ],
      },
      {
        Vulnerabilities: [
          { VulnerabilityID: "CVE-4", Severity: "HIGH" },
          { VulnerabilityID: "CVE-5" },
        ],
      },
      {},
    ],
  });
  assert.deepEqual(scan.counts, {
    CRITICAL: 1,
    HIGH: 2,
    MEDIUM: 0,
    LOW: 1,
    UNKNOWN: 1,
  });
  assert.equal(scan.criticalHigh, 3);
});

test("parseTrivy accepts a report without results", () => {
  assert.equal(parseTrivy({}).criticalHigh, 0);
});

test("parseTrivy lists packages under their OSV ecosystem", () => {
  const debian = parseTrivy({
    Metadata: { OS: { Family: "debian", Name: "12.5" } },
    Results: [
      {
        Class: "os-pkgs",
        Type: "debian",
        Packages: [
          {
            Name: "libssl3",
            SrcName: "openssl",
            SrcEpoch: 1,
            SrcVersion: "3.0.11",
            SrcRelease: "1~deb12u1",
          },
        ],
      },
      {
        Class: "lang-pkgs",
        Type: "node-pkg",
        Packages: [{ Name: "express", Version: "4.17.1" }],
      },
      { Class: "lang-pkgs", Type: "gobinary", Packages: [{ Name: "x" }] },
    ],
  });
  assert.deepEqual(debian.packages, [
    {
      ecosystem: "Debian:12",
      name: "openssl",
      version: "1:3.0.11-1~deb12u1",
    },
    { ecosystem: "npm", name: "express", version: "4.17.1" },
  ]);

  const alpine = parseTrivy({
    Metadata: { OS: { Family: "alpine", Name: "3.21.3" } },
    Results: [
      {
        Class: "os-pkgs",
        Packages: [{ Name: "musl", SrcVersion: "1.2.5-r9" }],
      },
    ],
  });
  assert.deepEqual(alpine.packages, [
    { ecosystem: "Alpine:v3.21", name: "musl", version: "1.2.5-r9" },
  ]);
});

test("parseTrivy leaves out OS packages OSV has no ecosystem for", () => {
  const scan = parseTrivy({
    Metadata: { OS: { Family: "photon", Name: "5.0" } },
    Results: [{ Class: "os-pkgs", Packages: [{ Name: "bash" }] }],
  });
  assert.deepEqual(scan.packages, []);
});

test("parseGrype keeps related ids as aliases", () => {
  const [match] = parseGrype({
    matches: [
      {
        vulnerability: { id: "GHSA-1", severity: "Critical" },
        relatedVulnerabilities: [{ id: "CVE-1" }],
      },
    ],
  });
  assert.deepEqual(match, finding("GHSA-1", "CRITICAL", ["CVE-1"]));
  assert.deepEqual(parseGrype({}), []);
});

test("computeConsensus counts how many scanners know each finding", () => {
  const buckets = computeConsensus(
    [finding("CVE-1"), finding("CVE-2"), finding("CVE-9", "LOW")],
    [finding("GHSA-1", "HIGH", ["CVE-1"]), finding("CVE-3", "CRITICAL")],
    ["GHSA-1", "DEBIAN-CVE-2", "CVE-only-osv"],
  );
  assert.deepEqual(buckets, { "3/3": 1, "2/3": 1, "1/3": 1 });
});
