import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from './logger.js';

const runsDir = 'runs';
fs.mkdirSync(runsDir, { recursive: true });
const dbPath = path.join(runsDir, 'state.sqlite');
const jsonPath = path.join(runsDir, 'state.json');

const db = new Database(dbPath);

export const STEPS = [
  'pending',
  'baseline_built',
  'scanned',
  'planned',
  'patched',
  'candidate_built',
  'smoke_tested',
  'rescanned',
  'sonar_checked',
  'finalized'
] as const;

export type StepName = typeof STEPS[number] | 'quarantined';

export interface RunState {
  service: string;
  commitSha: string;
  cycle: number;
  step: StepName;
  updatedAt: string;
}

export class Store {
  constructor() {}

  public setStep(service: string, commitSha: string, cycle: number, step: StepName): void {
    const updatedAt = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO pipeline_steps (service, commitSha, cycle, step, updatedAt)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(service, commitSha, cycle)
      DO UPDATE SET step = excluded.step, updatedAt = excluded.updatedAt
    `);
    stmt.run(service, commitSha, cycle, step, updatedAt);
    this.syncJson();
    logger.info('State updated', { service, commitSha, cycle, step });
  }

  public getLatestState(service: string, commitSha: string, cycle: number): RunState | undefined {
    const stmt = db.prepare(`
      SELECT service, commitSha, cycle, step, updatedAt
      FROM pipeline_steps
      WHERE service = ? AND commitSha = ? AND cycle = ?
    `);
    return stmt.get(service, commitSha, cycle) as RunState | undefined;
  }

  public getActiveOrStaleState(service: string, commitSha: string): RunState | undefined {
    const stmt = db.prepare(`
      SELECT service, commitSha, cycle, step, updatedAt
      FROM pipeline_steps
      WHERE service = ? AND commitSha = ?
      ORDER BY cycle DESC, updatedAt DESC
      LIMIT 1
    `);
    return stmt.get(service, commitSha) as RunState | undefined;
  }

  public detectAndRecoverStale(service: string, commitSha: string): { nextStep: StepName; skippedCompleted: StepName[]; cycle: number } {
    const latest = this.getActiveOrStaleState(service, commitSha);
    if (!latest || latest.step === 'finalized' || latest.step === 'quarantined') {
      return { nextStep: 'pending', skippedCompleted: [], cycle: latest ? latest.cycle + 1 : 1 };
    }

    const currentIndex = STEPS.indexOf(latest.step as any);
    if (currentIndex === -1 || currentIndex >= STEPS.length - 1) {
      return { nextStep: 'pending', skippedCompleted: [], cycle: latest.cycle + 1 };
    }

    const completed = STEPS.slice(0, currentIndex + 1);
    const nextStep = STEPS[currentIndex + 1];
    logger.warn('Detected stale in_progress/intermediate state after crash/restart', { service, commitSha, lastStep: latest.step, resumingAt: nextStep });
    return { nextStep, skippedCompleted: [...completed], cycle: latest.cycle };
  }

  private syncJson(): void {
    try {
      const stmt = db.prepare('SELECT service, commitSha, cycle, step, updatedAt FROM pipeline_steps');
      const rows = stmt.all();
      fs.writeFileSync(jsonPath, JSON.stringify(rows, null, 2), 'utf8');
    } catch (err) {
      logger.error('Failed to sync state to JSON', { error: String(err) });
    }
  }

  public close(): void {
    try {
      db.close();
    } catch {}
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS pipeline_steps (
    service TEXT NOT NULL,
    commitSha TEXT NOT NULL,
    cycle INTEGER NOT NULL,
    step TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    PRIMARY KEY (service, commitSha, cycle)
  );
`);

export const store = new Store();
