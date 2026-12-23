import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { Config } from "../src/config.js";
import { BIN, type CommandRunner } from "../src/exec.js";
import { Shift } from "../src/shift.js";
import { fakeFetch, json } from "./helpers.js";

const service = {
  name: "svc-auth-py",
  path: "services/svc-auth-py",
  port: 3004,
  runtime: "python",
  healthPath: "/health",
};

const trivyReport = (findings: number) =>
  JSON.stringify({
    Results: [
      {
        Class: "lang-pkgs",
        Type: "python-pkg",
        Packages: [{ Name: "flask", Version: "2.2.5" }],
        Vulnerabilities: Array.from({ length: findings }, (_, index) => ({
          VulnerabilityID: `CVE-${index}`,
          Severity: "HIGH",
        })),
      },
    ],
  });

/** Stands in for Git, Docker, the scanners and Tirion. */
export class FakeMachine {
  readonly calls: string[] = [];
  healthy = true;
  failAt?: string;
  /** Dies like `kill -9` when this command is about to run. */
  killAt?: string;
  private server?: http.Server;

  readonly run: CommandRunner = async (file, args, options) => {
    const call = `${path.basename(file)} ${args.join(" ")}`;
    this.calls.push(call);
    if (this.killAt && call.includes(this.killAt)) {
      process.kill(process.pid, "SIGKILL");
    }
    if (this.failAt && call.includes(this.failAt)) {
      throw new Error("ERROR: out of disk");
    }
    return { stdout: await this.answer(file, args, options?.cwd), stderr: "" };
  };

  count(text: string): number {
    return this.calls.filter((call) => call.includes(text)).length;
  }

  private async answer(
    file: string,
    args: readonly string[],
    cwd = "",
  ): Promise<string> {
    const [command] = args;
    if (file === BIN.tirion) {
      return '{"exit_code":0,"usage":{"input_tokens":900,"output_tokens":100}}';
    }
    if (file === BIN.trivy) {
      return trivyReport(args.at(-1)?.endsWith(":baseline") ? 5 : 2);
    }
    if (file === BIN.grype) {
      return JSON.stringify({
        matches: [{ vulnerability: { id: "CVE-0", severity: "High" } }],
      });
    }
    if (file === BIN.git) return this.git(args, cwd);
    if (command === "run") await this.serve(args);
    if (command === "rm") this.server?.close();
    return args.includes("{{.Size}}") ? "104857600\n" : "";
  }

  private git(args: readonly string[], cwd: string): string {
    if (args[0] === "rev-parse") return "abc123\n";
    if (args[0] === "status") return " M services/svc-auth-py/Dockerfile\n";
    if (args[0] === "diff") return `diff from ${path.basename(cwd)}\n`;
    if (args[1] === "add") fs.mkdirSync(args[4], { recursive: true });
    if (args[1] === "remove") fs.rmSync(args[3], { recursive: true });
    return "";
  }

  /** Answers the health check on the port Docker was asked to publish. */
  private async serve(args: readonly string[]): Promise<void> {
    if (!this.healthy) return;
    const publish = args[args.indexOf("--publish") + 1];
    const server = http.createServer((_, response) => response.end("ok"));
    this.server = server;
    await new Promise<void>((resolve) => {
      server.listen(Number(publish.split(":")[1]), "127.0.0.1", resolve);
    });
  }
}

/** A shift for one service in `root`, with no Docker, network or model. */
export function setUp(root: string, cycles = 1) {
  const config: Config = {
    repoRoot: root,
    runsDir: path.join(root, "runs"),
    services: [service],
    cycles,
    intervalMin: 0,
    mode: "shift",
    sonar: { host: "https://sonar.example", projectKey: "demo" },
  };
  const machine = new FakeMachine();
  const web = fakeFetch((url) => {
    if (url.pathname.includes("qualitygates")) {
      return json({ projectStatus: { status: "OK" } });
    }
    if (url.pathname.includes("issues")) return json({ total: 0 });
    return json({ results: [{ vulns: [{ id: "CVE-0" }] }] });
  });
  const request = ((input: URL | string, init?: RequestInit) =>
    String(input).startsWith("http://127.0.0.1:")
      ? fetch(input, init)
      : web.request(input, init)) as typeof fetch;
  const open = () =>
    Shift.open(config, { run: machine.run, request, healthTimeoutMs: 200 });
  const log = () =>
    fs.readFileSync(path.join(config.runsDir, "night-shift.log"), "utf8");
  return { config, machine, web, open, log };
}
