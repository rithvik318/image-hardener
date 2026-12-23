import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import type { Logger } from "./logger.js";

/** Checkpoints in pipeline order. `quarantined` can follow any of them. */
export const STEPS = [
  "pending",
  "baseline_built",
  "scanned",
  "planned",
  "patched",
  "candidate_built",
  "smoke_tested",
  "rescanned",
  "finalized",
] as const;

export type StepName = (typeof STEPS)[number] | "quarantined";

export interface RunState {
  service: string;
  commitSha: string;
  cycle: number;
  step: StepName;
  updatedAt: string;
}

export interface OpenRun {
  cycle: number;
  /** True when the previous process died before finishing this run. */
  resumed: boolean;
  sweepsDone: number;
}

export function isTerminal(step: StepName): boolean {
  return step === "finalized" || step === "quarantined";
}

/** Whether `step` is at or past `target` in the pipeline. */
export function hasReached(step: StepName, target: StepName): boolean {
  if (step === "quarantined") return true;
  return (
    STEPS.indexOf(step) >= STEPS.indexOf(target as (typeof STEPS)[number])
  );
}

/** Crash-safe checkpoints. SQLite commits each step before the next one starts. */
export class Store {
  private readonly db: Database.Database;
  private readonly jsonPath: string;

  constructor(
    runsDir: string,
    private readonly logger: Logger,
  ) {
    fs.mkdirSync(runsDir, { recursive: true });
    this.jsonPath = path.join(runsDir, "state.json");
    this.db = new Database(path.join(runsDir, "state.sqlite"));
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pipeline_steps (
        service TEXT NOT NULL,
        commitSha TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        step TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY (service, commitSha, cycle)
      );
      CREATE TABLE IF NOT EXISTS runs (
        commitSha TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        startedAt TEXT NOT NULL,
        finishedAt TEXT,
        sweepsDone INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (commitSha, cycle)
      );
    `);
  }

  /** Reopens the unfinished run for this commit, or starts a new one. */
  openRun(commitSha: string): OpenRun {
    const unfinished = this.db
      .prepare(
        `SELECT cycle, sweepsDone FROM runs
         WHERE commitSha = ? AND finishedAt IS NULL
         ORDER BY cycle DESC LIMIT 1`,
      )
      .get(commitSha) as { cycle: number; sweepsDone: number } | undefined;
    if (unfinished) {
      this.logger.warn("Unfinished run found, resuming it", {
        commitSha,
        ...unfinished,
      });
      return { ...unfinished, resumed: true };
    }

    const { last } = this.db
      .prepare(
        `SELECT MAX(cycle) AS last FROM (
           SELECT cycle FROM runs WHERE commitSha = @commitSha
           UNION ALL
           SELECT cycle FROM pipeline_steps WHERE commitSha = @commitSha
         )`,
      )
      .get({ commitSha }) as { last: number | null };
    const cycle = (last ?? 0) + 1;
    this.db
      .prepare(
        "INSERT INTO runs (commitSha, cycle, startedAt) VALUES (?, ?, ?)",
      )
      .run(commitSha, cycle, new Date().toISOString());
    return { cycle, resumed: false, sweepsDone: 0 };
  }

  recordSweep(commitSha: string, cycle: number, sweepsDone: number): void {
    this.db
      .prepare("UPDATE runs SET sweepsDone = ? WHERE commitSha = ? AND cycle = ?")
      .run(sweepsDone, commitSha, cycle);
  }

  finishRun(commitSha: string, cycle: number): void {
    this.db
      .prepare("UPDATE runs SET finishedAt = ? WHERE commitSha = ? AND cycle = ?")
      .run(new Date().toISOString(), commitSha, cycle);
  }

  latestCycle(commitSha: string): number | undefined {
    const { last } = this.db
      .prepare("SELECT MAX(cycle) AS last FROM runs WHERE commitSha = ?")
      .get(commitSha) as { last: number | null };
    return last ?? undefined;
  }

  setStep(
    service: string,
    commitSha: string,
    cycle: number,
    step: StepName,
  ): void {
    this.db
      .prepare(
        `INSERT INTO pipeline_steps (service, commitSha, cycle, step, updatedAt)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(service, commitSha, cycle)
         DO UPDATE SET step = excluded.step, updatedAt = excluded.updatedAt`,
      )
      .run(service, commitSha, cycle, step, new Date().toISOString());
    fs.writeFileSync(this.jsonPath, JSON.stringify(this.all(), null, 2));
    this.logger.info("Checkpoint saved", { service, commitSha, cycle, step });
  }

  getStep(service: string, commitSha: string, cycle: number): StepName {
    const row = this.db
      .prepare(
        `SELECT step FROM pipeline_steps
         WHERE service = ? AND commitSha = ? AND cycle = ?`,
      )
      .get(service, commitSha, cycle) as { step: StepName } | undefined;
    return row?.step ?? "pending";
  }

  all(): RunState[] {
    return this.db
      .prepare(
        "SELECT service, commitSha, cycle, step, updatedAt FROM pipeline_steps",
      )
      .all() as RunState[];
  }

  close(): void {
    this.db.close();
  }
}
