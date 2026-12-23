import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { logger } from "../logger.js";
import { measureImageSize } from "./scanner.js";
import { memoryStore } from "../memory.js";

const execFileAsync = promisify(execFile);

export interface VerificationResult {
  success: boolean;
  healthOk: boolean;
  healthStatus: number;
  sonarStatus: string;
  imageName: string;
  imageSizeMb: number;
  error?: string;
}

export class Verifier {
  public cleanOrphanedContainers(): void {
    try {
      const output = String(
        execFileSync("/usr/bin/docker", ["ps", "-a", "-q", "--filter", "label=image-hardener.run=true"]),
      ).trim();
      if (output) {
        execFileSync("/usr/bin/docker", ["rm", "-f", ...output.split("\n").filter(Boolean)]);
        logger.info("Cleaned orphaned containers");
      }
    } catch (err: any) {
      logger.warn("Failed to clean orphaned containers", {
        error: err.message,
      });
    }
  }

  public async buildAndVerify(
    serviceName: string,
    buildContextPath: string,
    commitSha: string,
    containerPort = 3000,
  ): Promise<VerificationResult> {
    this.cleanOrphanedContainers();
    const imageName = `image-hardener/${serviceName}:hardened`;
    const containerName = `hardened-${serviceName}-${Date.now()}`;
    try {
      logger.info("Building candidate image", {
        serviceName,
        imageName,
        buildContextPath,
      });
      await execFileAsync("/usr/bin/docker", ["build", "-t", imageName, "."], {
        cwd: buildContextPath,
        maxBuffer: 10 * 1024 * 1024,
      });
      const imageSize = await measureImageSize(imageName);
      const freePort = crypto.randomInt(30000, 40000);
      await execFileAsync("/usr/bin/docker", ["run", "-d", "--name", containerName, "--label", "image-hardener.run=true", "-p", `${freePort}:${containerPort}`, "-m", "512m", imageName]);

      let healthOk = false;
      let healthStatus = 0;
      const startTime = Date.now();
      while (Date.now() - startTime < 20000) {
        try {
          const res = await new Promise<{ statusCode?: number }>(
            (resolve, reject) => {
              const req = http.get(
                `http://127.0.0.1:${freePort}/health`,
                (r) => {
                  resolve({ statusCode: r.statusCode });
                  r.resume();
                },
              );
              req.on("error", reject);
              req.setTimeout(2000, () => {
                req.destroy();
                reject(new Error("timeout"));
              });
            },
          );
          healthStatus = res.statusCode ?? 0;
          if (healthStatus >= 200 && healthStatus < 300) {
            healthOk = true;
            break;
          }
        } catch {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }

      if (!healthOk) {
        memoryStore.recordFailure(
          commitSha,
          "health_check_failed",
          `GET /health returned ${healthStatus || "timeout"}`,
        );
        return {
          success: false,
          healthOk: false,
          healthStatus,
          sonarStatus: "skipped_health_failed",
          imageName,
          imageSizeMb: imageSize.sizeMb,
          error: `Health check failed (${healthStatus || "timeout"})`,
        };
      }

      let sonarStatus = "skipped_no_token";
      const sonarToken = process.env.SONAR_TOKEN;
      if (sonarToken) {
        try {
          const host = process.env.SONAR_HOST_URL || "https://sonarcloud.io";
          const key =
            process.env.SONAR_PROJECT_KEY || "rithvik318_image-hardener";
          const resText = await new Promise<string>((resolve, reject) => {
            const req = https.get(
              `${host}/api/qualitygates/project_status?projectKey=${encodeURIComponent(key)}`,
              { headers: { Authorization: `Bearer ${sonarToken}` } },
              (resp) => {
                let data = "";
                resp.on("data", (c) => (data += c));
                resp.on("end", () => resolve(data));
              },
            );
            req.on("error", reject);
            req.setTimeout(5000, () => {
              req.destroy();
              reject(new Error("timeout"));
            });
          });
          sonarStatus =
            JSON.parse(resText).projectStatus?.status === "OK"
              ? "passed"
              : "failed";
        } catch {
          sonarStatus = "error";
        }
      }
      return {
        success: true,
        healthOk: true,
        healthStatus,
        sonarStatus,
        imageName,
        imageSizeMb: imageSize.sizeMb,
      };
    } catch (err: any) {
      logger.error("Verification pipeline error", {
        serviceName,
        error: err.message,
      });
      return {
        success: false,
        healthOk: false,
        healthStatus: 0,
        sonarStatus: "error",
        imageName,
        imageSizeMb: 0,
        error: err.message,
      };
    } finally {
      await execFileAsync("/usr/bin/docker", ["rm", "-f", containerName]).catch(() => {});
      await execFileAsync("/usr/bin/docker", ["image", "prune", "-f"]).catch(() => {});
    }
  }
}

export const verifier = new Verifier();
