import path from "node:path";
import type { Config, ServiceDefinition } from "../config.js";
import { BIN, type CommandRunner } from "../exec.js";
import type { Logger } from "../logger.js";
import type { BaselineScan } from "../results.js";
import { fetchSonarStatus, type SonarStatus } from "../sonarClient.js";
import { measureSizeMb, scanWithTrivy } from "./images.js";

/** Reads the starting point: baseline images and the SonarQube Cloud status. */
export class ScannerAgent {
  constructor(
    private readonly config: Pick<Config, "repoRoot" | "sonar">,
    private readonly run: CommandRunner,
    private readonly logger: Logger,
    private readonly request: typeof fetch = fetch,
  ) {}

  async readSonar(): Promise<SonarStatus> {
    const status = await fetchSonarStatus(this.config.sonar, this.request);
    this.logger.info("SonarQube Cloud status", {
      projectKey: status.projectKey,
      qualityGate: status.qualityGate,
      failedConditions: status.failedConditions,
      openIssues: status.openIssues,
    });
    return status;
  }

  async scanBaseline(service: ServiceDefinition): Promise<BaselineScan> {
    const imageRef = `image-hardener/${service.name}:baseline`;
    await this.ensureImage(imageRef, service);
    const sizeMb = await measureSizeMb(this.run, imageRef);
    const { counts, criticalHigh, packages } = await scanWithTrivy(
      this.run,
      imageRef,
    );
    this.logger.info("Baseline measured", {
      service: service.name,
      sizeMb,
      criticalHigh,
      packages: packages.length,
    });
    return { imageRef, sizeMb, counts, criticalHigh, packages };
  }

  private async ensureImage(
    imageRef: string,
    service: ServiceDefinition,
  ): Promise<void> {
    try {
      await this.run(BIN.docker, ["image", "inspect", imageRef]);
    } catch {
      this.logger.info("Building baseline image", { imageRef });
      await this.run(BIN.docker, ["build", "-t", imageRef, "."], {
        cwd: path.join(this.config.repoRoot, service.path),
      });
    }
  }
}
