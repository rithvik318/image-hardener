import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { HardenerAgent } from "./agents/hardener.js";
import { ReporterAgent, type ReportInput } from "./agents/reporter.js";
import { ScannerAgent } from "./agents/scanner.js";
import { chooseStrategy } from "./agents/strategy.js";
import { summarizeError, VerifierAgent } from "./agents/verifier.js";
import type { Config, ServiceDefinition } from "./config.js";
import { BIN, type CommandRunner, runCommand } from "./exec.js";
import { Logger } from "./logger.js";
import { type HandoffKey, OmegaRuntime } from "./omega.js";
import { queryOsv } from "./osv.js";
import type {
  BaselineScan,
  HardeningPatch,
  ServiceResult,
} from "./results.js";
import type { SonarStatus } from "./sonarClient.js";
import { hasReached, isTerminal, Store } from "./store.js";
import type { ShiftSummary, SweepResult } from "./summary.js";

const HARDENER_TOKEN_BUDGET = 2_000_000;

export interface Dependencies {
  run: CommandRunner;
  request: typeof fetch;
  healthTimeoutMs?: number;
}

const REAL_DEPENDENCIES: Dependencies = { run: runCommand, request: fetch };

interface SweepMemory {
  commitSha: string;
  run: number;
  advisories?: string[];
  sweeps: SweepResult[];
}

/**
 * One night shift: ScannerAgent -> HardenerAgent -> VerifierAgent ->
 * ReporterAgent for every service, then maintenance sweeps. SQLite holds the
 * position in the pipeline and Omega memory holds what each agent handed over,
 * so a killed shift continues from its last finished step.
 */
export class Shift {
  private readonly scanner: ScannerAgent;
  private readonly hardener: HardenerAgent;
  private readonly verifier: VerifierAgent;
  private readonly reporter: ReporterAgent;

  private constructor(
    private readonly config: Config,
    private readonly dependencies: Dependencies,
    private readonly logger: Logger,
    private readonly store: Store,
    private readonly omega: OmegaRuntime,
    private readonly commitSha: string,
  ) {
    const { run, request, healthTimeoutMs } = dependencies;
    this.scanner = new ScannerAgent(config, run, logger, request);
    this.hardener = new HardenerAgent(config.repoRoot, run, logger);
    this.verifier = new VerifierAgent(run, logger, request, healthTimeoutMs);
    this.reporter = new ReporterAgent(config.runsDir, logger);
  }

  static async open(
    config: Config,
    dependencies: Dependencies = REAL_DEPENDENCIES,
  ): Promise<Shift> {
    const logger = new Logger(config.runsDir, config.logFile);
    const { stdout } = await dependencies.run(
      BIN.git,
      ["rev-parse", "HEAD"],
      { cwd: config.repoRoot },
    );
    const omega = await OmegaRuntime.open(config.runsDir, logger);
    const store = new Store(config.runsDir, logger);
    return new Shift(
      config,
      dependencies,
      logger,
      store,
      omega,
      stdout.trim(),
    );
  }

  async close(): Promise<void> {
    this.store.close();
    await this.omega.close();
  }

  async run(): Promise<ShiftSummary> {
    const { cycle, resumed, sweepsDone } = this.store.openRun(this.commitSha);
    this.logger.info(resumed ? "Shift resumed" : "Shift started", {
      commitSha: this.commitSha,
      cycle,
      services: this.config.services.map((service) => service.name),
    });
    const sonar = await this.readSonar();
    const results: ServiceResult[] = [];
    for (const service of this.config.services) {
      results.push(await this.processService(service, cycle));
    }
    const input: ReportInput = {
      commitSha: this.commitSha,
      cycle,
      results,
      sonar,
      sweeps: (await this.sweepMemory(cycle)).sweeps,
    };
    let summary = await this.report(input);
    for (let sweep = sweepsDone + 1; sweep < this.config.cycles; sweep += 1) {
      await sleep(this.config.intervalMin * 60_000);
      input.sweeps = await this.sweep(cycle, sweep, results);
      summary = await this.report(input);
      this.store.recordSweep(this.commitSha, cycle, sweep);
    }
    this.store.finishRun(this.commitSha, cycle);
    this.logger.info("Shift finished", { commitSha: this.commitSha, cycle });
    return summary;
  }

  /** Rebuilds the report of the latest run from what the agents remember. */
  async reportOnly(): Promise<ShiftSummary> {
    const cycle = this.store.latestCycle(this.commitSha);
    if (cycle === undefined) {
      throw new Error(`No recorded run for commit ${this.commitSha}`);
    }
    const results: ServiceResult[] = [];
    for (const service of this.config.services) {
      const result = await this.omega.findHandoff<ServiceResult>(
        "ReporterAgent",
        this.key(service, cycle),
      );
      if (result) results.push(result);
    }
    return this.report({
      commitSha: this.commitSha,
      cycle,
      results,
      sonar: await this.omega.recall<SonarStatus>("sonarqube"),
      sweeps: (await this.sweepMemory(cycle)).sweeps,
    });
  }

  status() {
    return this.store.all();
  }

  private key(service: ServiceDefinition, cycle: number): HandoffKey {
    return { service: service.name, commitSha: this.commitSha, cycle };
  }

  private report(input: ReportInput): Promise<ShiftSummary> {
    return this.omega.runAgent("ReporterAgent", "morning report", async () =>
      this.reporter.write(input),
    );
  }

  private async readSonar(): Promise<SonarStatus | undefined> {
    try {
      const status = await this.omega.runAgent(
        "ScannerAgent",
        "SonarQube Cloud",
        () => this.scanner.readSonar(),
      );
      await this.omega.remember(
        "sonarqube",
        `Quality gate ${status.qualityGate}, ${status.openIssues} open issues`,
        status,
      );
      return status;
    } catch (error) {
      this.logger.warn("SonarQube Cloud status unavailable", {
        error: summarizeError(error),
      });
      return undefined;
    }
  }

  private async processService(
    service: ServiceDefinition,
    cycle: number,
  ): Promise<ServiceResult> {
    const key = this.key(service, cycle);
    const step = this.store.getStep(service.name, this.commitSha, cycle);
    if (isTerminal(step)) {
      const done = await this.omega.findHandoff<ServiceResult>(
        "ReporterAgent",
        key,
      );
      if (done) {
        this.logger.info("Service already done, skipping", { ...key, step });
        return done;
      }
    }

    let baseline: BaselineScan | undefined;
    let patch: HardeningPatch | undefined;
    let result: ServiceResult;
    try {
      baseline = await this.scan(service, key);
      patch = await this.harden(service, key);
      result = patch
        ? await this.verify(service, key, baseline, patch)
        : this.unverified(service, "strategies_exhausted", baseline);
    } catch (error) {
      const reason = summarizeError(error);
      this.logger.error("Service could not be processed", { ...key, reason });
      result = this.unverified(service, "agent_error", baseline, reason);
    }
    await this.finish(service, key, result, patch);
    return result;
  }

  /** What the previous process handed over, if its checkpoint proves it. */
  private async resume<T>(
    to: "HardenerAgent" | "VerifierAgent",
    key: HandoffKey,
  ): Promise<T | undefined> {
    const step = this.store.getStep(key.service, key.commitSha, key.cycle);
    const needed = to === "HardenerAgent" ? "scanned" : "patched";
    if (isTerminal(step) || !hasReached(step, needed)) return undefined;
    return this.omega.findHandoff<T>(to, key);
  }

  private async scan(
    service: ServiceDefinition,
    key: HandoffKey,
  ): Promise<BaselineScan> {
    const saved = await this.resume<BaselineScan>("HardenerAgent", key);
    if (saved) {
      this.logger.info("Resumed: baseline read from Omega memory", {
        ...key,
        sizeMb: saved.sizeMb,
        criticalHigh: saved.criticalHigh,
      });
      return saved;
    }
    const baseline = await this.omega.runAgent(
      "ScannerAgent",
      service.name,
      () => this.scanner.scanBaseline(service),
    );
    await this.omega.handoff("ScannerAgent", "HardenerAgent", key, baseline);
    this.checkpoint(key, "scanned");
    return baseline;
  }

  private async harden(
    service: ServiceDefinition,
    key: HandoffKey,
  ): Promise<HardeningPatch | undefined> {
    const saved = await this.resume<HardeningPatch>("VerifierAgent", key);
    if (saved && this.hardener.hasPatch(saved)) {
      this.logger.info("Resumed: patch read from Omega memory", {
        ...key,
        strategy: saved.strategy,
        changedFiles: saved.changedFiles,
      });
      return saved;
    }
    const failed = await this.omega.failedStrategies(
      service.name,
      this.commitSha,
    );
    const strategy = chooseStrategy(service, failed);
    if (!strategy) return undefined;
    this.logger.info("Strategy chosen", {
      ...key,
      strategy,
      alreadyFailed: failed,
    });
    this.checkpoint(key, "planned");
    const patch = await this.omega.runAgent(
      "HardenerAgent",
      service.name,
      async (context) => {
        const hardened = await this.hardener.harden(service, strategy);
        const { input, output } = hardened.tokens;
        context.recordSpend({ tokens: input + output });
        return hardened;
      },
      HARDENER_TOKEN_BUDGET,
    );
    await this.omega.handoff("HardenerAgent", "VerifierAgent", key, patch);
    this.checkpoint(key, "patched");
    return patch;
  }

  private async verify(
    service: ServiceDefinition,
    key: HandoffKey,
    baseline: BaselineScan,
    patch: HardeningPatch,
  ): Promise<ServiceResult> {
    return this.omega.runAgent("VerifierAgent", service.name, (context) =>
      this.verifier.verify(service, baseline, patch, context, (step) =>
        this.checkpoint(key, step),
      ),
    );
  }

  private unverified(
    service: ServiceDefinition,
    verdict: "agent_error" | "strategies_exhausted",
    baseline?: BaselineScan,
    reason = "Every known strategy already failed for this commit",
  ): ServiceResult {
    return {
      service: service.name,
      status: "quarantined",
      verdict,
      reason,
      strategy: "none",
      sizeMbBefore: baseline?.sizeMb,
      cveBefore: baseline?.criticalHigh,
      tokens: 0,
      packages: baseline?.packages ?? [],
    };
  }

  private async finish(
    service: ServiceDefinition,
    key: HandoffKey,
    result: ServiceResult,
    patch: HardeningPatch | undefined,
  ): Promise<void> {
    if (patch && result.status === "finalized") {
      const name = `${key.service}-run${key.cycle}.patch`;
      const file = path.join(this.config.runsDir, "patches", name);
      await this.hardener.exportPatch(patch, file);
    } else if (patch?.workerExitCode === 0) {
      await this.omega.recordFailure({
        service: key.service,
        commitSha: key.commitSha,
        strategy: patch.strategy,
        reason: result.reason,
      });
    }
    await this.omega.handoff("VerifierAgent", "ReporterAgent", key, result);
    this.checkpoint(key, result.status);
    await this.hardener.removeWorktree(service.name);
  }

  private checkpoint(
    { service, commitSha, cycle }: HandoffKey,
    step: Parameters<Store["setStep"]>[3],
  ): void {
    this.store.setStep(service, commitSha, cycle, step);
  }

  private async sweepMemory(run: number): Promise<SweepMemory> {
    const saved = await this.omega.recall<SweepMemory>("sweeps");
    return saved?.commitSha === this.commitSha && saved.run === run
      ? saved
      : { commitSha: this.commitSha, run, sweeps: [] };
  }

  /** Asks OSV whether anything new affects the images that are in use. */
  private async sweep(
    run: number,
    sweep: number,
    results: readonly ServiceResult[],
  ): Promise<SweepResult[]> {
    const memory = await this.sweepMemory(run);
    const osv = await this.omega.runAgent(
      "ScannerAgent",
      `maintenance sweep ${sweep}`,
      () =>
        queryOsv(
          results.flatMap((result) => result.packages),
          this.dependencies.request,
        ),
    );
    const known = new Set(memory.advisories ?? osv.advisories);
    const entry: SweepResult = {
      cycle: sweep,
      headSha: this.commitSha,
      osvStatus: osv.error ?? osv.status,
      osvPackages: osv.packages,
      osvAdvisories: osv.advisories.length,
      newAdvisories: osv.advisories.filter((id) => !known.has(id)),
    };
    this.logger.info("Maintenance sweep finished", { ...entry });
    const sweeps = [
      ...memory.sweeps.filter((previous) => previous.cycle !== sweep),
      entry,
    ];
    await this.omega.remember(
      "sweeps",
      `Sweep ${sweep}: OSV ${entry.osvStatus}, ${entry.osvAdvisories} advisories`,
      {
        commitSha: this.commitSha,
        run,
        sweeps,
        advisories:
          osv.status === "ok" ? osv.advisories : memory.advisories,
      } satisfies SweepMemory,
    );
    return sweeps;
  }
}
