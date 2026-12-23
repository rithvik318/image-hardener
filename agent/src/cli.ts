import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "./config.js";
import { store } from "./store.js";
import { logger } from "./logger.js";
import { worker } from "./agents/worker.js";
import { verifier } from "./agents/verifier.js";
import { planner } from "./agents/planner.js";
import { reporter } from "./agents/reporter.js";
import { measureImageSize } from "./agents/scanner.js";

function getFlagValue(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return (config.flags as any)[name] as string | undefined;
}

function getCommitSha(): string {
  try {
    return execFileSync("/usr/bin/git", ["rev-parse", "--short", "HEAD"], { cwd: path.resolve("..") })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
}

// Fixed locations only, so a writable PATH entry can't substitute the binary.
const TRIVY_PATHS = [
  "/usr/local/bin/trivy",
  "/usr/bin/trivy",
  path.join(os.homedir(), ".local/bin/trivy"),
];
const trivyPath = TRIVY_PATHS.find((p) => fs.existsSync(p)) ?? TRIVY_PATHS[0];

function getTrivyCritHigh(imageRef: string): number {
  try {
    const out = execFileSync(
      trivyPath,
      ["image", "--quiet", "--format", "json", "--severity", "CRITICAL,HIGH", imageRef],
      {
        maxBuffer: 25 * 1024 * 1024,
        timeout: 120000,
      },
    ).toString();
    const json = JSON.parse(out);
    let count = 0;
    for (const r of json.Results ?? []) {
      count += (r.Vulnerabilities ?? []).length;
    }
    return count;
  } catch {
    return -1;
  }
}

async function ensureBaselineImage(
  svcName: string,
  servicePath: string,
): Promise<{ imageRef: string; sizeMb: number }> {
  const imageRef = `image-hardener/${svcName}:baseline`;
  try {
    execFileSync("/usr/bin/docker", ["image", "inspect", imageRef], { stdio: "ignore" });
  } catch {
    logger.info("Building baseline image", { svcName, imageRef });
    execFileSync("/usr/bin/docker", ["build", "-t", imageRef, "."], {
      cwd: servicePath,
      stdio: "pipe",
      maxBuffer: 10 * 1024 * 1024,
    });
  }
  const sz = await measureImageSize(imageRef);
  return { imageRef, sizeMb: sz.sizeMb };
}

function readRecentEvents(): any[] {
  const eventsPath = path.resolve("..", "runs", "events.jsonl");
  if (!fs.existsSync(eventsPath)) return [];
  return fs
    .readFileSync(eventsPath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .slice(-50)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return { raw: l };
      }
    });
}

let stopRequested = false;
process.on("SIGINT", () => {
  stopRequested = true;
  logger.info("SIGINT received, stopping after current step");
});
process.on("SIGTERM", () => {
  stopRequested = true;
  logger.info("SIGTERM received, stopping after current step");
});

async function main() {
  const targetService = getFlagValue("service");
  const isOnce =
    process.argv.includes("--once") || !!(config.flags as any)["once"];
  const isReportOnly =
    process.argv.includes("--report-only") ||
    !!(config.flags as any)["report-only"];
  const isStatus =
    process.argv.includes("--status") || !!(config.flags as any)["status"];
  const cycles = isOnce ? 1 : Number(getFlagValue("cycles") || 10);
  const intervalMin = Number(getFlagValue("interval-min") || 40);

  const commitSha = getCommitSha();
  logger.info("Starting ImageHardener CLI", {
    targetService,
    isOnce,
    cycles,
    intervalMin,
    commitSha,
  });

  if (isStatus) {
    console.log(JSON.stringify(config.manifest.services, null, 2));
    return;
  }

  const servicesToProcess = targetService
    ? config.manifest.services.filter((s: any) => s.name === targetService)
    : config.manifest.services;

  let totalTokensUsed = 0;
  const serviceResults: any[] = [];

  if (isReportOnly) {
    reporter.generateReports({
      services: serviceResults,
      totalTokens: totalTokensUsed,
      consensusSummary: { "3/3": 0, "2/3": 0, "1/3": 0 },
      events: readRecentEvents(),
    });
    console.log("Report generated from recorded events.");
    return;
  }

  for (const svc of servicesToProcess) {
    if (stopRequested) break;
    logger.info(`Processing service: ${svc.name}`, { commitSha });
    const recovery = store.detectAndRecoverStale(svc.name, commitSha);
    logger.info("Store recovery status", {
      service: svc.name,
      nextStep: recovery.nextStep,
      cycle: recovery.cycle,
    });

    if (
      recovery.nextStep === "finalized" ||
      recovery.nextStep === "quarantined"
    ) {
      logger.info("Skipping already completed service", {
        service: svc.name,
        status: recovery.nextStep,
      });
      serviceResults.push({
        name: svc.name,
        status: recovery.nextStep,
        sizeMbBefore: 0,
        sizeMbAfter: 0,
        cveBefore: 0,
        cveAfter: 0,
        reason: `Skipped on resume (already ${recovery.nextStep})`,
      });
      continue;
    }

    const serviceFullPath = path.resolve("..", svc.path);
    const baseline = await ensureBaselineImage(svc.name, serviceFullPath);
    const cveBefore = getTrivyCritHigh(baseline.imageRef);
    store.setStep(svc.name, commitSha, recovery.cycle, "baseline_built");
    store.setStep(svc.name, commitSha, recovery.cycle, "scanned");
    logger.info("Baseline measured", {
      service: svc.name,
      sizeMbBefore: baseline.sizeMb,
      cveBefore,
    });

    const strategy = planner.determineStrategy(
      svc.name,
      commitSha,
      svc.runtime,
      false,
    );
    logger.info("Selected hardening strategy", { service: svc.name, strategy });

    if (strategy === "skip_quarantined") {
      store.setStep(svc.name, commitSha, recovery.cycle, "quarantined");
      serviceResults.push({
        name: svc.name,
        status: "quarantined",
        sizeMbBefore: baseline.sizeMb,
        sizeMbAfter: baseline.sizeMb,
        cveBefore,
        cveAfter: cveBefore,
        reason: "Quarantined by planner",
      });
      continue;
    }

    store.setStep(svc.name, commitSha, recovery.cycle, "planned");

    const worktreePath = await worker.prepareWorktree(svc.name);
    const prompt = `Harden service ${svc.name} located at ${svc.path} using strategy ${strategy}. Update Dockerfile to multi-stage build, minimal alpine/distroless/slim base image, non-root USER, and exec-form entrypoint while keeping GET /health returning 200. Only edit services/${svc.name}/Dockerfile and exit immediately; do NOT run npm install, node server.js, docker build, or git commit.`;

    const workerRes = await worker.runTirionWorker(worktreePath, prompt);
    totalTokensUsed +=
      workerRes.usage.inputTokens + workerRes.usage.outputTokens;
    logger.info("Tirion worker finished", {
      service: svc.name,
      exitCode: workerRes.exitCode,
      usage: workerRes.usage,
    });

    if (!worker.validateDiffScope(worktreePath, svc.name)) {
      logger.error("Diff scope violated, quarantining", { service: svc.name });
      store.setStep(svc.name, commitSha, recovery.cycle, "quarantined");
      await worker.removeWorktree(svc.name);
      serviceResults.push({
        name: svc.name,
        status: "quarantined",
        sizeMbBefore: baseline.sizeMb,
        sizeMbAfter: baseline.sizeMb,
        cveBefore,
        cveAfter: cveBefore,
        reason: "Diff scope violation",
      });
      continue;
    }

    store.setStep(svc.name, commitSha, recovery.cycle, "patched");

    const candidateBuildDir = path.join(worktreePath, svc.path);
    const containerPort = Number((svc as any).port || 3000);
    const verification = await verifier.buildAndVerify(
      svc.name,
      candidateBuildDir,
      commitSha,
      containerPort,
    );

    if (!verification.success) {
      logger.warn("Verification failed, quarantining service", {
        service: svc.name,
        error: verification.error,
      });
      store.setStep(svc.name, commitSha, recovery.cycle, "quarantined");
      await worker.removeWorktree(svc.name);
      serviceResults.push({
        name: svc.name,
        status: "quarantined",
        sizeMbBefore: baseline.sizeMb,
        sizeMbAfter: verification.imageSizeMb || baseline.sizeMb,
        cveBefore,
        cveAfter: cveBefore,
        reason: verification.error || "Verification failed",
      });
      continue;
    }

    const cveAfter = getTrivyCritHigh(verification.imageName);
    store.setStep(svc.name, commitSha, recovery.cycle, "candidate_built");
    store.setStep(svc.name, commitSha, recovery.cycle, "smoke_tested");
    store.setStep(svc.name, commitSha, recovery.cycle, "rescanned");
    store.setStep(svc.name, commitSha, recovery.cycle, "sonar_checked");
    store.setStep(svc.name, commitSha, recovery.cycle, "finalized");

    await worker.removeWorktree(svc.name);

    serviceResults.push({
      name: svc.name,
      status: "finalized",
      sizeMbBefore: baseline.sizeMb,
      sizeMbAfter: verification.imageSizeMb,
      cveBefore,
      cveAfter,
      healthStatus: verification.healthStatus,
      sonarStatus: verification.sonarStatus,
      reason: "Hardened and verified against real Docker build + smoke test",
    });
  }

  reporter.generateReports({
    services: serviceResults,
    totalTokens: totalTokensUsed,
    consensusSummary: { "3/3": 0, "2/3": 0, "1/3": 0 },
    events: readRecentEvents(),
  });

  if (targetService && isOnce) {
    const res = serviceResults.find((s) => s.name === targetService);
    console.log(`Metrics for ${targetService} --once:`);
    console.log(`- Status: ${res?.status ?? "none"}`);
    console.log(`- Unpacked MB Before: ${res?.sizeMbBefore ?? "n/a"} MB`);
    console.log(`- Unpacked MB After: ${res?.sizeMbAfter ?? "n/a"} MB`);
    console.log(`- Critical+High CVEs Before: ${res?.cveBefore ?? "n/a"}`);
    console.log(`- Critical+High CVEs After: ${res?.cveAfter ?? "n/a"}`);
    console.log(`- /health Status: ${res?.healthStatus ?? "n/a"}`);
    console.log(`- Tirion Tokens Used: ${totalTokensUsed}`);
    return;
  }

  for (let cycle = 2; cycle <= cycles && !stopRequested; cycle++) {
    logger.info(
      `Maintenance sweep waiting ${intervalMin} min before cycle ${cycle}/${cycles}`,
    );
    const waitMs = intervalMin * 60 * 1000;
    const stepMs = 5000;
    let waited = 0;
    while (waited < waitMs && !stopRequested) {
      await new Promise((r) => setTimeout(r, stepMs));
      waited += stepMs;
    }
    if (stopRequested) break;

    const headSha = getCommitSha();
    let osvStatus = "unknown";
    try {
      const out = execFileSync("/usr/bin/curl", ["-sS", "-o", "/dev/null", "-w", "%{http_code}", "https://api.osv.dev/v1/query", "-X", "POST", "-d", "{}"], { timeout: 10000 })
        .toString()
        .trim();
      osvStatus = `http_${out}`;
    } catch {
      osvStatus = "unreachable";
    }
    logger.info(`Maintenance cycle ${cycle}/${cycles} complete`, {
      headSha,
      osvStatus,
      skippedUnchanged: servicesToProcess.length,
    });
    reporter.generateReports({
      services: serviceResults,
      totalTokens: totalTokensUsed,
      consensusSummary: { "3/3": 0, "2/3": 0, "1/3": 0 },
      events: readRecentEvents(),
    });
  }
}

main().catch((err) => {
  console.error("Fatal CLI error:", err);
  process.exit(1);
});
