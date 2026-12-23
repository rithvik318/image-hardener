import fs from 'node:fs';
import path from 'node:path';
import { logger } from './logger.js';

const runsDir = 'runs';
fs.mkdirSync(runsDir, { recursive: true });
const memoryPath = path.join(runsDir, 'omega-memory.json');

export interface FailureRecord {
  commitSha: string;
  strategy: string;
  reason: string;
  timestamp: string;
}

export interface MemoryDb {
  failures: FailureRecord[];
  notes: Record<string, any>;
}

export class MemoryStore {
  private data: MemoryDb;

  constructor() {
    this.data = this.load();
  }

  private load(): MemoryDb {
    try {
      if (fs.existsSync(memoryPath)) {
        const raw = fs.readFileSync(memoryPath, 'utf8');
        return JSON.parse(raw);
      }
    } catch (err) {
      logger.error('Failed to load memory store', { error: String(err) });
    }
    return { failures: [], notes: {} };
  }

  private save(): void {
    try {
      fs.writeFileSync(memoryPath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      logger.error('Failed to save memory store', { error: String(err) });
    }
  }

  public recordFailure(commitSha: string, strategy: string, reason: string): void {
    this.data.failures.push({
      commitSha,
      strategy,
      reason,
      timestamp: new Date().toISOString(),
    });
    this.save();
    logger.info('Recorded failure lesson', { commitSha, strategy, reason });
  }

  public hasFailedBefore(commitSha: string, strategy: string): boolean {
    return this.data.failures.some(f => f.commitSha === commitSha && f.strategy === strategy);
  }

  public setNote(key: string, value: any): void {
    this.data.notes[key] = value;
    this.save();
  }

  public getNote(key: string): any {
    return this.data.notes[key];
  }
}

export const memoryStore = new MemoryStore();
