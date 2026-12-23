import { exec, execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { logger } from "../logger.js";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export interface WorkerResult {
  exitCode: number;
  usage: {
    inputTokens: number;
    outputTokens: number;
    model: string;
    sessionId: string;
  };
  error?: string;
}

export class Worker {
  private repoRoot = path.resolve("..");
  private worktreesRoot = path.resolve("..", ".worktrees");

  constructor() {
    fs.mkdirSync(this.worktreesRoot, { recursive: true });
  }

  public async prepareWorktree(serviceName: string): Promise<string> {
    const worktreePath = path.join(this.worktreesRoot, serviceName);
    const branchName = `hardening/${serviceName}`;
    try {
      if (fs.existsSync(worktreePath)) {
        await execAsync(`git worktree remove -f "${worktreePath}"`, {
          cwd: this.repoRoot,
        }).catch(() => {});
      }
      await execAsync(`git branch -D "${branchName}"`, {
        cwd: this.repoRoot,
      }).catch(() => {});
      await execAsync(
        `git worktree add -b "${branchName}" "${worktreePath}" HEAD`,
        { cwd: this.repoRoot },
      );
      logger.info("Created isolated worktree", {
        serviceName,
        worktreePath,
        branchName,
      });
    } catch (err: any) {
      logger.error("Failed to create worktree", {
        serviceName,
        error: err.message,
      });
      throw err;
    }
    return worktreePath;
  }

  public validateDiffScope(worktreePath: string, serviceName: string): boolean {
    try {
      const output = execFileSync("/usr/bin/git", ["diff", "--name-only", "HEAD"], {
        cwd: worktreePath,
      })
        .toString()
        .trim();
      if (!output) return true;
      const files = output.split("\n").filter(Boolean);
      const allowedPrefix = `services/${serviceName}/`;
      for (const f of files) {
        if (!f.startsWith(allowedPrefix)) {
          logger.warn("Diff scope violation detected", {
            file: f,
            allowedPrefix,
          });
          return false;
        }
      }
      return true;
    } catch (err: any) {
      logger.error("Failed to validate diff scope", { error: err.message });
      return false;
    }
  }

  public async runTirionWorker(
    worktreePath: string,
    prompt: string,
    timeoutSec = 300,
  ): Promise<WorkerResult> {
    const tirionHome =
      process.env.TIRION_HOME || path.join(os.homedir(), ".tirion");
    const customPath = `${process.env.PATH}:${path.join(os.homedir(), ".local/bin")}`;
    const model = "google/gemini-3.5-flash-lite";
    const args = [
      "--prompt",
      prompt,
      "--build-provider-profile",
      "google",
      "--build-base-model",
      "gemini-3.5-flash-lite",
      "--prompt-permission-mode",
      "fail-on-ask",
      "--format",
      "result-json",
      "--timeout",
      String(timeoutSec),
      "--cd",
      worktreePath,
    ];
    try {
      logger.info("Running Tirion worker agent", {
        worktreePath,
        model,
        promptSnippet: prompt.slice(0, 80),
      });
      const { stdout } = await execFileAsync("tirion", args, {
        env: { ...process.env, TIRION_HOME: tirionHome, PATH: customPath },
        timeout: (timeoutSec + 15) * 1000,
        maxBuffer: 10 * 1024 * 1024,
      });
      let parsed: any = {};
      const jsonLine = stdout
        .trim()
        .split("\n")
        .reverse()
        .find((l) => l.trim().startsWith("{"));
      if (jsonLine) {
        try {
          parsed = JSON.parse(jsonLine);
        } catch {}
      }
      const inputTokens =
        parsed.usage?.session?.input_tokens ??
        parsed.usage?.turn?.input_tokens ??
        parsed.usage?.input_tokens ??
        0;
      const outputTokens =
        parsed.usage?.session?.output_tokens ??
        parsed.usage?.turn?.output_tokens ??
        parsed.usage?.output_tokens ??
        0;
      return {
        exitCode: parsed.exit_code ?? 0,
        usage: {
          inputTokens,
          outputTokens,
          model: parsed.effective_model ?? model,
          sessionId: parsed.session_id ?? "unknown",
        },
      };
    } catch (err: any) {
      logger.error("Tirion worker execution failed or timed out", {
        error: err.message,
      });
      return {
        exitCode: typeof err.code === "number" ? err.code : 1,
        usage: { inputTokens: 0, outputTokens: 0, model, sessionId: "failed" },
        error: err.message,
      };
    }
  }

  public async removeWorktree(serviceName: string): Promise<void> {
    const worktreePath = path.join(this.worktreesRoot, serviceName);
    try {
      await execAsync(`git worktree remove -f "${worktreePath}"`, {
        cwd: this.repoRoot,
      }).catch(() => {});
    } catch {}
  }
}

export const worker = new Worker();
