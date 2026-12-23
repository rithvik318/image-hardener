import { BIN, type CommandRunner } from "../exec.js";
import {
  type Finding,
  type GrypeReport,
  parseGrype,
  parseTrivy,
  type TrivyReport,
  type TrivyScan,
} from "../vulnerabilities.js";

/** Marks everything this tool creates, so cleanup never touches other images. */
export const RUN_LABEL = "image-hardener.run=true";
const SCAN_TIMEOUT_MS = 5 * 60_000;

export async function measureSizeMb(
  run: CommandRunner,
  imageRef: string,
): Promise<number> {
  const { stdout } = await run(BIN.docker, [
    "image",
    "inspect",
    "--format",
    "{{.Size}}",
    imageRef,
  ]);
  const bytes = Number.parseInt(stdout.trim(), 10);
  if (Number.isNaN(bytes)) throw new Error(`No size reported for ${imageRef}`);
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

export async function scanWithTrivy(
  run: CommandRunner,
  imageRef: string,
): Promise<TrivyScan> {
  const { stdout } = await run(
    BIN.trivy,
    ["image", "--quiet", "--format", "json", "--list-all-pkgs", imageRef],
    { timeoutMs: SCAN_TIMEOUT_MS },
  );
  return parseTrivy(JSON.parse(stdout) as TrivyReport);
}

export async function scanWithGrype(
  run: CommandRunner,
  imageRef: string,
): Promise<Finding[]> {
  const { stdout } = await run(
    BIN.grype,
    ["--quiet", "--output", "json", imageRef],
    { timeoutMs: SCAN_TIMEOUT_MS },
  );
  return parseGrype(JSON.parse(stdout) as GrypeReport);
}
