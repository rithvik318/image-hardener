import { randomInt } from "node:crypto";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ServiceDefinition } from "../config.js";
import { BIN, type CommandRunner, errorMessage } from "../exec.js";
import type { Logger } from "../logger.js";
import type { AgentTask } from "../omega.js";
import { queryOsv } from "../osv.js";
import type {
  BaselineScan,
  HardeningPatch,
  ServiceResult,
  Verdict,
} from "../results.js";
import {
  type ConsensusBuckets,
  computeConsensus,
  type TrivyScan,
} from "../vulnerabilities.js";
import {
  measureSizeMb,
  RUN_LABEL,
  scanWithGrype,
  scanWithTrivy,
} from "./images.js";

type VerifyContext = Pick<Parameters<AgentTask<unknown>>[0], "verify">;

export type VerifierStep = "candidate_built" | "smoke_tested" | "rescanned";

/** Everything the checks found out about one candidate image. */
export interface Evidence {
  changed: boolean;
  inScope: boolean;
  buildError?: string;
  startError?: string;
  healthy?: boolean;
  healthDetail?: string;
  scanError?: string;
}

/** The first check that failed decides. Only a clean sheet is finalized. */
export function decide(evidence: Evidence): {
  status: ServiceResult["status"];
  verdict: Verdict;
  reason: string;
} {
  const quarantine = (verdict: Verdict, reason: string) => ({
    status: "quarantined" as const,
    verdict,
    reason,
  });
  if (!evidence.inScope) {
    return quarantine("out_of_scope", "The patch touched other files");
  }
  if (!evidence.changed) {
    return quarantine("no_change", "The worker left the Dockerfile unchanged");
  }
  if (evidence.buildError) {
    return quarantine("build_failed", evidence.buildError);
  }
  if (evidence.startError) {
    return quarantine("start_failed", evidence.startError);
  }
  if (!evidence.healthy) {
    return quarantine(
      "health_failed",
      `Health check failed (${evidence.healthDetail ?? "timeout"})`,
    );
  }
  if (evidence.scanError) {
    return quarantine("scan_failed", evidence.scanError);
  }
  return {
    status: "finalized",
    verdict: "passed",
    reason: "Built, answered the health check and was rescanned",
  };
}

/** The most useful line of a long Docker error. */
export function summarizeError(error: unknown): string {
  const lines = errorMessage(error)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const cause =
    lines.findLast((line) => /^(?:ERROR|docker): /.test(line)) ?? lines[0];
  return (cause ?? "Unknown error").slice(0, 400);
}

/** Proves a candidate works before anyone is asked to review it. */
export class VerifierAgent {
  constructor(
    private readonly run: CommandRunner,
    private readonly logger: Logger,
    private readonly request: typeof fetch = fetch,
    private readonly healthTimeoutMs = 20_000,
  ) {}

  async verify(
    service: ServiceDefinition,
    baseline: BaselineScan,
    patch: HardeningPatch,
    context: VerifyContext,
    checkpoint: (step: VerifierStep) => void,
  ): Promise<ServiceResult> {
    const imageRef = `image-hardener/${service.name}:hardened`;
    const evidence: Evidence = {
      changed: patch.changedFiles.length > 0,
      inScope: patch.inScope,
    };
    let candidateSizeMb: number | undefined;
    let scan: TrivyScan | undefined;
    let consensus: ConsensusBuckets | undefined;

    if (evidence.changed && evidence.inScope) {
      evidence.buildError = await this.build(service, patch, imageRef);
    }
    if (decide(evidence).verdict === "health_failed") {
      candidateSizeMb = await measureSizeMb(this.run, imageRef);
      checkpoint("candidate_built");
      await this.probe(service, imageRef, evidence, context);
    }
    if (evidence.healthy) {
      checkpoint("smoke_tested");
      try {
        scan = await scanWithTrivy(this.run, imageRef);
        checkpoint("rescanned");
        consensus = await this.compareScanners(imageRef, scan);
      } catch (error) {
        evidence.scanError = summarizeError(error);
      }
    }

    const decision = decide(evidence);
    const result: ServiceResult = {
      service: service.name,
      ...decision,
      strategy: patch.strategy,
      sizeMbBefore: baseline.sizeMb,
      candidateSizeMb,
      cveBefore: baseline.criticalHigh,
      cveAfter: scan?.criticalHigh,
      consensus,
      tokens: patch.tokens.input + patch.tokens.output,
      packages:
        decision.status === "finalized" && scan
          ? scan.packages
          : baseline.packages,
    };
    const { packages, ...summary } = result;
    this.logger.info("Verdict", { ...summary, packages: packages.length });
    return result;
  }

  /** Returns the error if the build failed. */
  private async build(
    service: ServiceDefinition,
    patch: HardeningPatch,
    imageRef: string,
  ): Promise<string | undefined> {
    this.logger.info("Building candidate image", { imageRef });
    try {
      await this.run(
        BIN.docker,
        ["build", "--label", RUN_LABEL, "-t", imageRef, "."],
        { cwd: path.join(patch.worktreePath, service.path) },
      );
      return undefined;
    } catch (error) {
      return summarizeError(error);
    }
  }

  private async probe(
    service: ServiceDefinition,
    imageRef: string,
    evidence: Evidence,
    context: VerifyContext,
  ): Promise<void> {
    const container = `hardened-${service.name}-${Date.now()}`;
    const port = randomInt(30_000, 40_000);
    const url = `http://127.0.0.1:${port}${service.healthPath}`;
    try {
      await this.run(BIN.docker, [
        "run",
        "--detach",
        "--name",
        container,
        "--label",
        RUN_LABEL,
        "--publish",
        `127.0.0.1:${port}:${service.port}`,
        "--memory",
        "512m",
        imageRef,
      ]);
      evidence.healthDetail = await this.waitForHealth(url);
      if (evidence.healthDetail !== "200") return;
      // Omega repeats the probe itself, so the verdict rests on its receipt.
      const receipt = await context.verify({
        command: BIN.curl,
        args: ["--fail", "--silent", "--show-error", "--max-time", "5", url],
        subjectKind: "health_check",
      });
      evidence.healthy = receipt.status === "passed";
      evidence.healthDetail = `Omega receipt ${receipt.status}`;
    } catch (error) {
      evidence.startError = summarizeError(error);
    } finally {
      await this.cleanUp(container);
    }
  }

  /** Polls until the service answers 2xx. Returns the last thing it saw. */
  private async waitForHealth(url: string): Promise<string> {
    const deadline = Date.now() + this.healthTimeoutMs;
    let last = "timeout";
    while (Date.now() < deadline) {
      try {
        const response = await this.request(url, {
          signal: AbortSignal.timeout(2000),
        });
        await response.body?.cancel();
        if (response.ok) return "200";
        last = `HTTP ${response.status}`;
      } catch {
        last = "timeout";
      }
      await sleep(Math.min(1000, this.healthTimeoutMs / 4));
    }
    return last;
  }

  private async compareScanners(
    imageRef: string,
    scan: TrivyScan,
  ): Promise<ConsensusBuckets | undefined> {
    try {
      const [grype, osv] = await Promise.all([
        scanWithGrype(this.run, imageRef),
        queryOsv(scan.packages, this.request),
      ]);
      if (osv.status !== "ok") throw new Error(`OSV: ${osv.error ?? osv.status}`);
      return computeConsensus(scan.findings, grype, osv.advisories);
    } catch (error) {
      this.logger.warn("Scanner consensus unavailable", {
        imageRef,
        error: summarizeError(error),
      });
      return undefined;
    }
  }

  private async cleanUp(container: string): Promise<void> {
    const steps = [
      ["rm", "--force", container],
      ["image", "prune", "--force", "--filter", `label=${RUN_LABEL}`],
    ];
    for (const args of steps) {
      try {
        await this.run(BIN.docker, args);
      } catch (error) {
        this.logger.warn("Cleanup step failed", {
          step: args[0],
          error: summarizeError(error),
        });
      }
    }
  }
}
