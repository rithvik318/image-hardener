import type { PackageVersion } from "./osv.js";
import type { ConsensusBuckets, SeverityCounts } from "./vulnerabilities.js";

/** What ScannerAgent hands to HardenerAgent. */
export interface BaselineScan {
  imageRef: string;
  sizeMb: number;
  counts: SeverityCounts;
  criticalHigh: number;
  packages: PackageVersion[];
}

/** What HardenerAgent hands to VerifierAgent. */
export interface HardeningPatch {
  strategy: string;
  worktreePath: string;
  changedFiles: string[];
  inScope: boolean;
  tokens: { input: number; output: number };
  workerExitCode: number;
}

/** Why a service was finalized or quarantined. */
export const VERDICTS = [
  "passed",
  "no_change",
  "out_of_scope",
  "build_failed",
  "start_failed",
  "health_failed",
  "scan_failed",
  "strategies_exhausted",
  "agent_error",
] as const;
export type Verdict = (typeof VERDICTS)[number];

/** What VerifierAgent hands to ReporterAgent. */
export interface ServiceResult {
  service: string;
  status: "finalized" | "quarantined";
  verdict: Verdict;
  reason: string;
  strategy: string;
  /** Missing only when the baseline itself could not be measured. */
  sizeMbBefore?: number;
  /** Size of the candidate, when one was built. */
  candidateSizeMb?: number;
  cveBefore?: number;
  cveAfter?: number;
  consensus?: ConsensusBuckets;
  tokens: number;
  /** Packages of the image that stays in use, for the maintenance sweeps. */
  packages: PackageVersion[];
}
