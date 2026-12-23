import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface CommandOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/** Runs one binary with an argument list. No shell is involved. */
export type CommandRunner = (
  file: string,
  args: readonly string[],
  options?: CommandOptions,
) => Promise<{ stdout: string; stderr: string }>;

export const runCommand: CommandRunner = (file, args, options = {}) =>
  execFileAsync(file, [...args], {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeoutMs ?? 0,
    maxBuffer: 256 * 1024 * 1024,
  });

/** First existing path wins, so a writable PATH entry can't substitute a binary. */
export function resolveBinary(
  name: string,
  exists: (file: string) => boolean = fs.existsSync,
): string {
  const candidates = [
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
    path.join(os.homedir(), ".local/bin", name),
  ];
  return candidates.find((file) => exists(file)) ?? candidates[0];
}

export const BIN = {
  git: resolveBinary("git"),
  docker: resolveBinary("docker"),
  curl: resolveBinary("curl"),
  trivy: resolveBinary("trivy"),
  grype: resolveBinary("grype"),
  tirion: resolveBinary("tirion"),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
