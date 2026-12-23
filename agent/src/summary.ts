import {
  type ServiceResult,
  VERDICTS,
  type Verdict,
} from "./results.js";
import type { SonarStatus } from "./sonarClient.js";
import type { ConsensusBuckets } from "./vulnerabilities.js";

export interface SweepResult {
  cycle: number;
  headSha: string;
  osvStatus: string;
  osvPackages: number;
  osvAdvisories: number;
  newAdvisories: string[];
}

export interface ShiftSummary {
  finalized: number;
  quarantined: number;
  tokens: number;
  /** Combined size and CVE change across the finalized services only. */
  size: { before: number; after: number };
  cves: { before: number; after: number };
  verdicts: Record<Verdict, number>;
  consensus: ConsensusBuckets;
  /** How many services all three scanners were compared on. */
  consensusServices: number;
  followUps: string[];
}

function buildFollowUps(
  results: readonly ServiceResult[],
  sonar: SonarStatus | undefined,
  sweeps: readonly SweepResult[],
): string[] {
  const quarantined = results
    .filter((result) => result.status === "quarantined")
    .map((result) => `Investigate ${result.service}: ${result.reason}`);
  const gate =
    sonar && sonar.qualityGate !== "OK"
      ? [
          `Fix the SonarQube Cloud quality gate (${sonar.qualityGate}): ${sonar.failedConditions.join(", ")}`,
        ]
      : [];
  const issues = (sonar?.issues ?? []).map(
    (issue) =>
      `Resolve SonarQube ${issue.severity} ${issue.rule} at ${issue.location}: ${issue.message}`,
  );
  const unread = sonar
    ? []
    : ["Check SonarQube Cloud by hand: its status could not be read"];
  const advisories = [
    ...new Set(sweeps.flatMap((sweep) => sweep.newAdvisories)),
  ].map((id) => `Review new OSV advisory ${id}`);
  return [...quarantined, ...gate, ...issues, ...unread, ...advisories];
}

export function buildSummary(
  results: readonly ServiceResult[],
  sonar: SonarStatus | undefined,
  sweeps: readonly SweepResult[] = [],
): ShiftSummary {
  const verdicts = Object.fromEntries(
    VERDICTS.map((verdict) => [verdict, 0]),
  ) as Record<Verdict, number>;
  const summary: ShiftSummary = {
    finalized: 0,
    quarantined: 0,
    tokens: 0,
    size: { before: 0, after: 0 },
    cves: { before: 0, after: 0 },
    verdicts,
    consensus: { "3/3": 0, "2/3": 0, "1/3": 0 },
    consensusServices: 0,
    followUps: buildFollowUps(results, sonar, sweeps),
  };

  for (const result of results) {
    summary[result.status] += 1;
    summary.verdicts[result.verdict] += 1;
    summary.tokens += result.tokens;
    if (result.consensus) {
      summary.consensusServices += 1;
      summary.consensus["3/3"] += result.consensus["3/3"];
      summary.consensus["2/3"] += result.consensus["2/3"];
      summary.consensus["1/3"] += result.consensus["1/3"];
    }
    if (result.status === "finalized") {
      summary.size.before += result.sizeMbBefore ?? 0;
      summary.size.after += result.candidateSizeMb ?? 0;
      summary.cves.before += result.cveBefore ?? 0;
      summary.cves.after += result.cveAfter ?? 0;
    }
  }
  return summary;
}
