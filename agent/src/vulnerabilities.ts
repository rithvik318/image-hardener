import type { PackageVersion } from "./osv.js";

export const SEVERITIES = [
  "CRITICAL",
  "HIGH",
  "MEDIUM",
  "LOW",
  "UNKNOWN",
] as const;
export type Severity = (typeof SEVERITIES)[number];
export type SeverityCounts = Record<Severity, number>;

export interface Finding {
  id: string;
  severity: Severity;
  /** Other names for the same vulnerability, such as its CVE or GHSA id. */
  aliases: string[];
}

export interface TrivyScan {
  findings: Finding[];
  counts: SeverityCounts;
  /** Critical and high findings, the number every report uses. */
  criticalHigh: number;
  packages: PackageVersion[];
}

/** How many of the three scanners know each critical or high vulnerability. */
export type ConsensusBuckets = Record<"3/3" | "2/3" | "1/3", number>;

interface TrivyPackage {
  Name?: string;
  Version?: string;
  Release?: string;
  Epoch?: number;
  SrcName?: string;
  SrcVersion?: string;
  SrcRelease?: string;
  SrcEpoch?: number;
}

export interface TrivyReport {
  Metadata?: { OS?: { Family?: string; Name?: string } };
  Results?: {
    Class?: string;
    Type?: string;
    Packages?: TrivyPackage[];
    Vulnerabilities?: {
      VulnerabilityID: string;
      Severity?: string;
      VendorIDs?: string[];
    }[];
  }[];
}

export interface GrypeReport {
  matches?: {
    vulnerability: { id: string; severity?: string };
    relatedVulnerabilities?: { id: string }[];
  }[];
}

const LANGUAGE_ECOSYSTEMS: Record<string, string> = {
  "node-pkg": "npm",
  npm: "npm",
  "python-pkg": "PyPI",
  pip: "PyPI",
};

function toSeverity(value: string | undefined): Severity {
  const upper = value?.toUpperCase();
  return SEVERITIES.find((severity) => severity === upper) ?? "UNKNOWN";
}

export function countSeverities(findings: readonly Finding[]): SeverityCounts {
  const counts: SeverityCounts = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
    UNKNOWN: 0,
  };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}

function osEcosystem(family = "", release = ""): string | undefined {
  const [major, minor] = release.split(".");
  if (family === "debian" && major) return `Debian:${major}`;
  if (family === "alpine" && minor) return `Alpine:v${major}.${minor}`;
  return undefined;
}

/** OSV tracks OS packages by source package, with epoch and release. */
function osPackage(item: TrivyPackage, ecosystem: string): PackageVersion {
  const epoch = item.SrcEpoch ? `${item.SrcEpoch}:` : "";
  const release = item.SrcRelease ? `-${item.SrcRelease}` : "";
  return {
    ecosystem,
    name: item.SrcName ?? item.Name ?? "",
    version: item.SrcVersion ? `${epoch}${item.SrcVersion}${release}` : "",
  };
}

export function parseTrivy(report: TrivyReport): TrivyScan {
  const os = report.Metadata?.OS;
  const results = report.Results ?? [];
  const findings = results.flatMap((result) =>
    (result.Vulnerabilities ?? []).map((vulnerability) => ({
      id: vulnerability.VulnerabilityID,
      severity: toSeverity(vulnerability.Severity),
      aliases: vulnerability.VendorIDs ?? [],
    })),
  );
  const packages = results.flatMap((result) => {
    const isOs = result.Class === "os-pkgs";
    const ecosystem = isOs
      ? osEcosystem(os?.Family, os?.Name)
      : LANGUAGE_ECOSYSTEMS[result.Type ?? ""];
    if (!ecosystem) return [];
    return (result.Packages ?? []).map((item) =>
      isOs
        ? osPackage(item, ecosystem)
        : { ecosystem, name: item.Name ?? "", version: item.Version ?? "" },
    );
  });
  const counts = countSeverities(findings);
  return {
    findings,
    counts,
    criticalHigh: counts.CRITICAL + counts.HIGH,
    packages,
  };
}

export function parseGrype(report: GrypeReport): Finding[] {
  return (report.matches ?? []).map((match) => ({
    id: match.vulnerability.id,
    severity: toSeverity(match.vulnerability.severity),
    aliases: (match.relatedVulnerabilities ?? []).map((related) => related.id),
  }));
}

/** OSV prefixes distribution records, for example `DEBIAN-CVE-2024-0727`. */
function plainId(id: string): string {
  return id.replace(/^(?:ALPINE|DEBIAN)-(?=CVE-)/, "");
}

/**
 * Compares Trivy, Grype and OSV on the critical and high vulnerabilities that
 * Trivy or Grype report. OSV batch results carry no severity, so an advisory
 * only OSV knows can't be ranked and is left out.
 */
export function computeConsensus(
  trivy: readonly Finding[],
  grype: readonly Finding[],
  osvIds: readonly string[],
): ConsensusBuckets {
  const cveByAlias = new Map<string, string>();
  for (const { id, aliases } of [...trivy, ...grype]) {
    const names = [id, ...aliases];
    const cve = names.find((name) => name.startsWith("CVE-"));
    if (cve) for (const name of names) cveByAlias.set(name, cve);
  }
  const canonical = (id: string) => {
    const plain = plainId(id);
    return cveByAlias.get(plain) ?? plain;
  };

  const scanners = [
    new Set(trivy.map((finding) => canonical(finding.id))),
    new Set(grype.map((finding) => canonical(finding.id))),
    new Set(osvIds.map(canonical)),
  ];
  const severe = new Set(
    [...trivy, ...grype]
      .filter(({ severity }) => severity === "CRITICAL" || severity === "HIGH")
      .map((finding) => canonical(finding.id)),
  );

  const buckets: ConsensusBuckets = { "3/3": 0, "2/3": 0, "1/3": 0 };
  for (const id of severe) {
    const votes = scanners.filter((scanner) => scanner.has(id)).length;
    buckets[`${votes}/3` as keyof ConsensusBuckets] += 1;
  }
  return buckets;
}
