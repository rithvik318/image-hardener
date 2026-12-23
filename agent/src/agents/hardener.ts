import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ServiceDefinition } from "../config.js";
import { BIN, type CommandRunner, errorMessage } from "../exec.js";
import type { Logger } from "../logger.js";
import type { HardeningPatch } from "../results.js";

const MODEL = "gemini-3.5-flash-lite";
const WORKER_TIMEOUT_SECONDS = 300;

interface WorkerRun {
  exitCode: number;
  tokens: { input: number; output: number };
}

interface TirionUsage {
  input_tokens?: number;
  output_tokens?: number;
}

interface TirionOutput {
  exit_code?: number;
  usage?: TirionUsage & { session?: TirionUsage; turn?: TirionUsage };
}

/** Tirion prints one JSON result line after its progress output. */
export function parseTirionOutput(stdout: string): WorkerRun {
  const line = stdout
    .trim()
    .split("\n")
    .findLast((candidate) => candidate.trim().startsWith("{"));
  if (!line) return { exitCode: 1, tokens: { input: 0, output: 0 } };
  const output = JSON.parse(line) as TirionOutput;
  const usage = output.usage?.session ?? output.usage?.turn ?? output.usage;
  return {
    exitCode: output.exit_code ?? 0,
    tokens: {
      input: usage?.input_tokens ?? 0,
      output: usage?.output_tokens ?? 0,
    },
  };
}

/** Paths from `git status --porcelain`, including untracked files. */
export function parseChangedFiles(porcelain: string): string[] {
  return porcelain
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).split(" -> ").at(-1) ?? "");
}

export function buildPrompt(
  service: ServiceDefinition,
  strategy: string,
): string {
  return [
    `Harden service ${service.name} located at ${service.path} using strategy ${strategy}.`,
    "Update the Dockerfile to a multi-stage build with a minimal base image, a non-root USER",
    `and an exec-form entrypoint, while keeping GET ${service.healthPath} returning 200.`,
    `Only edit ${service.path}/Dockerfile and exit immediately;`,
    "do NOT run npm install, node server.js, docker build, or git commit.",
  ].join(" ");
}

/** Lets Tirion rewrite one Dockerfile inside a throwaway Git worktree. */
export class HardenerAgent {
  private readonly worktreesRoot: string;

  constructor(
    private readonly repoRoot: string,
    private readonly run: CommandRunner,
    private readonly logger: Logger,
  ) {
    this.worktreesRoot = path.join(repoRoot, ".worktrees");
  }

  async harden(
    service: ServiceDefinition,
    strategy: string,
  ): Promise<HardeningPatch> {
    const worktreePath = await this.createWorktree(service.name);
    const worker = await this.runTirion(service, strategy, worktreePath);
    const { stdout } = await this.run(
      BIN.git,
      ["status", "--porcelain", "--untracked-files=all"],
      { cwd: worktreePath },
    );
    const changedFiles = parseChangedFiles(stdout);
    this.logger.info("Tirion worker finished", {
      service: service.name,
      model: MODEL,
      ...worker,
      changedFiles,
    });
    return {
      strategy,
      worktreePath,
      changedFiles,
      inScope: changedFiles.every((file) =>
        file.startsWith(`${service.path}/`),
      ),
      tokens: worker.tokens,
      workerExitCode: worker.exitCode,
    };
  }

  /** The worktree is the patch, so a resumed run can only reuse it if it exists. */
  hasPatch(patch: HardeningPatch): boolean {
    return fs.existsSync(patch.worktreePath);
  }

  /** Keeps the verified change after its worktree is gone, for `git apply`. */
  async exportPatch(patch: HardeningPatch, file: string): Promise<void> {
    const { stdout } = await this.run(BIN.git, ["diff", "HEAD"], {
      cwd: patch.worktreePath,
    });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, stdout);
    this.logger.info("Saved the verified patch", { file });
  }

  async removeWorktree(serviceName: string): Promise<void> {
    const worktreePath = path.join(this.worktreesRoot, serviceName);
    if (!fs.existsSync(worktreePath)) return;
    await this.git(["worktree", "remove", "--force", worktreePath]);
  }

  private async createWorktree(serviceName: string): Promise<string> {
    const worktreePath = path.join(this.worktreesRoot, serviceName);
    const branch = `hardening/${serviceName}`;
    await this.removeWorktree(serviceName);
    await this.git(["worktree", "prune"]);
    await this.git(["worktree", "add", "-B", branch, worktreePath, "HEAD"]);
    this.logger.info("Created isolated worktree", { worktreePath, branch });
    return worktreePath;
  }

  private git(args: string[]) {
    return this.run(BIN.git, args, { cwd: this.repoRoot });
  }

  private async runTirion(
    service: ServiceDefinition,
    strategy: string,
    worktreePath: string,
  ): Promise<WorkerRun> {
    this.logger.info("Running Tirion worker", {
      service: service.name,
      model: MODEL,
      strategy,
    });
    try {
      const { stdout } = await this.run(
        BIN.tirion,
        [
          "--prompt",
          buildPrompt(service, strategy),
          "--build-provider-profile",
          "google",
          "--build-base-model",
          MODEL,
          "--prompt-permission-mode",
          "fail-on-ask",
          "--format",
          "result-json",
          "--timeout",
          String(WORKER_TIMEOUT_SECONDS),
          "--cd",
          worktreePath,
        ],
        {
          env: {
            ...process.env,
            TIRION_HOME:
              process.env.TIRION_HOME || path.join(os.homedir(), ".tirion"),
          },
          timeoutMs: (WORKER_TIMEOUT_SECONDS + 15) * 1000,
        },
      );
      return parseTirionOutput(stdout);
    } catch (error) {
      this.logger.error("Tirion worker failed or timed out", {
        service: service.name,
        error: errorMessage(error),
      });
      return { exitCode: 1, tokens: { input: 0, output: 0 } };
    }
  }
}
