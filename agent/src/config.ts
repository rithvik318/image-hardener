import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

export interface ServiceDefinition {
  name: string;
  path: string;
  port: number;
  runtime: string;
  healthPath: string;
}

export interface Config {
  repoRoot: string;
  runsDir: string;
  logFile?: string;
  services: ServiceDefinition[];
  cycles: number;
  intervalMin: number;
  mode: "shift" | "status" | "report-only";
  sonar: { host: string; projectKey: string; token?: string };
}

function positiveNumber(name: string, value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`--${name} must be a number of 0 or more, got "${value}"`);
  }
  return parsed;
}

function selectServices(
  all: ServiceDefinition[],
  filter: string | undefined,
): ServiceDefinition[] {
  if (!filter) return all;
  return filter.split(",").map((name) => {
    const service = all.find((candidate) => candidate.name === name.trim());
    if (!service) throw new Error(`Unknown service "${name.trim()}"`);
    return service;
  });
}

function selectMode(values: {
  status?: boolean;
  "report-only"?: boolean;
}): Config["mode"] {
  if (values.status) return "status";
  return values["report-only"] ? "report-only" : "shift";
}

/** The CLI runs from `agent/`, so the repository root is one level up. */
export function loadConfig(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  repoRoot = path.resolve(".."),
): Config {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      service: { type: "string" },
      cycles: { type: "string", default: "10" },
      "interval-min": { type: "string", default: "40" },
      "runs-dir": { type: "string", default: path.join("agent", "runs") },
      "log-file": { type: "string" },
      once: { type: "boolean" },
      status: { type: "boolean" },
      "report-only": { type: "boolean" },
    },
  });
  const manifest = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "services", "manifest.json"), "utf8"),
  ) as { services: ServiceDefinition[] };
  const logFile = values["log-file"];

  return {
    repoRoot,
    runsDir: path.resolve(repoRoot, values["runs-dir"]),
    logFile: logFile ? path.resolve(repoRoot, logFile) : undefined,
    services: selectServices(manifest.services, values.service),
    cycles: values.once ? 1 : positiveNumber("cycles", values.cycles),
    intervalMin: positiveNumber("interval-min", values["interval-min"]),
    mode: selectMode(values),
    sonar: {
      host: env.SONAR_HOST_URL || "https://sonarcloud.io",
      projectKey: env.SONAR_PROJECT_KEY || "rithvik318_image-hardener",
      token: env.SONAR_TOKEN || undefined,
    },
  };
}
